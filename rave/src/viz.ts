// Ink-on-paper canvas views. The moving ones draw each moment of sound once, on a strip, then only
// slide that strip by whole screen pixels: thin lines redrawn between two pixels shimmer.
const RATE = 60 // columns per second of sound
const PX = 2 // css px per column
const HISTORY = 1400 // columns kept
const LAG = 2 // columns held back, so that the newest one is always ready when it scrolls in
const INK = '#050505'
const LINE = '#dedede' // same grey as the site's separation lines
const MID = '#ececec'
const GREY = '#515151'
const MONO = '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace'

/** Scroll position shared by the views. It follows the audio clock, smoothed, not the screen's. */
export class Clock {
  written = 0 // columns of sound so far
  fresh = 0 // of which new in this frame
  pos = 0 // column at the right edge
  time = 0 // audio time, in s
  private offset: number | null = null
  tick(dt: number, audioTime: number | null) {
    this.fresh = 0
    if (audioTime === null) { this.offset = null; return }
    this.offset ??= this.written - Math.floor(audioTime * RATE)
    this.time = audioTime
    const now = audioTime * RATE + this.offset
    this.fresh = Math.max(0, Math.floor(now) - this.written)
    this.written += this.fresh
    const next = this.pos + dt * RATE, error = now - LAG - next
    this.pos = Math.min(this.written, Math.abs(error) > 8 ? now - LAG : Math.max(this.pos, next + error * 0.08))
  }
  /** Audio time at which a column starts. */
  timeOf(column: number) { return (column - (this.offset ?? 0)) / RATE }
}

/** A canvas that knows its size without asking the page at every frame. */
class Surface {
  w = 0; h = 0; d = 1
  dirty = true
  g: CanvasRenderingContext2D
  constructor(readonly c: HTMLCanvasElement) {
    this.g = c.getContext('2d')!
    new ResizeObserver(() => this.measure()).observe(c)
    this.measure()
  }
  private measure() { this.w = this.c.clientWidth; this.h = this.c.clientHeight; this.dirty = true }
  /** Clears the canvas for a new drawing, or returns false when there is nothing to update. */
  begin(active: boolean) {
    const d = Math.min(window.devicePixelRatio || 1, 2)
    if ((!active && !this.dirty && d === this.d) || !this.w || !this.h) return false
    this.d = d; this.dirty = false
    const w = Math.round(this.w * d), h = Math.round(this.h * d)
    if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h }
    this.g.setTransform(d, 0, 0, d, 0, 0)
    this.g.clearRect(0, 0, this.w, this.h)
    this.g.font = MONO
    return true
  }
}

/** The strip: a ring of columns, each drawn once by paint(g, column, x). */
class Strip {
  private off = document.createElement('canvas')
  private g = this.off.getContext('2d')!
  private n = 0; private px = 0; private h = 0; private d = 0
  private done = 0 // columns drawn so far
  constructor(private paint: (g: CanvasRenderingContext2D, column: number, x: number) => void) {}
  draw(to: Surface, clock: Clock) {
    const n = Math.min(HISTORY - 1, Math.ceil(to.w / PX) + 24), px = Math.round(PX * to.d), h = to.c.height
    if (n !== this.n || px !== this.px || h !== this.h) {
      this.n = n; this.px = px; this.h = h; this.d = to.d; this.done = 0
      this.off.width = n * px; this.off.height = h
    }
    for (let c = Math.max(this.done, clock.written - n, 0); c < clock.written; c++) {
      const x = c % n
      this.g.setTransform(px / PX, 0, 0, this.d, 0, 0)
      this.g.clearRect(x * PX, 0, PX, h)
      this.paint(this.g, c, x * PX)
      if (x === 0) this.paint(this.g, c, n * PX) // its left half belongs at the end of the ring
    }
    this.done = clock.written
    const width = to.c.width, total = n * px
    const from = (((Math.round(clock.pos * px) - width) % total) + total) % total
    const first = Math.min(width, total - from)
    to.g.save()
    to.g.setTransform(1, 0, 0, 1, 0, 0)
    to.g.drawImage(this.off, from, 0, first, h, 0, 0, first, h)
    if (first < width) to.g.drawImage(this.off, 0, 0, width - first, h, first, 0, width - first, h)
    to.g.restore()
  }
}

