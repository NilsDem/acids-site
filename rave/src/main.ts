import { DIMS, E, F, I, RING } from './bus'
import { Session } from './session'
import { openPack } from './pack'
import { Dropdown, Knob } from './ui'
import { Clock, FilterPad, LatentView, Scope, Timeline, XYPad, setFilters } from './viz'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
let s: Session | null = null
let busy = false
let fileData: { name: string; data: ArrayBuffer } | null = null
let source: 'file' | 'mic' = 'file'
const ND = 4

// ---- console ------------------------------------------------------------------------------------
const con = $('console')
const log = (level: 'info' | 'warn' | 'error' | 'stat' | 'ok', msg: string) => {
  const d = new Date(), p = (n: number, l = 2) => String(n).padStart(l, '0')
  const row = document.createElement('div')
  row.className = level
  row.innerHTML = `<span class="t">${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}</span>`
  row.appendChild(document.createTextNode(msg))
  const stick = con.scrollTop + con.clientHeight >= con.scrollHeight - 24
  con.appendChild(row)
  while (con.childElementCount > 200) con.firstElementChild!.remove()
  if (stick) con.scrollTop = con.scrollHeight
}
window.addEventListener('error', (e) => log('error', `${e.message}`))
window.addEventListener('unhandledrejection', (e) => log('error', `unhandled: ${(e.reason as Error)?.message ?? e.reason}`))

