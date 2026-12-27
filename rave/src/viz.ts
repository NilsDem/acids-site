// Ink-on-paper canvas views, all driven by one rAF loop and one shared time base (Clock) so the
// input and output views scroll in lockstep.
const COL_DT = 1 / 60 // one display column per 1/60 s
const PX = 2 // css px per column (120 px/s)
const INK = '#050505'
const LINE = '#dedede' // same grey as the site's separation lines
const MONO = '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace'

export class Clock {
  acc = 0; n = 0; total = 0; dt = 1 / 60
  tick(dt: number) {
    this.dt = Math.min(dt, 0.1); this.acc += this.dt
    this.n = Math.floor(this.acc / COL_DT); this.acc -= this.n * COL_DT; this.total += this.n
  }
  get shift() { return (this.acc / COL_DT) * PX }
}

export const fit = (c: HTMLCanvasElement) => {
  const r = c.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d))
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
  const g = c.getContext('2d')!
  g.setTransform(d, 0, 0, d, 0, 0)
  g.clearRect(0, 0, r.width, r.height)
  return { g, w: r.width, h: r.height }
}

/** Seconds ruler along the top edge; ticks scroll with the data. */
const timeRuler = (g: CanvasRenderingContext2D, w: number, clock: Clock, labels = true) => {
  g.font = MONO; g.fillStyle = '#515151'; g.strokeStyle = '#9a9a9a'; g.lineWidth = 1
  const cols = Math.ceil(w / PX) + 2
  const first = clock.total - cols
  g.beginPath()
  for (let c = Math.ceil(first / 6) * 6; c <= clock.total; c += 6) {
    const x = Math.round(w - (clock.total - c) * PX - clock.shift) + 0.5
    const big = c % 60 === 0
    g.moveTo(x, 0); g.lineTo(x, big ? 7 : 3)
    if (big && labels && x > 24 && x < w - 8) g.fillText(c === clock.total ? '0' : `-${Math.round((clock.total - c) / 60)}s`, x + 3, 17)
  }
  g.stroke()
}

/** The actual waveform: one min/max pen stroke per column, older history in pencil grey. */
export class Scope {
  private N = 1400
  private lo = new Float32Array(this.N); private hi = new Float32Array(this.N)
  private head = 0
  private buf = new Float32Array(4096)
  peak = 0
  constructor(private c: HTMLCanvasElement, private an: () => AnalyserNode | null, private clock: Clock, private ruler = true) {}
  frame(sr: number) {
    const k = this.clock
    let lo = 0, hi = 0
    const an = this.an()
    if (an) {
      an.getFloatTimeDomainData(this.buf)
      const n = Math.min(this.buf.length, Math.max(64, Math.round(sr * k.dt)))
      for (let i = this.buf.length - n; i < this.buf.length; i++) { const v = this.buf[i]; if (v < lo) lo = v; if (v > hi) hi = v }
    }
    this.peak = Math.max(Math.abs(lo), hi)
    for (let i = 0; i < k.n; i++) { this.head = (this.head + 1) % this.N; this.lo[this.head] = lo; this.hi[this.head] = hi }
    this.draw()
  }
  private draw() {
    const { g, w, h } = fit(this.c), k = this.clock
    const mid = h / 2, n = Math.min(this.N - 2, Math.ceil(w / PX) + 2)
    g.strokeStyle = '#ececec'; g.lineWidth = 1
    g.beginPath(); g.moveTo(0, Math.round(mid) + 0.5); g.lineTo(w, Math.round(mid) + 0.5); g.stroke()
    const amp = mid * 0.92
    const idx = (i: number) => (this.head - (n - 1 - i) + this.N * 2) % this.N
    const B = 24
    for (let b = 0; b < B; b++) { // age buckets, pencil -> ink
      const t = b / (B - 1)
      g.strokeStyle = `rgb(${Math.round(175 - 170 * Math.pow(t, 0.7))},${Math.round(175 - 170 * Math.pow(t, 0.7))},${Math.round(175 - 170 * Math.pow(t, 0.7))})`
      g.lineWidth = 0.9 + 0.35 * t
      g.beginPath()
      const i0 = Math.floor((b * n) / B), i1 = Math.floor(((b + 1) * n) / B) + 1
      for (let i = i0; i < Math.min(n, i1); i++) {
        const j = idx(i), x = w - (n - 1 - i) * PX - k.shift
        const y0 = mid - this.hi[j] * amp, y1 = mid - this.lo[j] * amp
        g.moveTo(x, Math.min(y0, y1 - 0.8)); g.lineTo(x, Math.max(y1, y0 + 0.8))
      }
      g.stroke()
    }
    if (this.ruler) {
      timeRuler(g, w, k, false)
      g.font = MONO; g.fillStyle = '#515151'
      g.fillText('+1', 4, 10); g.fillText('0', 4, mid - 3); g.fillText('-1', 4, h - 4)
    }
  }
}