/** Lighter towards the left: older. */
const fade = ({ g, w, h }: Surface) => {
  const veil = g.createLinearGradient(0, 0, w, 0)
  veil.addColorStop(0, 'rgb(255 255 255 / 70%)'); veil.addColorStop(0.6, 'rgb(255 255 255 / 25%)'); veil.addColorStop(1, 'rgb(255 255 255 / 0%)')
  g.fillStyle = veil; g.fillRect(0, 0, w, h)
}
const hline = (g: CanvasRenderingContext2D, y: number, w: number, color: string) => { g.fillStyle = color; g.fillRect(0, Math.round(y), w, 1) }

/** Scrolling waveform: lowest and highest value of each column of sound. */
export class Scope {
  private lo = new Float32Array(HISTORY); private hi = new Float32Array(HISTORY)
  private buf = new Float32Array(8192)
  private to: Surface
  private strip: Strip
  peak = 0
  constructor(c: HTMLCanvasElement, private an: () => AnalyserNode | null, private clock: Clock, private ruler = true) {
    this.to = new Surface(c)
    this.strip = new Strip((g, column, x) => {
      const mid = this.to.h / 2, amp = mid * 0.92, i = column % HISTORY
      const top = mid - this.hi[i] * amp, bottom = mid - this.lo[i] * amp
      g.fillStyle = INK
      g.fillRect(x, Math.min(top, mid - 0.5), 1, Math.max(1, bottom - top))
      if (this.ruler && column % 6 === 0) { g.fillStyle = '#9a9a9a'; g.fillRect(x, 0, 1, column % RATE ? 3 : 7) }
    })
  }
  frame(sr: number, active: boolean) {
    const k = this.clock, an = this.an()
    if (an && k.fresh) {
      const size = an.fftSize
      const buf = this.buf.subarray(0, size)
      an.getFloatTimeDomainData(buf)
      const at = (time: number) => Math.min(size, Math.max(0, Math.round(size - (k.time - time) * sr)))
      this.peak = 0
      for (let c = k.written - Math.min(k.fresh, HISTORY); c < k.written; c++) {
        let lo = 0, hi = 0
        for (let i = at(k.timeOf(c)), end = at(k.timeOf(c + 1)); i < end; i++) { const v = buf[i]; if (v < lo) lo = v; if (v > hi) hi = v }
        this.lo[c % HISTORY] = lo; this.hi[c % HISTORY] = hi
        this.peak = Math.max(this.peak, -lo, hi)
      }
    }
    const { to } = this
    if (!to.begin(active)) return
    hline(to.g, to.h / 2, to.w, MID)
    this.strip.draw(to, k)
    fade(to)
    if (!this.ruler) return
    to.g.fillStyle = GREY
    to.g.fillText('+1', 4, 12); to.g.fillText('0', 4, to.h / 2 - 3); to.g.fillText('-1', 4, to.h - 4)
  }
}