// ---- controls -----------------------------------------------------------------------------------
const st = { inGain: 1, outGain: 1, mix: 1, feedback: 0, scale: [1, 1, 1, 1], bias: [0, 0, 0, 0] }
const db = (v: number) => (v <= 0.0005 ? '-inf dB' : `${(20 * Math.log10(v)).toFixed(1)} dB`)
const inGain = $<HTMLInputElement>('inGain')
// 0 dB sits at 70% of the way, +6 dB at the end. Marks like the dials: one every tenth, longer at both ends and at 0 dB.
const UNITY = 0.7, CURVE = Math.log(2) / Math.log(1 / UNITY)
let marks = ''
for (let i = 0; i <= 10; i++) marks += `<line x1="${i * 10}%" x2="${i * 10}%" y1="17" y2="${i % 10 && i !== UNITY * 10 ? 19 : 22}" stroke="#050505" stroke-width=".8"/>`
$('inGainScale').innerHTML = `${marks}<line x2="100%" y1="10" y2="10" stroke="#d4d4d4" stroke-width="1.5"/><line id="inGainFill" y1="10" y2="10" stroke="#050505" stroke-width="2.4"/>`
const showGain = () => {
  $('inGainValue').textContent = db(st.inGain)
  inGain.setAttribute('aria-valuetext', db(st.inGain))
  $('inGainFill').setAttribute('x2', `${+inGain.value * 100}%`)
}
inGain.oninput = () => {
  st.inGain = (+inGain.value / UNITY) ** CURVE
  showGain()
  if (s && !(source === 'mic' && paused)) s.input.gain.value = st.inGain
}
inGain.ondblclick = () => { inGain.value = String(UNITY); inGain.oninput!(new Event('input')) }
showGain()
new Knob($('outGainCell'), { label: 'Output gain', min: 0, max: 2, value: 1, def: 1, fmt: db, onChange: (v) => { st.outGain = v; if (s) s.out.gain.value = v } })
new Knob($('feedbackCell'), { label: 'Feedback', min: 0, max: 1, value: 0, def: 0, fmt: (v) => `${Math.round(v * 100)}%`, onChange: (v) => { st.feedback = v; if (s) s.feedback.gain.value = v } })
new Knob($('mixCell'), { label: 'Dry / wet', min: 0, max: 1, value: 1, def: 1, fmt: (v) => `${Math.round(v * 100)}% wet`, onChange: (v) => { st.mix = v; s?.setMix(v) } })
// One row per latent, next to its curve: x scale, + bias. At scale 0 only the bias is left; below, the latent is upside down.
const sign = (path: string) => `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="${path}" stroke="currentColor" stroke-width="1.4"/></svg>`
const TIMES = sign('M2 2l8 8M10 2l-8 8'), PLUS = sign('M6 .35v11.3M.35 6h11.3')
const biasKnobs: Knob[] = []
for (let d = 0; d < ND; d++) {
  const row = document.createElement('div'); row.className = 'op-row'
  $('latOps').appendChild(row)
  new Knob(row, { label: `z${d} scale`, sign: TIMES, min: -3, max: 3, value: 1, def: 1, bipolar: true, onChange: (v) => { st.scale[d] = v; if (s) s.bus.edit[E.scale + d] = v } })
  biasKnobs.push(new Knob(row, { label: `z${d} bias`, sign: PLUS, min: -4, max: 4, value: 0, def: 0, bipolar: true, onChange: (v) => { st.bias[d] = v; if (s) s.bus.edit[E.offset + d] = v } }))
}
const pad = new FilterPad($('filterPad') as HTMLCanvasElement, () => s?.inAn ?? null)
const applyFilters = () => {
  if (!s) return
  setFilters(s.hp, s.lp, pad.hp, pad.lp)
}
pad.onChange = applyFilters
const applyState = (x: Session) => {
  x.input.gain.value = st.inGain; x.out.gain.value = st.outGain; x.feedback.gain.value = st.feedback; x.setMix(st.mix)
  for (let d = 0; d < ND; d++) { x.bus.edit[E.scale + d] = st.scale[d]; x.bus.edit[E.offset + d] = st.bias[d] }
  applyFilters()
}
const num = (id: string) => +$<HTMLInputElement>(id).value
$('dryDelay').onchange = () => s?.setDryDelayMs(num('dryDelay'))
const syncMode = () => s?.setMode($<HTMLSelectElement>('mode').value as 'latest' | 'wait', num('waitMs'))
$('mode').onchange = syncMode; $('waitMs').onchange = syncMode
// The help follows the pointer (or the keyboard), and stays on the last part elsewhere.
const showHelp = (e: Event) => {
  const [section, part] = (e.target as HTMLElement).closest<HTMLElement>('[data-help]')?.dataset.help!.split('/') ?? []
  if (!section) return
  for (const text of $('help').querySelectorAll<HTMLElement>('article')) text.classList.toggle('on', text.dataset.section === section)
  for (const text of $('help').querySelectorAll<HTMLElement>('[data-part]')) text.classList.toggle('on', text.dataset.part === part)
}
for (const type of ['pointerover', 'focusin']) document.querySelector('.cols')!.addEventListener(type, showHelp)
$('advBtn').onclick = (e) => { e.stopPropagation(); $('adv').classList.toggle('open') }
window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement
  if (e.code !== 'Space' || (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && t !== inGain) || t.isContentEditable) return
  e.preventDefault()
  playPause()
})
document.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('#adv,#advBtn')) $('adv').classList.remove('open') })

