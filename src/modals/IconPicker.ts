/**
 * Picks an Excalidraw icon from the domain libraries, with a colour and a
 * label. Inserts it into the open drawing, or starts a new one.
 */

import { Modal, Setting, TFile, setIcon } from 'obsidian'
import type ShipyardPlugin from '../main'
import { domain } from '../domains'
import { PALETTE, iconSvg } from '../excalidraw/diagram'
import { ICONS, LIBRARIES, searchIcons, type IconDef, type LibraryId } from '../excalidraw/icons'

export interface IconChoice {
  icon: IconDef
  color: string
  label: string
  filled: boolean
}

export class IconPickerModal extends Modal {
  private library: LibraryId | 'all'
  private query = ''
  private color = 'black'
  private label = ''
  private filled = false

  constructor(
    plugin: ShipyardPlugin,
    private onPick: (c: IconChoice) => void,
    domainId?: string
  ) {
    super(plugin.app)
    this.library = (domain(domainId).libraries[0] as LibraryId) ?? 'all'
  }

  onOpen() {
    this.modalEl.addClass('sy-icon-picker')
    this.titleEl.setText('Insert an icon')
    const { contentEl } = this
    const top = contentEl.createDiv({ cls: 'sy-picker-top' })
    const search = top.createEl('input', {
      type: 'search',
      cls: 'sy-search',
      attr: { placeholder: 'Search icons: resistor, database, gear…' }
    })
    search.addEventListener('input', () => {
      this.query = search.value
      this.drawGrid()
    })
    window.setTimeout(() => search.focus(), 10)
    const tabs = contentEl.createDiv({ cls: 'sy-seg sy-lib-tabs' })
    const drawTabs = () => {
      tabs.empty()
      for (const l of [...LIBRARIES, { id: 'all' as const, label: 'All', icon: 'layout-grid' }]) {
        const b = tabs.createEl('button', { cls: this.library === l.id ? 'is-active' : '' })
        setIcon(b.createSpan({ cls: 'sy-btn-icon' }), l.icon)
        b.createSpan({ text: l.label })
        b.addEventListener('click', () => {
          this.library = l.id
          drawTabs()
          this.drawGrid()
        })
      }
    }
    drawTabs()
    const opts = contentEl.createDiv({ cls: 'sy-picker-opts' })
    const sw = opts.createDiv({ cls: 'sy-swatches' })
    const drawSw = () => {
      sw.empty()
      for (const [id, c] of Object.entries(PALETTE)) {
        const s = sw.createEl('button', {
          cls: `sy-swatch ${this.color === id ? 'is-active' : ''}`,
          attr: { 'aria-label': c.label }
        })
        s.style.background = c.stroke
        s.addEventListener('click', () => {
          this.color = id
          drawSw()
          this.drawGrid()
        })
      }
    }
    drawSw()
    new Setting(opts)
      .setName('Label')
      .addText((t) => t.setPlaceholder('e.g. 10 kΩ, Auth API').onChange((v) => (this.label = v)))
    new Setting(opts)
      .setName('Fill')
      .addToggle((t) => t.setValue(this.filled).onChange((v) => (this.filled = v)))
    contentEl.createDiv({ cls: 'sy-icon-grid' })
    this.drawGrid()
  }

  private drawGrid() {
    const grid = this.contentEl.querySelector('.sy-icon-grid') as HTMLElement
    grid.empty()
    const libs = this.library === 'all' ? undefined : [this.library]
    const list = this.query.trim()
      ? searchIcons(this.query, libs)
      : ICONS.filter((i) => !libs || libs.includes(i.library))
    if (!list.length)
      return void grid.createDiv({
        cls: 'sy-muted',
        text: 'No icons match. Try another word or the All tab.'
      })
    const stroke = PALETTE[this.color]?.stroke ?? 'currentColor'
    for (const def of list) {
      const b = grid.createEl('button', { cls: 'sy-icon-cell', attr: { 'aria-label': def.name } })
      b.appendChild(svgEl(iconSvg(def, 56, this.color === 'black' ? 'currentColor' : stroke)))
      b.createSpan({ cls: 'sy-icon-name', text: def.name })
      b.addEventListener('click', () => {
        this.close()
        this.onPick({
          icon: def,
          color: this.color,
          label: this.label.trim() || def.name,
          filled: this.filled
        })
      })
    }
  }

  onClose() {
    this.contentEl.empty()
  }
}

/** True when the active leaf is an Excalidraw drawing. */
export function activeDrawing(plugin: ShipyardPlugin): TFile | null {
  const v = plugin.app.workspace.getMostRecentLeaf()?.view as any
  return v?.getViewType?.() === 'excalidraw' && v.file instanceof TFile ? v.file : null
}

/** Our own icon SVG (built from numbers, no user text) as a DOM node. */
export function svgEl(svg: string): Element {
  return document.importNode(
    new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement,
    true
  )
}