/** One lane per latent: the encoder's value in grey, the one sent to the decoder in ink. */
export class LatentView {
  private raw: Float32Array[]; private ed: Float32Array[]
  private to: Surface
  private strip: Strip
  constructor(c: HTMLCanvasElement, private nd: number, private clock: Clock, private range = 2.5) {
    const lanes = () => Array.from({ length: nd }, () => new Float32Array(HISTORY))
    this.raw = lanes(); this.ed = lanes()
    this.to = new Surface(c)
    this.strip = new Strip((g, column, x) => {
      if (!column) return
      const lane = this.to.h / nd, scale = (lane * 0.44) / range, i = column % HISTORY, before = (column - 1) % HISTORY
      g.lineCap = 'round'
      for (let d = 0; d < nd; d++) {
        const y = (v: number) => lane * (d + 0.5) - Math.max(-range, Math.min(range, v)) * scale
        const segment = (values: Float32Array, color: string, width: number) => {
          g.strokeStyle = color; g.lineWidth = width
          g.beginPath(); g.moveTo(x - PX / 2, y(values[before])); g.lineTo(x + PX / 2, y(values[i])); g.stroke()
        }
        segment(this.raw[d], '#a8a8a8', 1)
        segment(this.ed[d], INK, 1.4)
      }
    })
  }
  /** Value sent to the decoder at a column. */
  at(d: number, column: number) { return this.ed[d][column % HISTORY] }
  frame(raw: ArrayLike<number>, edited: ArrayLike<number>, active: boolean) {
    const k = this.clock, n = Math.min(k.fresh, HISTORY)
    for (let d = 0; d < this.nd; d++) {
      const last = (k.written - n - 1 + HISTORY) % HISTORY
      const r0 = this.raw[d][last], e0 = this.ed[d][last]
      for (let j = 1; j <= n; j++) {
        const i = (k.written - n - 1 + j) % HISTORY
        this.raw[d][i] = r0 + ((raw[d] - r0) * j) / n; this.ed[d][i] = e0 + ((edited[d] - e0) * j) / n
      }
    }
    const { to } = this
    if (!to.begin(active)) return
    const { g, w, h } = to, lane = h / this.nd
    for (let d = 0; d < this.nd; d++) { if (d) hline(g, lane * d, w, LINE); hline(g, lane * (d + 0.5), w, MID) }
    this.strip.draw(to, k)
    for (let d = 0; d < this.nd; d++) {
      const name = `z${d}`, top = lane * d
      g.fillStyle = '#fffc'; g.fillRect(3, top + 3, g.measureText(name).width + 6, 13)
      g.fillStyle = INK; g.fillText(name, 6, top + 13)
    }
  }
}

/** X/Y pad: two latents of choice. The trail is where they have just been; the handle sets their bias. */
export class XYPad {
  dims: [number, number] = [0, 1]
  onMove: (x: number, y: number) => void = () => {}
  private to: Surface
  private bias: [number, number] = [0, 0]
  constructor(c: HTMLCanvasElement, private lat: LatentView, private clock: Clock, private range = 4) {
    this.to = new Surface(c)
    let drag = false
    const move = (e: PointerEvent) => {
      const b = c.getBoundingClientRect(), { w, h } = this.to, k = this.scale(w, h)
      const value = (px: number, s: number) => { const v = Math.max(-range, Math.min(range, px / s)); return Math.abs(v) * s < 5 ? 0 : v } // easy to put back at 0
      this.onMove(value(e.clientX - b.left - w / 2, k[0]), value(h / 2 - (e.clientY - b.top), k[1]))
    }
    c.addEventListener('pointerdown', (e) => { drag = true; c.setPointerCapture(e.pointerId); move(e) })
    c.addEventListener('pointermove', (e) => { if (drag) move(e) })
    for (const end of ['pointerup', 'pointercancel']) c.addEventListener(end, () => { drag = false })
    c.addEventListener('dblclick', () => this.onMove(0, 0))
  }
  private scale(w: number, h: number) { return [(w / 2 - 14) / this.range, (h / 2 - 14) / this.range] }
  redraw() { this.to.dirty = true }
  setBias(x: number, y: number) { if (x !== this.bias[0] || y !== this.bias[1]) { this.bias = [x, y]; this.redraw() } }
  frame(now: ArrayLike<number>, active: boolean) {
    const { to } = this
    if (!to.begin(active)) return
    const { g, w, h } = to, [kx, ky] = this.scale(w, h), [dx, dy] = this.dims, R = this.range
    const X = (v: number) => w / 2 + Math.max(-R, Math.min(R, v)) * kx, Y = (v: number) => h / 2 - Math.max(-R, Math.min(R, v)) * ky
    for (let i = -R; i <= R; i++) {
      g.fillStyle = i ? '#f3f3f3' : LINE
      g.fillRect(Math.round(X(i)), 0, 1, h); g.fillRect(0, Math.round(Y(i)), w, 1)
    }
    // The last two seconds, fading out.
    const N = Math.min(2 * RATE, this.clock.written)
    g.lineCap = 'round'; g.lineWidth = 1.4
    let x0 = 0, y0 = 0
    for (let j = 0; j <= N; j++) {
      const c = this.clock.written - N + j
      const x = X(j < N ? this.lat.at(dx, c) : now[dx]), y = Y(j < N ? this.lat.at(dy, c) : now[dy])
      if (j) { g.strokeStyle = `rgb(5 5 5 / ${Math.round(100 * (j / N) ** 1.6)}%)`; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x, y); g.stroke() }
      x0 = x; y0 = y
    }
    if (N) { g.fillStyle = INK; g.beginPath(); g.arc(x0, y0, 3.5, 0, 7); g.fill() }
    g.beginPath(); g.arc(X(this.bias[0]), Y(this.bias[1]), 9, 0, 7); g.fillStyle = 'rgb(255 255 255 / 60%)'; g.fill()
    g.lineWidth = 1.5; g.strokeStyle = INK; g.stroke()
  }
}

