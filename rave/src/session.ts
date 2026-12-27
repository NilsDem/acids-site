// The anira graph: ONE context (pool of inference Workers), TWO handlers (encoder, decoder), each
// with its own audio node and a latent-tap processor; latents move through the shared bus.
//
//   source ──► encNode (audio_in streamed, latent_out static)      ─┐  frame ring in the wasm heap
//         └──► dry delay ─────────────────────────────────────┐     │  (tap.ts hooks on the Workers)
//   decNode (latent_in static, audio_out streamed) ─► wet ────┴► out ─► speakers
import {
  ANIRA_EM_PROCESSOR_HOOK_AFTER,
  ANIRA_EM_PROCESSOR_HOOK_BEFORE,
  ANIRA_EM_PROCESSOR_HOOK_PREPARE,
  Anira,
  Context,
  ContractHandle,
  InferenceHandler,
  ModelConfig,
  Pipeline,
  anira_engine,
  measureRenderGeometry,
  type AniraAudioNode,
  type PlanReport,
} from '@anira-project/anira'
import { heap } from '@anira-project/anira/scope'
import workerModule from './tap.ts?worker&url'
import { TAP_DEC, TAP_ENC, allocBus, freeBus } from './tap'
import { CTL, DIMS, E, I, views, type Bus } from './bus'

export type Options = {
  modelsUrl: string // directory with rave_encoder.model.json, rave_decoder.model.json, rave.contract.json
  threads: number // 1 = single inference thread (serialised), 2 = one per model
  mode: 'latest' | 'wait' // pipelined (hold last latent) vs sequential (decoder waits for the frame)
  waitMs: number
  onMiss: 'zeros' | 'hold_last'
  sampleRate?: number
  fetch?: (input: string | URL) => Promise<Response> // where the model's files are read from
  log?: (level: 'info' | 'warn' | 'error', msg: string) => void
}

export type PlanRow = { name: string; budgetMs: number; measuredMs: number; rtFactor: number; verdict: number }

const SR = 44100

/** The exporter may declare the latents Streamed; this build wants them Static (see DESIGN.md). */
const normalise = (cfg: any, side: 'enc' | 'dec') => {
  const Z = [['batch', 1], ['channel', DIMS], ['any', 1]]
  const fix = (list: any[], name: string) => {
    const s = list.find((t) => t.name === name)
    if (!s) throw new Error(`model config has no tensor "${name}"`)
    s.role = 'static'
    s.axes = Z
    delete s.window
    delete s.time_ratio
    delete s.latency
  }
  if (side === 'enc') fix(cfg.outputs, 'latent_out')
  else fix(cfg.inputs, 'latent_in')
  return cfg
}

export class Session {
  anira!: Anira
  ctx!: AudioContext
  context!: Context
  enc!: InferenceHandler
  dec!: InferenceHandler
  encNode!: AniraAudioNode
  decNode!: AniraAudioNode
  busPtr = 0
  bus!: Bus
  encReport!: PlanReport
  decReport!: PlanReport
  geometry!: { quantum: number; burst: number }
  wet!: GainNode
  dry!: GainNode
  dryDelay!: DelayNode
  input!: GainNode // input gain
  hp!: BiquadFilterNode
  lp!: BiquadFilterNode
  out!: GainNode // output gain
  feedback!: GainNode // model output added to its own input
  inAn!: AnalyserNode // input after gain, feedback and filters: what the model hears (waveform + spectrum)
  outAn!: AnalyserNode // final mix
  meter!: AnalyserNode
  private meterBuf = new Float32Array(2048)
  source: AudioNode | null = null
  stopLog = () => {}
  private stopBufferSource: (() => void) | null = null