/** Four latent lanes, raw as pencil, edited as ink. */
export class LatentView {
  private N = 1400
  private raw: Float32Array[]; private ed: Float32Array[]
  private head = 0
  constructor(private c: HTMLCanvasElement, private nd: number, private clock: Clock, private range = 2.5) {
    this.raw = Array.from({ length: nd }, () => new Float32Array(this.N)); this.ed = Array.from({ length: nd }, () => new Float32Array(this.N))
  }
  frame(raw: ArrayLike<number> | null, edited: ArrayLike<number> | null, free: boolean[]) {
    const k = this.clock
    for (let i = 0; i < k.n; i++) {
      this.head = (this.head + 1) % this.N
      for (let d = 0; d < this.nd; d++) { this.raw[d][this.head] = raw ? raw[d] : 0; this.ed[d][this.head] = edited ? edited[d] : 0 }
    }
    const { g, w, h } = fit(this.c)
    const lane = h / this.nd, n = Math.min(this.N - 2, Math.ceil(w / PX) + 2)
    const x = (i: number) => w - (n - 1 - i) * PX - k.shift
    const idx = (i: number) => (this.head - (n - 1 - i) + this.N * 2) % this.N
    g.font = MONO
    for (let d = 0; d < this.nd; d++) {
      const top = lane * d, cy = top + lane / 2, sc = (lane * 0.44) / this.range
      g.strokeStyle = LINE; g.lineWidth = 1
      if (d) { g.beginPath(); g.moveTo(0, Math.round(top) + 0.5); g.lineTo(w, Math.round(top) + 0.5); g.stroke() }
      g.strokeStyle = '#ececec'
      g.beginPath(); g.moveTo(0, Math.round(cy) + 0.5); g.lineTo(w, Math.round(cy) + 0.5); g.stroke()
      const path = (arr: Float32Array) => {
        g.beginPath()
        for (let i = 0; i < n; i++) { const px = x(i), py = cy - Math.max(-this.range, Math.min(this.range, arr[idx(i)])) * sc; i ? g.lineTo(px, py) : g.moveTo(px, py) }
      }
      g.lineJoin = 'round'
      g.setLineDash(free[d] ? [2, 3] : []); g.lineWidth = 1; g.strokeStyle = '#a8a8a8'; path(this.raw[d]); g.stroke(); g.setLineDash([])
      g.lineWidth = 1.4; g.strokeStyle = INK; path(this.ed[d]); g.stroke()
      g.fillStyle = INK; g.font = MONO
      const name = `z${d}${free[d] ? '  free' : ''}`
      g.fillStyle = '#fffc'; g.fillRect(3, top + 3, g.measureText(name).width + 6, 13)
      g.fillStyle = INK; g.fillText(name, 6, top + 13)
      g.font = MONO
    }
  }
}

