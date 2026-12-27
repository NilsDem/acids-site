// The "latent bus": one block of the WebAssembly heap shared by the page (main thread), the
// encoder-side processor hook (inference Worker A) and the decoder-side hook (Worker B).
// Latents never leave this block at audio rate: the encoder hook writes one frame (128 floats) per
// inference into a ring indexed by a frame counter, the decoder hook reads the newest frame, applies
// the UI's edits and writes the result into the decoder's latent input tensor.
export const DIMS = 128
export const RING = 64 // frames kept

// Byte offsets (all 8-aligned).
export const OFF_I32 = 0 // Int32 header, 64 words
export const OFF_F32 = 256 // Float32 stats, 64 words
export const OFF_F64 = 512 // Float64 clocks, 16 words
export const OFF_EDIT = 768 // Float32: offset[128], scale[128], then control words
export const OFF_TENSORS = 2048 // two 216-byte tensor records (enc, dec)
export const OFF_RING_RAW = 4096 // RING x DIMS floats: encoder output
export const OFF_RING_USED = OFF_RING_RAW + RING * DIMS * 4 // decoder input after edits
export const OFF_RING_PICKED = OFF_RING_USED + RING * DIMS * 4 // the same frames before edits, for display
export const BYTES = OFF_RING_PICKED + RING * DIMS * 4

// Int32 header words.
export const I = {
  encSeq: 0, // frames the encoder completed (ring slot = seq % RING)
  decCalls: 1, // decoder inferences
  decUsedSeq: 2, // encoder frames consumed so far (index+1 of the newest used)
  mode: 3, // 0 = latest (pipelined, hold last), 1 = wait (sequential: wait for a fresh frame)
  waitMs: 4, // wait budget of mode 1
  running: 5, // 0 during warm-up
  held: 6, // decoder calls that reused a latent frame (encoder late)
  encCalls: 7,
  waitTimeouts: 8, // mode 1 waits that ran out
  freeze: 9, // 1: decoder ignores new encoder frames
} as const

// Float32 stats words.
export const F = {
  encLast: 0, encMax: 1, encEma: 2, decLast: 3, decMax: 4, decEma: 5,
  encPeriod: 6, encPeriodMax: 7, decPeriod: 8, decPeriodMax: 9,
} as const

// Float64 clock words.
export const D = { encT0: 0, decT0: 1, encPrev: 2, decPrev: 3 } as const

// Float32 words inside the edit region.
export const E = {
  offset: 0, // [128]
  scale: DIMS, // [128]
  ctl: 2 * DIMS, // padOn, padX, padY, padRange, edit (1 = apply)
} as const
// free0..free3 (5..8): decoder ignores the encoder for that dim and uses edit.offset[k] as its value
export const CTL = { padOn: 0, padX: 1, padY: 2, padRange: 3, edit: 4, free0: 5 } as const
export const NFREE = 4

export const views = (buffer: ArrayBufferLike, base: number) => ({
  i32: new Int32Array(buffer, base + OFF_I32, 64),
  f32: new Float32Array(buffer, base + OFF_F32, 64),
  f64: new Float64Array(buffer, base + OFF_F64, 16),
  edit: new Float32Array(buffer, base + OFF_EDIT, 2 * DIMS + 16),
  raw: new Float32Array(buffer, base + OFF_RING_RAW, RING * DIMS),
  used: new Float32Array(buffer, base + OFF_RING_USED, RING * DIMS),
  picked: new Float32Array(buffer, base + OFF_RING_PICKED, RING * DIMS),
})
export type Bus = ReturnType<typeof views>