  private static shared: Anira | undefined
  static async create(o: Options): Promise<Session> {
    const s = new Session()
    const log = o.log ?? (() => {})
    s.ctx = new AudioContext({ sampleRate: o.sampleRate ?? SR, latencyHint: 'interactive' })
    await s.ctx.resume()
    Session.shared ??= await Anira.create() // one wasm module per page: a second instance never ran inference
    s.anira = Session.shared
    s.anira.setLogSink()
    log('info', `audio context ${s.ctx.sampleRate} Hz, base latency ${(s.ctx.baseLatency * 1000).toFixed(1)} ms`)
    s.stopLog = s.anira.startLogPump()
    s.geometry = await measureRenderGeometry(s.ctx)
    log('info', `render geometry quantum ${s.geometry.quantum} burst ${s.geometry.burst}`)
    s.context = Context.create(s.anira, { workerModule, threads: o.threads })
    await s.context.ready()

    const base = new URL(o.modelsUrl, location.href), read = o.fetch ?? ((url: string | URL) => fetch(url))
    let hop = 2048 // samples the encoder takes at a time
    const loadCfg = async (file: string, side: 'enc' | 'dec') => {
      const json = normalise(await (await read(new URL(file, base))).json(), side)
      if (side === 'enc') hop = json.inputs[0].axes.find((a: [string, number]) => a[0] === 'time')?.[1] ?? hop
      return ModelConfig.fromJson(s.anira, JSON.stringify(json), { baseUrl: base, fetch: read })
    }
    const encCfg = await loadCfg('rave_encoder.model.json', 'enc')
    const decCfg = await loadCfg('rave_decoder.model.json', 'dec')
    const fallback = { hard: { budget: 'measured', warmup: 'until_stable' } }
    const loadContract = (file: string) => read(new URL(file, base))
      .then((r) => (r.ok ? r.json() : null)) // null: missing, use the fallback
      .catch(() => null)
    const encContract = (await loadContract('rave_encoder.contract.json')) ?? (await loadContract('rave.contract.json')) ?? fallback
    const decContract = (await loadContract('rave_decoder.contract.json')) ?? (await loadContract('rave.contract.json')) ?? fallback
    const contract = (base_: any, policy: string) => {
      const j = structuredClone(base_)
      j.hard = { ...(j.hard ?? {}), on_miss: policy }
      return ContractHandle.fromJson(s.anira, JSON.stringify(j)).hardHostBlocks(
        s.geometry.quantum, s.geometry.burst, s.ctx.sampleRate)
    }

    s.busPtr = allocBus(s.anira.module)
    s.bus = views(heap(s.anira.module).HEAPU8.buffer, s.busPtr)
    const hooks = ANIRA_EM_PROCESSOR_HOOK_BEFORE | ANIRA_EM_PROCESSOR_HOOK_AFTER | ANIRA_EM_PROCESSOR_HOOK_PREPARE
    const mk = (cfg: ModelConfig, tap: string) => {
      const p = Pipeline.create(s.anira).addInference(cfg).addProcessor(tap, { phases: hooks })
      const h = InferenceHandler.create(s.context, p)
      p.destroy()
      return h
    }
    s.enc = mk(encCfg, TAP_ENC)
    s.dec = mk(decCfg, TAP_DEC)
    const pick = (h: InferenceHandler, r: PlanReport) => {
      const plan = r.find({ engine: anira_engine.ANIRA_ENGINE_ONNXRUNTIME })
      if (plan !== null) h.setPlan(plan)
    }
    // encoder never has a streamed output: the miss policy is irrelevant there, zeros is legal.
    s.encReport = s.enc.prepare(contract(encContract, 'zeros'))
    pick(s.enc, s.encReport)
    s.decReport = s.dec.prepare(contract(decContract, o.onMiss))
    pick(s.dec, s.decReport)

    // warm-up ran the hooks: clear the bus, then apply settings.
    const heapU8 = heap(s.anira.module).HEAPU8
    heapU8.fill(0, s.busPtr, s.busPtr + 4096)
    s.resetEdits()
    s.setMode(o.mode, o.waitMs)
    s.bus.i32[I.running] = 1

    s.encNode = await s.enc.createAudioNode(s.ctx, { outputSlots: [] })
    s.decNode = await s.dec.createAudioNode(s.ctx, { inputSlots: [] })

    s.input = new GainNode(s.ctx)
    s.hp = new BiquadFilterNode(s.ctx, { type: 'highpass', frequency: 20, Q: 0.707 })
    s.lp = new BiquadFilterNode(s.ctx, { type: 'lowpass', frequency: 20000, Q: 0.707 })
    s.dry = new GainNode(s.ctx, { gain: 0 })
    s.wet = new GainNode(s.ctx, { gain: 1 })
    s.out = new GainNode(s.ctx)
    s.dryDelay = new DelayNode(s.ctx, { maxDelayTime: 2 })
    s.inAn = new AnalyserNode(s.ctx, { fftSize: 4096, smoothingTimeConstant: 0, minDecibels: -100, maxDecibels: -20 })
    s.outAn = new AnalyserNode(s.ctx, { fftSize: 4096, smoothingTimeConstant: 0, minDecibels: -100, maxDecibels: -20 })
    s.input.connect(s.hp).connect(s.lp).connect(s.encNode.node)
    s.lp.connect(s.inAn)
    s.input.connect(s.dryDelay).connect(s.dry).connect(s.out)
    s.out.connect(s.outAn)
    s.out.connect(s.ctx.destination)
    s.meter = new AnalyserNode(s.ctx, { fftSize: 2048 })
    s.decNode.node.connect(s.wet).connect(s.out)
    // Feedback: before the filters, so that they shape it too. No loop in the audio graph: the latents travel through the bus.
    // The soft limit (tanh, transparent at low level) keeps it from growing without end.
    const reach = 4, curve = Float32Array.from({ length: 8193 }, (_, i) => Math.tanh(reach * (i / 4096 - 1)))
    s.feedback = new GainNode(s.ctx, { gain: 0 })
    s.decNode.node.connect(new GainNode(s.ctx, { gain: 1 / reach })).connect(new WaveShaperNode(s.ctx, { curve })).connect(s.feedback).connect(s.hp)
    s.decNode.node.connect(s.meter) // meter taps the raw decoder output
    for (const [n, r] of [['encoder', s.encReport], ['decoder', s.decReport]] as const) {
      const p = r.plans()[(n === 'encoder' ? s.enc : s.dec).getPlan()]
      if (p) log('info', `prepare ${n}: budget ${p.budgetMs.toFixed(1)} ms, measured ${p.measuredMs.toFixed(1)} ms, rt factor ${p.rtFactor.toFixed(2)}`)
    }
    {
      const e = s.enc.getLatency(0), d = s.dec.getLatency(0)
      log('info', `latency: encoder ${e} samples, decoder ${d} samples, total about ${((hop + e + d) / s.ctx.sampleRate * 1000).toFixed(0)} ms incl. one ${hop} hop (+ block grid jitter up to ${(hop / s.ctx.sampleRate * 1000).toFixed(0)} ms)`)
    }
    s.setDryDelayMs(((hop + s.dec.getLatency(0)) / s.ctx.sampleRate) * 1000)
    return s
  }