/** Overview of the loaded file with a loopable region (drag), playhead; double-click clears. */
export class Timeline {
  private mn: Float32Array = new Float32Array(0); private mx: Float32Array = new Float32Array(0)
  dur = 0
  region: [number, number] = [0, 1] // fractions
  onRegion: (ls: number, le: number) => void = () => {}
  private drag: { mode: 'new' | 'ls' | 'le'; anchor: number } | null = null
  constructor(private c: HTMLCanvasElement) {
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
    const { g, w, h } = fit(this.c)
    g.font = MONO
    if (!this.dur) {
      g.fillStyle = '#515151'; g.fillText('no file loaded: drop audio here', 10, h / 2 + 3); return
    }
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
    if (playFrac !== null) {
      const x = Math.round(playFrac * w) + 0.5
      g.strokeStyle = INK; g.lineWidth = 1; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke()
      g.fillStyle = INK; g.beginPath(); g.moveTo(x - 4, 0); g.lineTo(x + 4, 0); g.lineTo(x, 6); g.fill()
    }
  }
}

export type Filt = { f: number; q: number }
const F0 = 20, F1 = 20000, Q0 = -3, Q1 = 21, DB0 = -36, DB1 = 18
export const xToF = (t: number) => F0 * Math.pow(F1 / F0, t)
export const fToX = (f: number) => Math.log(f / F0) / Math.log(F1 / F0)