// ---- source -------------------------------------------------------------------------------------
const chip = $('fileChip')
const clock = new Clock()
const timeline = new Timeline($('timeline') as HTMLCanvasElement)
let pcm: Float32Array | null = null, pcmSr = 44100
let region: [number, number] | null = null
let paused = false, pausedPos = 0
const play = $<HTMLButtonElement>('play')
const showState = () => {
  const on = Boolean(s) && !paused
  play.disabled = !s || (source === 'file' && !pcm)
  play.ariaLabel = play.title = on && !play.disabled ? 'Pause (space)' : 'Play (space)'
  play.querySelector('path')!.setAttribute('d', on && !play.disabled ? 'M2 1h3v10H2zM7 1h3v10H7z' : 'M2 1l9 5-9 5z')
}
function playPause() {
  if (!s || busy || play.disabled) return
  if (source === 'mic') { paused = !paused; s.input.gain.value = paused ? 0 : st.inGain }
  else if (!paused) { pausedPos = s.playPos(); s.stopSource(); paused = true }
  else { paused = false; void playSource(pausedPos) }
  showState()
}
play.onclick = playPause
showState()
const playSource = async (from?: number) => {
  if (!s) return
  if (from === undefined) paused = false
  showState()
  if (source === 'mic') {
    try { await s.useMic(); s.input.gain.value = st.inGain; log('info', 'microphone input active') } catch (e) { log('error', `microphone: ${(e as Error).message}`) }
    return
  }
  if (!pcm) { s.stopSource(); log('warn', 'no input file: drop an audio file onto the page or use Load…'); return }
  const buf = s.ctx.createBuffer(1, pcm.length, pcmSr)
  buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0)
  const [ls, le] = region ?? [0, buf.duration]
  s.playBuffer(buf, ls, le, from)
  log('info', `playing ${fileName} ${ls.toFixed(2)}-${le.toFixed(2)} s (looped)`)
}
timeline.onRegion = (ls, le) => { region = le - ls >= timeline.dur * 0.999 ? null : [ls, le]; if (s && source === 'file') void playSource() }
let fileName = ''
const setFile = async (f: File) => {
  try {
    const oc = new OfflineAudioContext(1, 1, 44100)
    const buf = await oc.decodeAudioData(await f.arrayBuffer())
    const mono = new Float32Array(buf.length)
    for (let c = 0; c < buf.numberOfChannels; c++) buf.getChannelData(c).forEach((v, i) => (mono[i] += v / buf.numberOfChannels))
    pcm = mono; pcmSr = buf.sampleRate; region = null; fileName = f.name
    timeline.setData(pcm, pcmSr)
    $('fileName').textContent = f.name
    log('info', `loaded ${f.name}: ${buf.duration.toFixed(1)} s, ${buf.numberOfChannels} ch, ${buf.sampleRate} Hz`)
    setSource('file')
    void playSource()
  } catch (e) { log('error', `decode ${f.name}: ${(e as Error).message}`) }
}
const setSource = (v: 'file' | 'mic') => {
  source = v; paused = false; if (s) s.input.gain.value = st.inGain
  document.querySelectorAll<HTMLButtonElement>('[data-src]').forEach((b) => b.classList.toggle('on', b.dataset.src === v))
  $('inRow').classList.toggle('live', v === 'mic')
  $('fileName').textContent = v === 'mic' ? 'live input' : fileName || 'drag to loop a part'
}
document.querySelectorAll<HTMLButtonElement>('[data-src]').forEach((b) => (b.onclick = () => { setSource(b.dataset.src as 'file' | 'mic'); void playSource() }))
chip.onclick = () => $('file').click()
$<HTMLInputElement>('file').onchange = (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void setFile(f) }
window.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drag') })
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drag') })
window.addEventListener('drop', (e) => {
  e.preventDefault(); document.body.classList.remove('drag')
  const f = e.dataTransfer?.files[0]; if (f) void setFile(f)
})

// ---- models -------------------------------------------------------------------------------------
// The page lists the models and says where their files are (see raveModels in scripts/build.mjs).
const sel = $<HTMLSelectElement>('model')
new Dropdown(sel)
const MODELS = document.querySelector<HTMLElement>('.rave')!.dataset.models!