  setMode(mode: 'latest' | 'wait', waitMs: number) {
    this.bus.i32[I.mode] = mode === 'wait' ? 1 : 0
    this.bus.i32[I.waitMs] = waitMs
  }
  /** 0 = dry only, 1 = wet only (equal power). */
  setMix(m: number) {
    this.wet.gain.value = Math.sin((m * Math.PI) / 2)
    this.dry.gain.value = Math.cos((m * Math.PI) / 2)
  }
  setDryDelayMs(ms: number) { this.dryDelay.delayTime.value = ms / 1000 }
  resetEdits() {
    this.bus.edit.fill(0)
    this.bus.edit.fill(1, E.scale, E.scale + DIMS)
    this.bus.edit[E.ctl + CTL.padRange] = 3
    this.bus.edit[E.ctl + CTL.edit] = 1
  }
  latencyInfo() {
    return { decoderSamples: this.dec.getLatency(0), encoderSamples: this.enc.getLatency(0) }
  }

  rows(r: PlanReport): PlanRow[] {
    return r.plans().map((p, i) => ({ name: `plan ${i}`, budgetMs: p.budgetMs, measuredMs: p.measuredMs, rtFactor: p.rtFactor, verdict: p.rtVerdict }))
  }

  outRms() {
    this.meter.getFloatTimeDomainData(this.meterBuf)
    let a = 0
    for (const v of this.meterBuf) a += v * v
    return Math.sqrt(a / this.meterBuf.length)
  }

  stats() {
    const b = this.bus
    return {
      encFrames: b.i32[I.encSeq], encCalls: b.i32[I.encCalls], decCalls: b.i32[I.decCalls],
      decUsedSeq: b.i32[I.decUsedSeq], held: b.i32[I.held], waitTimeouts: b.i32[I.waitTimeouts],
      encMs: { last: b.f32[0], ema: b.f32[2], max: b.f32[1] },
      decMs: { last: b.f32[3], ema: b.f32[5], max: b.f32[4] },
      encPeriodMs: { last: b.f32[6], max: b.f32[7] },
      decPeriodMs: { last: b.f32[8], max: b.f32[9] },
      encRtError: this.enc.rtError(), decRtError: this.dec.rtError(),
      budgetMs: { enc: this.encReport.plans()[this.enc.getPlan()]?.budgetMs, dec: this.decReport.plans()[this.dec.getPlan()]?.budgetMs },
      latencySamples: this.latencyInfo(),
      threads: this.context.numInferenceThreads(),
      outRms: this.outRms(),
      geometry: this.geometry, sampleRate: this.ctx.sampleRate,
    }
  }

  private played = { t0: 0, ls: 0, le: 0 }
  /** Loops [ls, le] seconds of buf (whole buffer by default). */
  playBuffer(buf: AudioBuffer, ls = 0, le = buf.duration, from = ls) {
    this.stopSource()
    le = Math.max(le, ls + 0.02)
    const src = new AudioBufferSourceNode(this.ctx, { buffer: buf, loop: true, loopStart: ls, loopEnd: le })
    src.connect(this.input)
    src.start(0, from)
    this.played = { t0: this.ctx.currentTime - (from - ls), ls, le }
    this.stopBufferSource = () => { src.stop(); src.disconnect() }
  }
  /** Playhead of playBuffer in seconds. */
  playPos() {
    const { t0, ls, le } = this.played
    return ls + ((this.ctx.currentTime - t0) % (le - ls))
  }
  async useMic() {
    this.stopSource()
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
    const src = this.ctx.createMediaStreamSource(stream)
    src.connect(this.input)
    this.stopBufferSource = () => { src.disconnect(); stream.getTracks().forEach((t) => t.stop()) }
  }
  stopSource() { this.stopBufferSource?.(); this.stopBufferSource = null }

  async destroy() {
    this.stopSource()
    this.encNode?.destroy(); this.decNode?.destroy()
    this.enc?.destroy(); this.dec?.destroy()
    this.context?.destroy()
    if (this.busPtr) freeBus(this.anira.module)
    this.stopLog()
    await this.ctx?.close()
  }
}
