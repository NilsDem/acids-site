// Plain ink rotary knob (SVG): thin outline, needle, value arc.
export type KnobOpts = {
  label: string; min: number; max: number; value: number; def?: number
  bipolar?: boolean; fmt?: (v: number) => string; onChange: (v: number) => void
}
const R = 21, C = 28, A0 = -135, A1 = 135
const pt = (deg: number, r = R) => {
  const a = ((deg - 90) * Math.PI) / 180
  return [C + r * Math.cos(a), C + r * Math.sin(a)]
}
const arc = (a: number, b: number) => {
  if (Math.abs(b - a) < 0.01) return ''
  const [x0, y0] = pt(a), [x1, y1] = pt(b)
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 ${Math.abs(b - a) > 180 ? 1 : 0} ${b > a ? 1 : 0} ${x1.toFixed(2)} ${y1.toFixed(2)}`
}
export class Knob {
  value: number
  el = document.createElement('div')
  private val: HTMLElement
  private fill: SVGPathElement
  private needle: SVGLineElement
  constructor(parent: HTMLElement, private o: KnobOpts) {
    this.value = o.value
    const def = o.def ?? o.value
    this.el.className = 'knob'
    let ticks = ''
    for (let i = 0; i <= 10; i++) { const a = A0 + (i / 10) * (A1 - A0), [x0, y0] = pt(a, 24.5), [x1, y1] = pt(a, i % 5 ? 26 : 27.5); ticks += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#050505" stroke-width=".8"/>` }
    this.el.innerHTML = `<div class="val"></div><svg viewBox="0 0 56 56">${ticks}<path d="${arc(A0, A1)}" fill="none" stroke="#d4d4d4" stroke-width="1.5"/>
      <path class="f" fill="none" stroke="#050505" stroke-width="2.4"/><circle cx="28" cy="28" r="14" fill="#fff" stroke="#050505" stroke-width="1"/>
      <line class="n" x1="28" y1="28" stroke="#050505" stroke-width="1.5" stroke-linecap="round"/></svg>
      <div class="lab">${o.label}</div>`
    this.val = this.el.querySelector('.val')!
    this.fill = this.el.querySelector('.f')!
    this.needle = this.el.querySelector('.n')!
    parent.appendChild(this.el)
    let y0 = 0, v0 = 0
    this.el.addEventListener('pointerdown', (e) => {
      this.el.setPointerCapture(e.pointerId); y0 = e.clientY; v0 = this.value
      const mv = (m: PointerEvent) => this.set(v0 + ((y0 - m.clientY) / (m.shiftKey ? 700 : 160)) * (o.max - o.min), true)
      const up = () => { this.el.removeEventListener('pointermove', mv); this.el.removeEventListener('pointerup', up) }
      this.el.addEventListener('pointermove', mv); this.el.addEventListener('pointerup', up)
    })
    this.el.addEventListener('dblclick', () => this.set(def, true))
    this.el.addEventListener('wheel', (e) => { e.preventDefault(); this.set(this.value - Math.sign(e.deltaY) * (o.max - o.min) / 100, true) }, { passive: false })
    this.set(o.value, false)
  }
  set(v: number, emit: boolean) {
    const o = this.o
    this.value = Math.min(o.max, Math.max(o.min, v))
    const t = (this.value - o.min) / (o.max - o.min)
    const ang = A0 + t * (A1 - A0)
    this.fill.setAttribute('d', arc(o.bipolar ? 0 : A0, ang))
    const [x, y] = pt(ang, 14)
    this.needle.setAttribute('x2', String(x)); this.needle.setAttribute('y2', String(y))
    this.val.textContent = (o.fmt ?? ((n) => n.toFixed(2)))(this.value)
    if (emit) o.onChange(this.value)
  }
}
