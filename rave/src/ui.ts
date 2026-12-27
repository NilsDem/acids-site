// Plain ink rotary knob (SVG): thin outline, needle, value arc.
export type KnobOpts = {
  label: string; sign?: string; min: number; max: number; value: number; def?: number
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
      <line class="n" stroke="#050505" stroke-width="1.8"/>${o.sign ? `<path d="${o.sign}" stroke="#050505" stroke-width="1.6"/>` : ''}</svg>
      ${o.sign ? '' : `<div class="lab">${o.label}</div>`}`
    this.el.title = o.label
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
    const [x0, y0] = pt(ang, 8.5), [x, y] = pt(ang, 14) // a short mark at the rim: the middle is for the sign
    this.needle.setAttribute('x1', String(x0)); this.needle.setAttribute('y1', String(y0))
    this.needle.setAttribute('x2', String(x)); this.needle.setAttribute('y2', String(y))
    this.val.textContent = (o.fmt ?? ((n) => n.toFixed(2)))(this.value)
    if (emit) o.onChange(this.value)
  }
}

/** A menu in the page's own style, in place of a <select>, which keeps the value and sends "change". */
export class Dropdown {
  private button = document.createElement('button')
  private menu = document.createElement('ul')
  private at = 0 // highlighted option
  constructor(private select: HTMLSelectElement) {
    const box = document.createElement('div')
    box.className = 'drop'
    this.button.type = 'button'
    this.button.setAttribute('role', 'combobox')
    this.button.setAttribute('aria-haspopup', 'listbox')
    this.button.setAttribute('aria-label', select.getAttribute('aria-label') ?? '')
    this.menu.id = `${select.id}-menu`
    this.menu.setAttribute('role', 'listbox')
    this.button.setAttribute('aria-controls', this.menu.id)
    select.hidden = true
    select.after(box)
    box.append(this.button, this.menu)
    this.close()
    this.sync()
    select.addEventListener('change', () => this.sync())
    this.button.addEventListener('click', (e) => { e.preventDefault(); this.menu.hidden ? this.open() : this.close() })
    this.button.addEventListener('blur', () => this.close())
    this.button.addEventListener('keydown', (e) => this.key(e))
    this.menu.addEventListener('pointerdown', (e) => e.preventDefault()) // keeps the focus on the button
    this.menu.addEventListener('click', (e) => {
      e.preventDefault()
      const i = [...this.menu.children].indexOf((e.target as HTMLElement).closest('li')!)
      if (i >= 0) this.pick(i)
    })
    this.menu.addEventListener('pointermove', (e) => {
      const i = [...this.menu.children].indexOf((e.target as HTMLElement).closest('li')!)
      if (i >= 0 && i !== this.at) this.mark(i)
    })
  }
  sync() { this.button.textContent = this.select.selectedOptions[0]?.textContent ?? '' }
  private open() {
    this.menu.replaceChildren(...[...this.select.options].map((option, i) => {
      const li = document.createElement('li')
      li.id = `${this.menu.id}-${i}`
      li.setAttribute('role', 'option')
      li.setAttribute('aria-selected', String(option.selected))
      li.textContent = option.textContent
      return li
    }))
    this.menu.hidden = false
    this.button.setAttribute('aria-expanded', 'true')
    this.button.focus()
    this.mark(this.select.selectedIndex)
  }
  private close() {
    this.menu.hidden = true
    this.button.setAttribute('aria-expanded', 'false')
    this.button.removeAttribute('aria-activedescendant')
  }
  private mark(i: number) {
    this.at = Math.max(0, Math.min(this.menu.children.length - 1, i))
    ;[...this.menu.children].forEach((li, k) => li.classList.toggle('at', k === this.at))
    const li = this.menu.children[this.at]
    if (li) { this.button.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }) }
  }
  private pick(i: number) {
    this.close()
    if (i === this.select.selectedIndex) return
    this.select.selectedIndex = i
    this.select.dispatchEvent(new Event('change'))
  }
  private key(e: KeyboardEvent) {
    const shown = !this.menu.hidden
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (shown) this.mark(this.at + (e.key === 'ArrowDown' ? 1 : -1)); else this.open() }
    else if (shown && (e.key === 'Enter' || e.key === ' ')) this.pick(this.at)
    else if (shown && e.key === 'Escape') this.close()
    else return
    e.preventDefault(); e.stopPropagation() // Space also means play / pause
  }
}
