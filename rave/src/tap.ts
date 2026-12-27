// The latent tap: two JavaScript processors (one per handler) whose beforeInference /
// afterInference hooks run on anira's inference Workers, in the same call as the model.
//   rave.tap.enc  afterInference : copy latent_out into the ring, bump the frame counter
//   rave.tap.dec  beforeInference: take the newest frame, apply the UI edits, write latent_in
// Both also time the engine call (before -> after). The module is imported on the main thread (for
// prepare/unprepare) and as the context's workerModule (for the hooks); it only needs the scope.
import { anira_status, defineProcessor, heap, type AbiModule } from '@anira-project/anira/scope'
import { BYTES, CTL, D, DIMS, E, F, I, NFREE, OFF_RING_RAW, OFF_RING_USED, OFF_TENSORS, RING, views } from './bus'

export const TAP_ENC = 'rave.tap.enc'
export const TAP_DEC = 'rave.tap.dec'
const TENSOR_BYTES = 216

// Main-thread realm only: the bus the page allocated, handed to prepare().
let busPtr = 0
export const allocBus = (module: AbiModule): number => {
  busPtr = module._malloc(BYTES)
  if (busPtr === 0) throw new Error('rave: out of memory for the latent bus')
  heap(module).HEAPU8.fill(0, busPtr, busPtr + BYTES)
  return busPtr
}
export const freeBus = (module: AbiModule) => {
  if (busPtr) module._free(busPtr)
  busPtr = 0
}

const ema = (prev: number, x: number) => (prev === 0 ? x : prev + 0.1 * (x - prev))

const make = (role: 'enc' | 'dec') => (env: { abi: any; module: AbiModule }) => {
  const { abi, module } = env
  const busOf = (prepared: number) => views(heap(module).HEAPU8.buffer, prepared)
  const tensorAt = (prepared: number) => prepared + OFF_TENSORS + (role === 'enc' ? 0 : TENSOR_BYTES)
  return {
    prepare(_info: number, outPrepared: number): number {
      heap(module).HEAPU32[outPrepared >>> 2] = busPtr
      return anira_status.ANIRA_OK
    },
    beforeInference(ctx: number, prepared: number): number {
      const bus = busOf(prepared)
      const now = performance.now()
      if (role === 'enc') {
        bus.f64[D.encT0] = now
        const prev = bus.f64[D.encPrev]
        if (prev > 0 && bus.i32[I.running]) {
          const p = now - prev
          bus.f32[F.encPeriod] = p
          bus.f32[F.encPeriodMax] = Math.max(bus.f32[F.encPeriodMax], p)
        }
        bus.f64[D.encPrev] = now
        return anira_status.ANIRA_OK
      }
      // ---- decoder: pick the latent frame, edit it, write latent_in ----
      const running = Atomics.load(bus.i32, I.running) !== 0
      if (running && bus.i32[I.mode] === 1 && !bus.i32[I.freeze]) {
        // sequential: wait (bounded) until the encoder produced a frame we have not used yet
        const used = bus.i32[I.decUsedSeq]
        if (Atomics.load(bus.i32, I.encSeq) <= used) {
          const r = Atomics.wait(bus.i32, I.encSeq, used, bus.i32[I.waitMs])
          if (r === 'timed-out') bus.i32[I.waitTimeouts]++
        }
      }
      const seq = Atomics.load(bus.i32, I.encSeq)
      const used = bus.i32[I.decUsedSeq]
      const fresh = seq > used && !bus.i32[I.freeze]
      const calls = bus.i32[I.decCalls]
      const slot = calls % RING
      const out = bus.used.subarray(slot * DIMS, (slot + 1) * DIMS)
      const picked = bus.picked.subarray(slot * DIMS, (slot + 1) * DIMS)
      if (fresh) {
        const src = ((seq - 1) % RING) * DIMS
        const raw = bus.raw.subarray(src, src + DIMS)
        picked.set(raw)
        const ctl = bus.edit.subarray(E.ctl)
        const edit = ctl[CTL.edit] !== 0
        for (let k = 0; k < DIMS; k++) {
          out[k] = edit ? raw[k] * bus.edit[E.scale + k] + bus.edit[E.offset + k] : raw[k]
        }
        if (edit && ctl[CTL.padOn] !== 0) {
          out[0] = ctl[CTL.padX] * ctl[CTL.padRange]
          out[1] = ctl[CTL.padY] * ctl[CTL.padRange]
        }
        bus.i32[I.decUsedSeq] = seq
      } else {
        // hold the last latent frame (copy the previous used slot), but keep edits live
        const prevSlot = (calls + RING - 1) % RING
        const prev = bus.used.subarray(prevSlot * DIMS, (prevSlot + 1) * DIMS)
        out.set(prev)
        picked.set(bus.picked.subarray(prevSlot * DIMS, (prevSlot + 1) * DIMS))
        if (running) bus.i32[I.held]++
      }
      // free dims: value comes only from the UI (bias), also while holding a frame
      {
        const ctl = bus.edit.subarray(E.ctl)
        if (ctl[CTL.edit] !== 0) for (let k = 0; k < NFREE; k++) if (ctl[CTL.free0 + k] !== 0) out[k] = bus.edit[E.offset + k]
      }
      const t = tensorAt(prepared)
      if (module._anira_processor_input_tensor(ctx, 0, t) !== anira_status.ANIRA_OK) {
        return anira_status.ANIRA_ERROR_INVALID_ARGUMENT
      }
      const dst = abi.anira_tensor_data_f32(t) >>> 2
      heap(module).HEAPF32.set(out, dst)
      bus.f64[D.decT0] = now
      const prev = bus.f64[D.decPrev]
      if (prev > 0 && running) {
        const p = now - prev
        bus.f32[F.decPeriod] = p
        bus.f32[F.decPeriodMax] = Math.max(bus.f32[F.decPeriodMax], p)
      }
      bus.f64[D.decPrev] = now
      return anira_status.ANIRA_OK
    },
    afterInference(ctx: number, prepared: number): number {
      const bus = busOf(prepared)
      const now = performance.now()
      if (role === 'enc') {
        const t = tensorAt(prepared)
        if (module._anira_processor_output_tensor(ctx, 0, t) !== anira_status.ANIRA_OK) {
          return anira_status.ANIRA_ERROR_INVALID_ARGUMENT
        }
        const src = abi.anira_tensor_data_f32(t) >>> 2
        const seq = bus.i32[I.encSeq]
        const slot = seq % RING
        bus.raw.set(heap(module).HEAPF32.subarray(src, src + DIMS), slot * DIMS)
        const dt = now - bus.f64[D.encT0]
        bus.f32[F.encLast] = dt
        bus.f32[F.encMax] = Math.max(bus.f32[F.encMax], dt)
        bus.f32[F.encEma] = ema(bus.f32[F.encEma], dt)
        bus.i32[I.encCalls]++
        Atomics.store(bus.i32, I.encSeq, seq + 1)
        Atomics.notify(bus.i32, I.encSeq)
      } else {
        const dt = now - bus.f64[D.decT0]
        bus.f32[F.decLast] = dt
        bus.f32[F.decMax] = Math.max(bus.f32[F.decMax], dt)
        bus.f32[F.decEma] = ema(bus.f32[F.decEma], dt)
        bus.i32[I.decCalls]++
      }
      return anira_status.ANIRA_OK
    },
  }
}

defineProcessor(TAP_ENC, make('enc'))
defineProcessor(TAP_DEC, make('dec'))
void OFF_RING_RAW, OFF_RING_USED