/** Overview of the loaded file with a loopable region (drag), playhead; double-click clears. */
export class Timeline {
  private mn: Float32Array = new Float32Array(0); private mx: Float32Array = new Float32Array(0)
  dur = 0
  region: [number, number] = [0, 1] // fractions
  gain = 1 // scales the drawing, cut off at full scale
  onRegion: (ls: number, le: number) => void = () => {}
  private to: Surface
  private still = document.createElement('canvas') // everything but the playhead
  private key = ''
  private drag: { mode: 'new' | 'ls' | 'le'; anchor: number } | null = null
  constructor(c: HTMLCanvasElement) {
    this.to = new Surface(c)
    const fx = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) }
    c.addEventListener('pointerdown', (e) => {
      if (!this.dur) return
      const x = fx(e), px = c.getBoundingClientRect().width
      c.setPointerCapture(e.pointerId)
      if (Math.abs(x - this.region[0]) * px < 7 && this.region[1] - this.region[0] < 0.999) this.drag = { mode: 'ls', anchor: 0 }
      else if (Math.abs(x - this.region[1]) * px < 7 && this.region[1] - this.region[0] < 0.999) this.drag = { mode: 'le', anchor: 0 }
      else this.drag = { mode: 'new', anchor: x }
    })
    c.addEventListener('pointermove', (e) => {
      const x = fx(e)
      if (!this.drag) { const px = c.getBoundingClientRect().width; c.style.cursor = Math.min(Math.abs(x - this.region[0]), Math.abs(x - this.region[1])) * px < 7 ? 'ew-resize' : 'crosshair'; return }
      const d = this.drag
      if (d.mode === 'new') this.region = [Math.min(d.anchor, x), Math.max(d.anchor, x)]
      else if (d.mode === 'ls') this.region[0] = Math.min(x, this.region[1] - 0.005)
      else this.region[1] = Math.max(x, this.region[0] + 0.005)
    })
    c.addEventListener('pointerup', () => {
      if (!this.drag) return
      this.drag = null
      if (this.region[1] - this.region[0] < 0.005) this.region = [0, 1]
      this.emit()
    })
    c.addEventListener('dblclick', () => { this.region = [0, 1]; this.emit() })
  }
  private emit() { this.onRegion(this.region[0] * this.dur, this.region[1] * this.dur) }
  setData(pcm: Float32Array | null, sr: number) {
    this.to.dirty = true; this.key = ''
    if (!pcm) { this.dur = 0; return }
    const B = 1600, mn = new Float32Array(B), mx = new Float32Array(B), step = pcm.length / B
    for (let b = 0; b < B; b++) {
      let lo = 0, hi = 0
      for (let i = Math.floor(b * step); i < Math.floor((b + 1) * step); i++) { const v = pcm[i]; if (v < lo) lo = v; if (v > hi) hi = v }
      mn[b] = lo; mx[b] = hi
    }
    this.mn = mn; this.mx = mx; this.dur = pcm.length / sr; this.region = [0, 1]
  }
  draw(playFrac: number | null) {
    const { to } = this
    if (!to.begin(true)) return
    if (!this.dur) { to.g.fillStyle = GREY; to.g.fillText('no file loaded: drop audio here', 10, to.h / 2 + 3); return }
    const key = [to.c.width, to.c.height, this.gain, ...this.region].join()
    if (key !== this.key) {
      this.key = key
      this.still.width = to.c.width; this.still.height = to.c.height
      const g = this.still.getContext('2d')!
      g.setTransform(to.d, 0, 0, to.d, 0, 0)
      this.drawStill(g, to.w, to.h)
    }
    to.g.drawImage(this.still, 0, 0, to.w, to.h)
    if (playFrac === null) return
    const x = Math.round(playFrac * to.w)
    to.g.fillStyle = INK; to.g.fillRect(x, 0, 1, to.h)
    to.g.beginPath(); to.g.moveTo(x - 3.5, 0); to.g.lineTo(x + 4.5, 0); to.g.lineTo(x + 0.5, 6); to.g.fill()
  }
  private drawStill(g: CanvasRenderingContext2D, w: number, h: number) {
    g.font = MONO
    const mid = h / 2 + 4, amp = (h / 2 - 8) * 0.95, B = this.mn.length
    const [a, b] = this.region, whole = b - a > 0.999
    if (!whole) { g.fillStyle = '#ececec'; g.fillRect(a * w, 0, (b - a) * w, h) }
    for (let pass = 0; pass < 2; pass++) {
      g.save()
      if (!whole) { g.beginPath(); if (pass) g.rect(a * w, 0, (b - a) * w, h); else { g.rect(0, 0, a * w, h); g.rect(b * w, 0, w - b * w, h) } g.clip() }
      else if (pass === 0) { g.restore(); continue }
      g.strokeStyle = pass || whole ? INK : '#9a9a9a'; g.lineWidth = 1
      g.beginPath()
      for (let px = 0; px < w; px++) {
        const i0 = Math.floor((px / w) * B), i1 = Math.max(i0 + 1, Math.floor(((px + 1) / w) * B))
        let lo = 0, hi = 0
        for (let i = i0; i < Math.min(B, i1); i++) { lo = Math.min(lo, this.mn[i]); hi = Math.max(hi, this.mx[i]) }
        lo = Math.max(-1, lo * this.gain); hi = Math.min(1, hi * this.gain)
        g.moveTo(px + 0.5, mid - hi * amp - 0.4); g.lineTo(px + 0.5, mid - lo * amp + 0.4)
      }
      g.stroke(); g.restore()
    }
    // time ruler
    g.strokeStyle = '#9a9a9a'; g.fillStyle = '#515151'; g.beginPath()
    const stepS = this.dur > 60 ? 10 : this.dur > 20 ? 5 : this.dur > 8 ? 2 : 1
    for (let t = 0; t <= this.dur; t += stepS) { const x = Math.round((t / this.dur) * w) + 0.5; g.moveTo(x, 0); g.lineTo(x, 6); if (x < w - 18) g.fillText(`${t}s`, x + 3, 15) }
    g.stroke()
    if (!whole) {
      g.strokeStyle = INK; g.lineWidth = 1.5
      g.beginPath(); g.moveTo(Math.round(a * w) + 0.5, 0); g.lineTo(Math.round(a * w) + 0.5, h); g.moveTo(Math.round(b * w) - 0.5, 0); g.lineTo(Math.round(b * w) - 0.5, h); g.stroke()
      g.fillStyle = INK; g.fillRect(a * w, h - 5, 6, 5); g.fillRect(b * w - 6, h - 5, 6, 5)
    }
  }
}