// ---- start / stop -------------------------------------------------------------------------------
const btn = $<HTMLButtonElement>('start')
const label = (t: string) => { btn.textContent = t }
label('Run')
let statTimer = 0
const start = async () => {
  if (busy || s) return
  const id = sel.value
  if (!id) { log('error', 'no model selected'); return }
  if (!crossOriginIsolated) { log('error', 'this browser does not allow the shared memory RAVE needs: reload the page, or try a recent Chrome, Firefox or Safari outside private browsing'); return }
  busy = true; btn.classList.add('busy'); label('Loading…')
  const name = sel.selectedOptions[0].textContent
  log('info', `loading model ${name} (${id}) ...`)
  try {
    const { file, size } = sel.selectedOptions[0].dataset // on the public site only: a packed model
    const pack = file ? await openPack(MODELS + file, Number(size), (done) => label(`${Math.floor(done * 100)}%`)) : null
    label('Loading…')
    if (pack?.downloaded) log('info', `downloaded ${(Number(size) / 1e6).toFixed(0)} MB, kept in this browser for next time`)
    const meta = await (await (pack?.fetch ?? fetch)(`${MODELS}${id}/rave_meta.json`)).json().catch(() => null)
    s = await Session.create({
      modelsUrl: `${MODELS}${id}/`,
      fetch: pack?.fetch,
      sampleRate: meta?.sr, // the page runs at the rate the model was trained at; the browser converts for files and the sound card
      threads: num('threads'),
      mode: $<HTMLSelectElement>('mode').value as 'latest' | 'wait',
      waitMs: num('waitMs'),
      onMiss: $<HTMLSelectElement>('onMiss').value as 'zeros' | 'hold_last',
      log,
    })
    log('ok', `model loaded: ${name}, sr ${s.ctx.sampleRate} Hz, latent size ${meta?.latent_size ?? DIMS}, ${s.context.numInferenceThreads()} inference thread(s)`)
    applyState(s)
    lastUsed = 0
    $<HTMLInputElement>('dryDelay').value = String(Math.round(s.dryDelay.delayTime.value * 1000))
    ;(window as any).__rave = { session: s, stats: () => s!.stats(), state: st }
    await playSource()
    btn.classList.add('running'); label('Stop')
    statTimer = window.setInterval(report, 2000)
  } catch (e) {
    log('error', `start failed: ${(e as Error).stack ?? e}`)
    try { await s?.destroy() } catch { /* */ }
    s = null; label('Run')
  }
  busy = false; btn.classList.remove('busy')
}
const stop = async () => {
  if (busy || !s) return
  busy = true; btn.classList.add('busy')
  clearInterval(statTimer)
  const old = s; s = null
  btn.classList.remove('running'); label('Stopping…')
  try { await old.destroy() } catch (e) { log('error', `stop: ${(e as Error).message}`) }
  log('info', 'stopped'); showState()
  label('Run'); busy = false; btn.classList.remove('busy')
  ;(window as any).__rave = undefined
}
btn.onclick = () => void (s ? stop() : start())
sel.onchange = async () => {
  if (s) { const was = sel.value; await stop(); sel.value = was; await start() }
}

const report = () => {
  if (!s) return
  const x = s.stats(), b = s.bus
  const f = (n: number) => n.toFixed(1)
  log('stat', `enc ${f(x.encMs.ema)}/${f(x.encMs.max)} ms  dec ${f(x.decMs.ema)}/${f(x.decMs.max)} ms  period ${f(x.encPeriodMs.last)}/${f(x.decPeriodMs.last)} ms  held ${x.held}  frames ${x.encFrames}/${x.decCalls}  rt err ${x.encRtError}/${x.decRtError}${s.ctx.state === 'running' ? '' : '  ctx ' + s.ctx.state}`)
  if (x.encRtError || x.decRtError) log('error', `anira rt errors: enc ${x.encRtError} dec ${x.decRtError}`)
  b.f32[F.encMax] = 0; b.f32[F.decMax] = 0
}

