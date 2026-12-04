/** Renders ```shipyard-permissions blocks in notes: rings, a who-can-do-what table, and actions. */

import {
  MarkdownRenderChild,
  MarkdownRenderer,
  Notice,
  TFile,
  normalizePath,
  setIcon,
  type MarkdownPostProcessorContext
} from 'obsidian'
import type ShipyardPlugin from '../main'
import { svgEl } from '../modals/IconPicker'
import {
  checkSpec,
  cumulative,
  parsePermissions,
  permissionsTable,
  ringsSvg,
  type PermissionSpec
} from './levels'
import { ringsDrawing } from './excalidraw'
import { openDrawing } from '../excalidraw/ops'

export class PermissionsBlock extends MarkdownRenderChild {
  private mode: 'rings' | 'table' = 'rings'
  private selected = -1

  constructor(
    el: HTMLElement,
    private plugin: ShipyardPlugin,
    private spec: PermissionSpec,
    private sourcePath: string
  ) {
    super(el)
  }

  onload() {
    this.render()
  }

  private render() {
    const root = this.containerEl
    root.empty()
    root.addClass('sy-perms')
    const bar = root.createDiv({ cls: 'sy-perms-bar' })
    const seg = bar.createDiv({ cls: 'sy-seg' })
    for (const m of ['rings', 'table'] as const) {
      const b = seg.createEl('button', {
        text: m === 'rings' ? 'Rings' : 'Table',
        cls: this.mode === m ? 'is-active' : ''
      })
      b.addEventListener('click', () => {
        this.mode = m
        this.render()
      })
    }
    bar.createDiv({ cls: 'sy-spacer' })
    const act = (icon: string, label: string, fn: () => void) => {
      const b = bar.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': label } })
      setIcon(b, icon)
      b.addEventListener('click', fn)
    }
    act(
      'pen-tool',
      'Draw in Excalidraw',
      () => void drawPermissions(this.plugin, this.spec, this.sourcePath)
    )
    act('download', 'Save as SVG', () => void this.saveSvg())
    act('bot', 'Ask an agent to check these levels against the code', () => {
      const f = this.plugin.app.vault.getAbstractFileByPath(this.sourcePath)
      if (f instanceof TFile)
        this.plugin.askAbout(
          'Ask an agent about these permission levels',
          f.path,
          this.spec.title ?? 'Permission levels',
          null,
          'Check these permission levels against the code: are they enforced, and is anything missing?\n'
        )
    })

    if (!this.spec.levels.length) {
      root.createDiv({
        cls: 'sy-muted',
        text: 'Write one level per line, innermost first: “viewer: read projects”.'
      })
      return
    }
    for (const w of checkSpec(this.spec)) root.createDiv({ cls: 'sy-perms-warn', text: w })

    if (this.mode === 'table') {
      const out = root.createDiv({ cls: 'sy-perms-table' })
      void MarkdownRenderer.render(
        this.plugin.app,
        permissionsTable(this.spec),
        out,
        this.sourcePath,
        this
      )
      return
    }
    const wrap = root.createDiv({ cls: 'sy-perms-rings' })
    const svg = svgEl(ringsSvg(this.spec, { adaptive: true })) as SVGSVGElement
    svg.removeAttribute('width')
    svg.removeAttribute('height')
    wrap.appendChild(svg)
    // Click a ring to see everything that level can do.
    const circles = Array.from(svg.querySelectorAll('circle'))
    const n = this.spec.levels.length
    circles.forEach((c, k) => {
      const index = n - 1 - k // circles are drawn outermost first
      c.classList.add('sy-ring')
      if (index === this.selected) c.classList.add('is-selected')
      c.addEventListener('click', () => {
        this.selected = this.selected === index ? -1 : index
        this.render()
      })
    })
    if (this.selected >= 0) {
      const info = cumulative(this.spec)[this.selected]
      const box = root.createDiv({ cls: 'sy-perms-detail' })
      box.createDiv({ cls: 'sy-section-title', text: `${info.level.name} can` })
      const ul = box.createEl('ul')
      for (const p of info.own) ul.createEl('li', { text: p })
      for (const p of info.inherited)
        ul.createEl('li', { cls: 'sy-muted', text: `${p} (from ${this.ownerOf(p)})` })
    } else
      root.createDiv({
        cls: 'sy-muted sy-perms-hint',
        text: 'Click a ring to see everything that level can do.'
      })
  }

  private ownerOf(p: string): string {
    return (
      this.spec.levels.find((l) => l.permissions.some((x) => x.toLowerCase() === p.toLowerCase()))
        ?.name ?? ''
    )
  }

  private async saveSvg() {
    const folder = this.sourcePath.includes('/')
      ? this.sourcePath.slice(0, this.sourcePath.lastIndexOf('/'))
      : ''
    const name =
      (this.spec.title ?? 'Permission levels').replace(/[\\/:*?"<>|#^[\]]/g, '').trim() ||
      'Permission levels'
    const path = await this.plugin.threads.uniquePath(folder || '/', name, 'svg')
    // Saved files are seen outside the theme, so give text a fixed colour.
    await this.plugin.app.vault.create(
      path,
      ringsSvg(this.spec).replace(/currentColor/g, '#1e1e1e')
    )
    new Notice(`Saved ${path}`)
  }
}

export function registerPermissionsBlock(plugin: ShipyardPlugin, lang: string) {
  plugin.registerMarkdownCodeBlockProcessor(
    lang,
    (src: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
      ctx.addChild(new PermissionsBlock(el, plugin, parsePermissions(src), ctx.sourcePath))
    }
  )
}

/** Makes an Excalidraw drawing of the levels next to the note (in the project's Diagrams folder). */
export async function drawPermissions(
  plugin: ShipyardPlugin,
  spec: PermissionSpec,
  near: string
): Promise<TFile | null> {
  if (!spec.levels.length) return null
  const project = plugin.index.projectOf(near)
  const folder = project?.folder
    ? `${project.folder}/Diagrams`
    : near.includes('/')
      ? near.slice(0, near.lastIndexOf('/'))
      : 'Diagrams'
  const name =
    (spec.title ?? 'Permission levels').replace(/[\\/:*?"<>|#^[\]]/g, '').trim() ||
    'Permission levels'
  await plugin.threads.ensureFolder(folder)
  let path = normalizePath(`${folder}/${name}.excalidraw.md`)
  for (let i = 2; plugin.app.vault.getAbstractFileByPath(path); i++)
    path = normalizePath(`${folder}/${name} ${i}.excalidraw.md`)
  const file = await plugin.app.vault.create(path, ringsDrawing(spec))
  await openDrawing(plugin.app, file)
  return file
}