export type Filt = { f: number; q: number }
const F0 = 20, F1 = 20000, Q0 = -3, Q1 = 21, DB0 = -36, DB1 = 18
export const xToF = (t: number) => F0 * Math.pow(F1 / F0, t)
export const fToX = (f: number) => Math.log(f / F0) / Math.log(F1 / F0)

const OFF = { hp: 20, lp: 20000 } // where the handles start: no filter at all
/** At its starting frequency a filter lets everything through: 0 Hz or half the sample rate, by definition of the node. */
export const setFilters = (hpNode: BiquadFilterNode, lpNode: BiquadFilterNode, hp: Filt, lp: Filt) => {
  hpNode.frequency.value = hp.f <= OFF.hp ? 0 : hp.f; hpNode.Q.value = hp.q
  lpNode.frequency.value = lp.f >= OFF.lp ? lpNode.context.sampleRate / 2 : lp.f; lpNode.Q.value = lp.q
}
const EDGE = 13, TOP = 14, BOTTOM = 48 // room around the handles, with their text below

/** X/Y filter pad: x = cutoff (log), y = resonance. Grey spectrum, ink response curve. */
export class FilterPad {
  hp: Filt = { f: 20, q: -3 }; lp: Filt = { f: 20000, q: -3 }
  onChange: () => void = () => {}
  private drag: 'hp' | 'lp' | null = null
  private hpN: BiquadFilterNode; private lpN: BiquadFilterNode
  private freqs = new Float32Array(240); private m1 = new Float32Array(240); private m2 = new Float32Array(240); private ph = new Float32Array(240)
  private spec = new Float32Array(2048)
  private level = new Float32Array(0) // what is shown: rises fast, falls slowly
  private to: Surface
  constructor(private c: HTMLCanvasElement, private an: () => AnalyserNode | null, private interactive = true) {
    this.to = new Surface(c)
    const oc = new OfflineAudioContext(1, 1, 44100)
    this.hpN = new BiquadFilterNode(oc, { type: 'highpass' }); this.lpN = new BiquadFilterNode(oc, { type: 'lowpass' })
    for (let i = 0; i < 240; i++) this.freqs[i] = xToF(i / 239)
    const near = (e: MouseEvent) => {
      const r = c.getBoundingClientRect()
      let best: 'hp' | 'lp' | null = null, bd = 24
      for (const k of ['hp', 'lp'] as const) { const [px, py] = this.handle(k, r.width, r.height); const d = Math.hypot(px - (e.clientX - r.left), py - (e.clientY - r.top)); if (d < bd) { bd = d; best = k } }
      return best
    }
    if (!interactive) return
    c.addEventListener('pointerdown', (e) => { this.drag = near(e); if (this.drag) { c.setPointerCapture(e.pointerId); this.move(e) } })
    c.addEventListener('pointermove', (e) => { if (this.drag) this.move(e); else c.style.cursor = near(e) ? 'grab' : 'crosshair' })
    c.addEventListener('pointerup', () => (this.drag = null))
    c.addEventListener('dblclick', (e) => {
      const k = near(e); if (!k) return
      this[k] = k === 'hp' ? { f: 20, q: -3 } : { f: 20000, q: -3 }; this.to.dirty = true; this.onChange()
    })
  }
  private handle(k: 'hp' | 'lp', w: number, h: number) {
    const { f, q } = this[k]
    return [Math.min(w - EDGE, Math.max(EDGE, fToX(f) * w)), TOP + (1 - (q - Q0) / (Q1 - Q0)) * (h - TOP - BOTTOM)]
  }
  private move(e: PointerEvent) {
    const r = this.c.getBoundingClientRect(), k = this.drag!, x = e.clientX - r.left
    const y = Math.min(1, Math.max(0, 1 - (e.clientY - r.top - TOP) / (r.height - TOP - BOTTOM)))
    const home = k === 'hp' ? x <= EDGE + 3 : x >= r.width - EDGE - 3
    this[k] = { f: home ? OFF[k] : xToF(Math.min(1, Math.max(0, x / r.width))), q: Q0 + y * (Q1 - Q0) }
    this.to.dirty = true
    this.onChange()
  }
  draw(sr: number, dt: number, active: boolean) {
    if (!this.to.begin(active)) return
    const { g, w, h } = this.to
    const X = (f: number) => fToX(f) * w, Y = (db: number) => h - ((db - DB0) / (DB1 - DB0)) * h
    g.lineWidth = 1; g.strokeStyle = '#e6e6e6'; g.fillStyle = '#515151'
    for (const f of [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000]) { g.beginPath(); g.moveTo(Math.round(X(f)) + 0.5, 0); g.lineTo(Math.round(X(f)) + 0.5, h); g.stroke() }
    for (const db of [-24, -12, 0, 12]) { g.strokeStyle = db === 0 ? '#b8b8b8' : '#e6e6e6'; g.beginPath(); g.moveTo(0, Math.round(Y(db)) + 0.5); g.lineTo(w, Math.round(Y(db)) + 0.5); g.stroke() }
    const an = this.an(), points = Math.ceil(w / 2) + 1
    if (this.level.length !== points) this.level = new Float32Array(points)
    if (an) {
      an.getFloatFrequencyData(this.spec)
      for (let i = 0; i < this.spec.length; i++) if (!(this.spec[i] > -120)) this.spec[i] = -120 // silence is -Infinity
    }
    const bins = this.spec.length, bw = sr / 2 / bins, up = 1 - Math.exp(-dt / 0.03), down = 1 - Math.exp(-dt / 0.16)
    g.beginPath(); g.moveTo(0, h)
    for (let i = 0; i < points; i++) {
      let db = -120
      if (an) {
        const from = xToF(i / (points - 1)) / bw, end = Math.min(bins - 1, xToF((i + 1) / (points - 1)) / bw)
        const b = Math.min(bins - 2, Math.floor(from))
        db = this.spec[b] + (this.spec[b + 1] - this.spec[b]) * Math.min(1, from - b) // between two bins
        for (let q = b + 1; q <= end; q++) db = Math.max(db, this.spec[q])
      }
      const target = Math.max(0, Math.min(1, (db + 100) / 80))
      this.level[i] += (target - this.level[i]) * (target > this.level[i] ? up : down)
      g.lineTo((i / (points - 1)) * w, h - this.level[i] * h * 0.9)
    }
    g.lineTo(w, h); g.closePath(); g.fillStyle = '#e4e4e4'; g.fill(); g.strokeStyle = '#a0a0a0'; g.stroke()
    for (const f of [100, 1000, 10000]) {
      const t = f >= 1000 ? `${f / 1000}k` : `${f}`, tw = g.measureText(t).width
      g.fillStyle = '#fffe'; g.fillRect(X(f) + 2, h - 15, tw + 4, 11)
      g.fillStyle = '#515151'; g.fillText(t, X(f) + 4, h - 6)
    }
    for (const db of this.interactive ? [-12, 0, 12] : [-24, -12, 0, 12]) g.fillText(`${db}`, 4, Y(db) - 2) // the high-pass label sits at -24
    
    if (!this.interactive) return
    setFilters(this.hpN, this.lpN, this.hp, this.lp)
    this.hpN.getFrequencyResponse(this.freqs, this.m1, this.ph); this.lpN.getFrequencyResponse(this.freqs, this.m2, this.ph)
    g.beginPath()
    for (let i = 0; i < 240; i++) { const db = 20 * Math.log10(Math.max(1e-5, this.m1[i] * this.m2[i])); const px = (i / 239) * w, py = Y(Math.max(DB0, Math.min(DB1, db))); i ? g.lineTo(px, py) : g.moveTo(px, py) }
    g.lineWidth = 1.6; g.strokeStyle = INK; g.lineJoin = 'round'; g.stroke()
    let first = { x: 0, y: 0, width: 0 }
    for (const k of ['hp', 'lp'] as const) {
      const [px, py] = this.handle(k, w, h), { f, q } = this[k]
      g.beginPath(); g.arc(px, py, 9, 0, 7); g.fillStyle = k === 'hp' ? INK : '#fff'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = INK; g.stroke()
      const lab = `${k.toUpperCase()} ${f === OFF[k] ? 'off' : `${f >= 1000 ? (f / 1000).toFixed(1) + 'k' : Math.round(f)}Hz  ${q.toFixed(0)}dB`}`
      const width = g.measureText(lab).width, x = Math.min(w - width - 4, Math.max(4, px - width / 2))
      let y = py + 23
      if (k === 'hp') first = { x, y, width }
      else if (x < first.x + first.width + 8 && first.x < x + width + 8 && Math.abs(y - first.y) < 13) y = py - 15 // both in the same place
      g.fillStyle = INK; g.fillText(lab, x, y)
    }
  }
}