// ---- render loop --------------------------------------------------------------------------------
const inAn = () => s?.inAn ?? null, outAn = () => s?.outAn ?? null
const inScope = new Scope($('inScope') as HTMLCanvasElement, inAn, clock)
const outScope = new Scope($('outScope') as HTMLCanvasElement, outAn, clock)
const micScope = new Scope($('micScope') as HTMLCanvasElement, inAn, clock, false)
const outPad = new FilterPad($('outPad') as HTMLCanvasElement, outAn, false)
const lat = new LatentView($('latView') as HTMLCanvasElement, ND, clock)
const xy = new XYPad($('xyPad') as HTMLCanvasElement, lat, clock)
xy.onMove = (x, y) => {
  if (xy.dims[0] === xy.dims[1]) x = y = (x + y) / 2 // same latent on both axes: the handle stays on the diagonal
  biasKnobs[xy.dims[0]].set(x, true); biasKnobs[xy.dims[1]].set(y, true)
}
// All the latents along each axis: click one to put it there.
const axes = ['xAxis', 'yAxis'].map((id, i) => Array.from({ length: ND }, (_, d) => {
  const b = document.createElement('button')
  b.textContent = `z${d}`
  b.onclick = () => {
    xy.dims[i] = d
    showAxes(); xy.redraw()
  }
  $(id).append(b)
  return b
}))
const showAxes = () => axes.forEach((buttons, i) => buttons.forEach((b, d) => {
  b.classList.toggle('on', xy.dims[i] === d)
  b.setAttribute('aria-pressed', String(xy.dims[i] === d))
}))
showAxes()
let lastUsed = 0
// Latents arrive about 21 times a second: each line moves steadily to its new value until the next one.
type Track = { cur: Float32Array; out: Float32Array; t: number; period: number; left: number }
const mkTrack = (): Track => ({ cur: new Float32Array(ND), out: new Float32Array(ND), t: 0, period: 46, left: 0 })
const tr = { raw: mkTrack(), ed: mkTrack() }
const advance = (k: Track, seq: number, last: number, ring: Float32Array, now: number, dt: number) => {
  if (seq !== last && seq > 0) {
    const slot = ((seq - 1) % RING) * DIMS
    for (let d = 0; d < ND; d++) k.cur[d] = ring[slot + d]
    if (last === 0) k.out.set(k.cur)
    if (k.t) k.period += 0.2 * (Math.min(120, now - k.t) - k.period)
    k.t = now; k.left = k.period
  }
  const step = k.left > 0 ? Math.min(1, (dt * 1000) / k.left) : 1
  for (let d = 0; d < ND; d++) k.out[d] += (k.cur[d] - k.out[d]) * step
  k.left -= dt * 1000
}
let tPrev = performance.now(), quietAt = 0
const loop = (now: number) => {
  const dt = Math.min(0.1, Math.max(0, now - tPrev) / 1000); tPrev = now
  const sr = s?.ctx.sampleRate ?? 44100
  if (s) quietAt = now + 1500 // after Stop: time for the spectra to fall, then nothing is redrawn
  const active = now < quietAt
  clock.tick(dt, s ? s.ctx.currentTime : null)
  inScope.frame(sr, active); outScope.frame(sr, active); micScope.frame(sr, active)
  timeline.gain = st.inGain
  if (source === 'file') timeline.draw(s && pcm ? (paused ? pausedPos : s.playPos()) / timeline.dur : null)
  if (s) {
    // Both from the frames the decoder took, so that the grey line is exactly under the black one without edits.
    const used = s.bus.i32[I.decCalls]
    advance(tr.raw, used, lastUsed, s.bus.picked, now, dt); advance(tr.ed, used, lastUsed, s.bus.used, now, dt)
    lastUsed = used
  }
  lat.frame(tr.raw.out, tr.ed.out, active)
  xy.setBias(st.bias[xy.dims[0]], st.bias[xy.dims[1]])
  xy.frame(tr.ed.out, active)
  pad.draw(sr, dt, active); outPad.draw(sr, dt, active)
  requestAnimationFrame(loop)
}
requestAnimationFrame(loop)
const dbs = (v: number) => (v < 1e-4 ? '-inf' : (20 * Math.log10(v)).toFixed(1))
setInterval(() => {
  if (!s) return
  const x = s.stats()
  $('rdPeak').textContent = dbs(outScope.peak)
  $('rdEnc').textContent = x.encMs.ema.toFixed(1); $('rdDec').textContent = x.decMs.ema.toFixed(1)
  $('rdPer').textContent = x.encPeriodMs.last.toFixed(1); $('rdHeld').textContent = String(x.held)
  $('rdErr').textContent = String(x.encRtError + x.decRtError)
}, 250)