/** X/Y filter pad: x = cutoff (log), y = resonance. Grey spectrum, ink response curve. */
export class FilterPad {
  hp: Filt = { f: 20, q: -3 }; lp: Filt = { f: 20000, q: -3 }
  onChange: () => void = () => {}
  private drag: 'hp' | 'lp' | null = null
  private hpN: BiquadFilterNode; private lpN: BiquadFilterNode
  private freqs = new Float32Array(240); private m1 = new Float32Array(240); private m2 = new Float32Array(240); private ph = new Float32Array(240)
  private spec = new Float32Array(2048)
  constructor(private c: HTMLCanvasElement, private an: () => AnalyserNode | null, private interactive = true) {
    const oc = new OfflineAudioContext(1, 1, 44100)
    this.hpN = new BiquadFilterNode(oc, { type: 'highpass' }); this.lpN = new BiquadFilterNode(oc, { type: 'lowpass' })
    for (let i = 0; i < 240; i++) this.freqs[i] = xToF(i / 239)
    const hpos = (k: 'hp' | 'lp', r: DOMRect) => [Math.min(r.width - 10, Math.max(10, fToX(this[k].f) * r.width)), Math.min(r.height - 24, Math.max(10, r.height - ((this[k].q - Q0) / (Q1 - Q0)) * r.height))]
    const near = (e: MouseEvent) => {
      const r = c.getBoundingClientRect()
      let best: 'hp' | 'lp' | null = null, bd = 24
      for (const k of ['hp', 'lp'] as const) { const [px, py] = hpos(k, r); const d = Math.hypot(px - (e.clientX - r.left), py - (e.clientY - r.top)); if (d < bd) { bd = d; best = k } }
      return best
    }
    if (!interactive) return
    c.addEventListener('pointerdown', (e) => { this.drag = near(e); if (this.drag) { c.setPointerCapture(e.pointerId); this.move(e) } })
    c.addEventListener('pointermove', (e) => { if (this.drag) this.move(e); else c.style.cursor = near(e) ? 'grab' : 'crosshair' })
    c.addEventListener('pointerup', () => (this.drag = null))
    c.addEventListener('dblclick', (e) => {
      const k = near(e); if (!k) return
      this[k] = k === 'hp' ? { f: 20, q: -3 } : { f: 20000, q: -3 }; this.onChange()
    })
  }
  private move(e: PointerEvent) {
    const r = this.c.getBoundingClientRect(), k = this.drag!
    const t = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height))
    this[k] = { f: xToF(t), q: Q0 + y * (Q1 - Q0) }
    this.onChange()
  }
  draw(sr: number) {
    const { g, w, h } = fit(this.c)
    g.font = MONO
    const X = (f: number) => fToX(f) * w, Y = (db: number) => h - ((db - DB0) / (DB1 - DB0)) * h
    g.lineWidth = 1; g.strokeStyle = '#e6e6e6'; g.fillStyle = '#515151'
    for (const f of [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000]) { g.beginPath(); g.moveTo(Math.round(X(f)) + 0.5, 0); g.lineTo(Math.round(X(f)) + 0.5, h); g.stroke() }
    for (const db of [-24, -12, 0, 12]) { g.strokeStyle = db === 0 ? '#b8b8b8' : '#e6e6e6'; g.beginPath(); g.moveTo(0, Math.round(Y(db)) + 0.5); g.lineTo(w, Math.round(Y(db)) + 0.5); g.stroke() }
    const an = this.an()
    if (an) {
      an.getFloatFrequencyData(this.spec)
      const nb = an.frequencyBinCount, bw = sr / 2 / nb
      g.beginPath(); g.moveTo(0, h)
      for (let px = 0; px <= w; px += 2) {
        const f = xToF(px / w), b = Math.min(nb - 1, Math.round(f / bw)), b2 = Math.min(nb - 1, Math.round(xToF(Math.min(1, (px + 2) / w)) / bw))
        let m = -120; for (let k = b; k <= Math.max(b, b2); k++) m = Math.max(m, this.spec[k])
        g.lineTo(px, h - Math.max(0, Math.min(1, (m + 100) / 80)) * h * 0.9)
      }
      g.lineTo(w, h); g.closePath(); g.fillStyle = '#e4e4e4'; g.fill(); g.strokeStyle = '#a0a0a0'; g.stroke()
    }
    for (const f of [100, 1000, 10000]) {
      const t = f >= 1000 ? `${f / 1000}k` : `${f}`, tw = g.measureText(t).width
      g.fillStyle = '#fffe'; g.fillRect(X(f) + 2, h - 15, tw + 4, 11)
      g.fillStyle = '#515151'; g.fillText(t, X(f) + 4, h - 6)
    }
    for (const db of this.interactive ? [-12, 0, 12] : [-24, -12, 0, 12]) g.fillText(`${db}`, 4, Y(db) - 2) // the high-pass label sits at -24
    
    if (!this.interactive) return
    this.hpN.frequency.value = this.hp.f; this.hpN.Q.value = this.hp.q; this.lpN.frequency.value = this.lp.f; this.lpN.Q.value = this.lp.q
    this.hpN.getFrequencyResponse(this.freqs, this.m1, this.ph); this.lpN.getFrequencyResponse(this.freqs, this.m2, this.ph)
    g.beginPath()
    for (let i = 0; i < 240; i++) { const db = 20 * Math.log10(Math.max(1e-5, this.m1[i] * this.m2[i])); const px = (i / 239) * w, py = Y(Math.max(DB0, Math.min(DB1, db))); i ? g.lineTo(px, py) : g.moveTo(px, py) }
    g.lineWidth = 1.6; g.strokeStyle = INK; g.lineJoin = 'round'; g.stroke()
    const r = { width: w, height: h } as DOMRect
    for (const k of ['hp', 'lp'] as const) {
      const px = Math.min(r.width - 10, Math.max(10, fToX(this[k].f) * w)), py = Math.min(h - 24, Math.max(10, h - ((this[k].q - Q0) / (Q1 - Q0)) * h))
      g.beginPath(); g.arc(px, py, 6, 0, 7); g.fillStyle = k === 'hp' ? INK : '#fff'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = INK; g.stroke()
      g.fillStyle = INK; g.font = MONO
      const f = this[k].f, lab = `${k.toUpperCase()} ${f >= 1000 ? (f / 1000).toFixed(1) + 'k' : Math.round(f)}Hz  ${this[k].q.toFixed(0)}dB`
      g.fillText(lab, Math.min(w - g.measureText(lab).width - 4, Math.max(4, px - 40)), py < 22 ? py + 18 : py - 10)
    }
  }
}
