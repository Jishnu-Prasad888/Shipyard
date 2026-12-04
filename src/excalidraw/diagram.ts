/**
 * Building and editing Excalidraw drawings in the Obsidian Excalidraw
 * plugin's file format (`Name.excalidraw.md`):
 *
 *   ---
 *   excalidraw-plugin: parsed
 *   ---
 *   # Excalidraw Data
 *   ## Text Elements
 *   Label ^elementId
 *   %%
 *   ## Drawing
 *   ```json            (or ```compressed-json, LZ-string base64)
 *   { "type": "excalidraw", "elements": [...] }
 *   ```
 *   %%
 *
 * Elements are created with arrows bound to the shapes they connect, labels
 * bound inside their containers and icons grouped, so they behave in
 * Excalidraw as if drawn by hand.
 */

import LZString from 'lz-string'
import { iconById, type IconDef, type Prim } from './icons'

export type El = Record<string, any> & {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
}

/** Excalidraw's palette: stroke colours and their light fills. */
export const PALETTE: Record<string, { stroke: string; fill: string; label: string }> = {
  black: { stroke: '#1e1e1e', fill: '#e9ecef', label: 'Black' },
  red: { stroke: '#e03131', fill: '#ffc9c9', label: 'Red' },
  orange: { stroke: '#f08c00', fill: '#ffec99', label: 'Orange' },
  yellow: { stroke: '#e8a100', fill: '#fff3bf', label: 'Yellow' },
  green: { stroke: '#2f9e44', fill: '#b2f2bb', label: 'Green' },
  cyan: { stroke: '#0c8599', fill: '#99e9f2', label: 'Cyan' },
  blue: { stroke: '#1971c2', fill: '#a5d8ff', label: 'Blue' },
  purple: { stroke: '#9c36b5', fill: '#eebefa', label: 'Purple' }
}

/** Obsidian colour presets (1–6) to Excalidraw colours. */
export const PRESET_TO_PALETTE: Record<string, string> = {
  '1': 'red',
  '2': 'orange',
  '3': 'yellow',
  '4': 'green',
  '5': 'cyan',
  '6': 'purple'
}

export function colorOf(c?: string): { stroke: string; fill: string } {
  if (!c) return PALETTE.black
  const name = PRESET_TO_PALETTE[c] ?? c.toLowerCase()
  if (PALETTE[name]) return PALETTE[name]
  if (/^#[0-9a-f]{3,8}$/i.test(c)) return { stroke: c, fill: c + '33' }
  return PALETTE.black
}

let seq = 0
export function elId(): string {
  const bytes = new Uint8Array(10)
  crypto.getRandomValues(bytes)
  return (
    Array.from(
      bytes,
      (b) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[b % 62]
    )
      .join('')
      .slice(0, 16) +
    (seq++ % 10)
  )
}
const seed = () => Math.floor(Math.random() * 2 ** 31)

export interface Style {
  stroke?: string
  fill?: string
  fillStyle?: 'solid' | 'hachure' | 'cross-hatch'
  strokeWidth?: number
  roughness?: number
  dashed?: boolean
  opacity?: number
  fontFamily?: number
}

export function base(type: string, x: number, y: number, w: number, h: number, s: Style = {}): El {
  return {
    id: elId(),
    type,
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(1, Math.round(w)),
    height: Math.max(1, Math.round(h)),
    angle: 0,
    strokeColor: s.stroke ?? '#1e1e1e',
    backgroundColor: s.fill ?? 'transparent',
    fillStyle: s.fillStyle ?? 'solid',
    strokeWidth: s.strokeWidth ?? 2,
    strokeStyle: s.dashed ? 'dashed' : 'solid',
    roughness: s.roughness ?? 1,
    opacity: s.opacity ?? 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: seed(),
    version: 1,
    versionNonce: seed(),
    isDeleted: false,
    boundElements: [],
    updated: Date.now(),
    link: null,
    locked: false
  }
}

export function textEl(
  x: number,
  y: number,
  text: string,
  opts: Style & {
    size?: number
    align?: 'left' | 'center' | 'right'
    containerId?: string
    width?: number
  } = {}
): El {
  const size = opts.size ?? 20
  const lines = text.split('\n')
  const w = opts.width ?? Math.max(...lines.map((l) => l.length)) * size * 0.55 + 4
  const h = lines.length * size * 1.25
  const el = base('text', x, y, w, h, { ...opts, fill: 'transparent' })
  Object.assign(el, {
    text,
    rawText: text,
    originalText: text,
    fontSize: size,
    fontFamily: opts.fontFamily ?? 5,
    textAlign: opts.align ?? (opts.containerId ? 'center' : 'left'),
    verticalAlign: opts.containerId ? 'middle' : 'top',
    containerId: opts.containerId ?? null,
    lineHeight: 1.25,
    autoResize: true,
    baseline: Math.round(size * 0.9)
  })
  return el
}

export type ShapeKind = 'rectangle' | 'ellipse' | 'diamond'

export interface Node {
  /** Handle to connect edges to; also accepts existing element ids. */
  ref?: string
  label?: string
  /** An icon id from the libraries (see `diagram_icons`). */
  icon?: string
  shape?: ShapeKind | 'rounded'
  color?: string
  /** Fill the shape with the light version of its colour. */
  filled?: boolean
  x?: number
  y?: number
  width?: number
  height?: number
  /** Put this node inside a labelled frame-like group box. */
  group?: string
}

export interface Edge {
  from: string
  to: string
  label?: string
  color?: string
  dashed?: boolean
  /** "arrow" (default), "none" or "both". */
  heads?: 'arrow' | 'none' | 'both'
}

/** Builds Excalidraw elements. Keeps track of what each ref became. */
export class DiagramBuilder {
  elements: El[] = []
  refs = new Map<string, El>()
  roughness = 1

  constructor(existing: El[] = []) {
    this.elements = [...existing]
    for (const e of existing) if (!e.isDeleted) this.refs.set(e.id, e)
    // Labels of existing shapes and icons can be used as refs too.
    for (const e of existing) {
      if (e.isDeleted) continue
      const label = labelOf(existing, e)
      if (label && !this.refs.has(label)) this.refs.set(label, e)
    }
  }

  private add(...els: El[]) {
    this.elements.push(...els)
    return els[0]
  }

  bounds(els = this.elements.filter((e) => !e.isDeleted)) {
    if (!els.length) return { x: 0, y: 0, width: 0, height: 0 }
    const x = Math.min(...els.map((e) => e.x))
    const y = Math.min(...els.map((e) => e.y))
    return {
      x,
      y,
      width: Math.max(...els.map((e) => e.x + e.width)) - x,
      height: Math.max(...els.map((e) => e.y + e.height)) - y
    }
  }

  /** A shape with its label centred inside. Returns the shape. */
  shape(
    kind: ShapeKind | 'rounded',
    x: number,
    y: number,
    w: number,
    h: number,
    label?: string,
    s: Style = {}
  ): El {
    const shape = base(kind === 'rounded' ? 'rectangle' : kind, x, y, w, h, {
      roughness: this.roughness,
      ...s
    })
    if (kind === 'rounded') shape.roundness = { type: 3 }
    this.add(shape)
    if (label) {
      const t = textEl(x, y + h / 2 - 12, label, {
        size: 18,
        containerId: shape.id,
        stroke: s.stroke,
        width: w - 10
      })
      t.x = Math.round(x + 5)
      t.y = Math.round(y + h / 2 - t.height / 2)
      shape.boundElements.push({ type: 'text', id: t.id })
      this.add(t)
    }
    return shape
  }

  /**
   * An icon from the libraries, scaled to fit `w` × `h`, grouped, with its
   * label underneath. Returns a transparent hit box that edges bind to.
   */
  icon(def: IconDef, x: number, y: number, size = 100, label?: string, s: Style = {}): El {
    const scale = size / Math.max(def.w, def.h)
    const w = def.w * scale
    const h = def.h * scale
    const group = elId()
    const stroke = s.stroke ?? '#1e1e1e'
    const fill = s.fill ?? 'transparent'
    const sw = Math.max(1, Math.min(2.5, (s.strokeWidth ?? 2) * Math.sqrt(scale)))
    const st: Style = {
      stroke,
      strokeWidth: sw,
      roughness: s.roughness ?? Math.min(this.roughness, 1),
      fillStyle: 'solid'
    }
    const P = (px: number, py: number): [number, number] => [x + px * scale, y + py * scale]
    const els: El[] = []
    for (const p of def.prims) els.push(...primToEls(p, P, scale, st, fill))
    // Hit box: invisible rectangle under the icon, so arrows have something to bind to.
    // The hit box covers the caption too, so arrows from below stop under the label.
    const box = base('rectangle', x, y, w, h + (label ? 30 : 0), {
      stroke: 'transparent',
      fill: 'transparent',
      roughness: 0,
      strokeWidth: 1
    })
    box.customData = { shipyardIcon: def.id }
    for (const e of [box, ...els]) e.groupIds = [group]
    this.add(box, ...els)
    if (label) {
      const t = textEl(x, y + h + 6, label, { size: 16, align: 'center', stroke })
      t.x = Math.round(x + w / 2 - t.width / 2)
      t.groupIds = [group]
      t.customData = { shipyardLabel: true }
      this.add(t)
    }
    return box
  }

  /** An arrow from one element to another, bound at both ends. */
  arrow(
    a: El,
    b: El,
    opts: { label?: string; stroke?: string; dashed?: boolean; heads?: Edge['heads'] } = {}
  ): El {
    const ac = { x: a.x + a.width / 2, y: a.y + a.height / 2 }
    const bc = { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    const edge = (el: El, from: { x: number; y: number }, to: { x: number; y: number }) => {
      // Point where the line from the centre leaves the element's box, plus a gap.
      const dx = to.x - from.x
      const dy = to.y - from.y
      const hw = el.width / 2 + 6
      const hh = el.height / 2 + 6
      const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity)
      return { x: from.x + dx * t, y: from.y + dy * t }
    }
    const p1 = edge(a, ac, bc)
    const p2 = edge(b, bc, ac)
    const el = base('arrow', p1.x, p1.y, Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y), {
      stroke: opts.stroke,
      dashed: opts.dashed,
      roughness: this.roughness
    })
    Object.assign(el, {
      points: [
        [0, 0],
        [Math.round(p2.x - p1.x), Math.round(p2.y - p1.y)]
      ],
      lastCommittedPoint: null,
      startBinding: { elementId: a.id, focus: 0, gap: 6 },
      endBinding: { elementId: b.id, focus: 0, gap: 6 },
      startArrowhead: opts.heads === 'both' ? 'arrow' : null,
      endArrowhead: opts.heads === 'none' ? null : 'arrow',
      roundness: { type: 2 },
      elbowed: false
    })
    a.boundElements = [...(a.boundElements ?? []), { type: 'arrow', id: el.id }]
    b.boundElements = [...(b.boundElements ?? []), { type: 'arrow', id: el.id }]
    this.add(el)
    if (opts.label) {
      const t = textEl(0, 0, opts.label, { size: 16, containerId: el.id, stroke: opts.stroke })
      t.x = Math.round((p1.x + p2.x) / 2 - t.width / 2)
      t.y = Math.round((p1.y + p2.y) / 2 - t.height / 2)
      el.boundElements = [{ type: 'text', id: t.id }]
      this.add(t)
    }
    return el
  }

  /** A titled frame around some elements. */
  frame(name: string, els: El[], pad = 40): El {
    const b = this.bounds(els)
    const f = base('frame', b.x - pad, b.y - pad - 10, b.width + pad * 2, b.height + pad * 2 + 10, {
      roughness: 0,
      strokeWidth: 2
    })
    f.name = name
    for (const e of els) e.frameId = f.id
    // Frames must come before their children.
    this.elements.splice(Math.max(0, this.elements.indexOf(els[0])), 0, f)
    return f
  }

  /**
   * Adds nodes and edges. Nodes without positions are laid out in layers
   * along the edges (left to right, or top to bottom), so connected nodes
   * sit next to each other; "grid" packs them in a square. New nodes that
   * connect to something already drawn go next to it; the rest go to the
   * right of the drawing.
   */
  addGraph(
    nodes: Node[],
    edges: Edge[],
    layout: 'grid' | 'right' | 'down' = 'right'
  ): Record<string, string> {
    const placedStart = this.bounds()
    const originX = this.elements.length ? placedStart.x + placedStart.width + 160 : 0
    const originY = this.elements.length ? placedStart.y : 0
    const gapX = 120
    const gapY = 110
    const made: Record<string, string> = {}
    const groups = new Map<string, El[]>()
    const refOf = (n: Node, i: number) => n.ref ?? `n${i}`

    // Sizes first, so the layout knows how much room each node needs.
    const sized = nodes.map((n, i) => {
      const def = n.icon ? iconById(n.icon) : undefined
      const size = n.width ?? (def ? 100 : 180)
      const w = def ? (def.w * size) / Math.max(def.w, def.h) : (n.width ?? 180)
      const h = def
        ? (def.h * size) / Math.max(def.w, def.h) + (n.label ? 30 : 0)
        : (n.height ?? 80)
      return { n, i, def, size, w, h, ref: refOf(n, i) }
    })
    const newRefs = new Set(sized.map((x) => x.ref))
    const pos = new Map<string, { x: number; y: number }>()

    // New nodes attached to existing elements: stack them under (or beside) that element.
    const used = new Map<string, number>()
    for (const x of sized) {
      if (x.n.x !== undefined && x.n.y !== undefined) continue
      const e = edges.find(
        (e) =>
          (e.from === x.ref && !newRefs.has(e.to) && this.refs.has(e.to)) ||
          (e.to === x.ref && !newRefs.has(e.from) && this.refs.has(e.from))
      )
      if (!e) continue
      const anchor = this.refs.get(e.from === x.ref ? e.to : e.from)!
      const k = used.get(anchor.id) ?? 0
      used.set(anchor.id, k + 1)
      pos.set(
        x.ref,
        layout === 'down'
          ? { x: anchor.x + anchor.width + gapX + k * (x.w + gapX / 2), y: anchor.y }
          : { x: anchor.x + k * (x.w + gapX / 2), y: anchor.y + anchor.height + gapY }
      )
    }

    const free = sized.filter(
      (x) => (x.n.x === undefined || x.n.y === undefined) && !pos.has(x.ref)
    )
    if (layout === 'grid') {
      const cols = Math.max(1, Math.ceil(Math.sqrt(free.length)))
      let cx = originX
      let cy = originY
      let rowH = 0
      free.forEach((x, k) => {
        pos.set(x.ref, { x: cx, y: cy })
        rowH = Math.max(rowH, x.h)
        if ((k + 1) % cols === 0) {
          cx = originX
          cy += rowH + gapY
          rowH = 0
        } else cx += x.w + gapX
      })
    } else {
      // Layer = longest path from a source, following edges between free nodes.
      const ids = new Set(free.map((x) => x.ref))
      const inner = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to)
      const layer = new Map<string, number>(free.map((x) => [x.ref, 0]))
      for (let pass = 0; pass < free.length; pass++) {
        let changed = false
        for (const e of inner) {
          const want = layer.get(e.from)! + 1
          if (want > layer.get(e.to)! && want < free.length) {
            layer.set(e.to, want)
            changed = true
          }
        }
        if (!changed) break
      }
      const layers: (typeof free)[] = []
      for (const x of free) (layers[layer.get(x.ref)!] ??= []).push(x)
      let along = layout === 'down' ? originY : originX
      for (const col of layers.filter(Boolean)) {
        const thick = Math.max(...col.map((x) => (layout === 'down' ? x.h : x.w)))
        let across = layout === 'down' ? originX : originY
        for (const x of col) {
          pos.set(x.ref, layout === 'down' ? { x: across, y: along } : { x: along, y: across })
          across += layout === 'down' ? x.w + gapX : x.h + gapY
        }
        along += thick + (layout === 'down' ? gapY : gapX)
      }
    }

    for (const x of sized) {
      const c = colorOf(x.n.color)
      const style: Style = { stroke: c.stroke, fill: x.n.filled ? c.fill : undefined }
      const p = pos.get(x.ref) ?? { x: x.n.x ?? originX, y: x.n.y ?? originY }
      const at = { x: x.n.x ?? p.x, y: x.n.y ?? p.y }
      const el = x.def
        ? this.icon(x.def, at.x, at.y, x.size, x.n.label, style)
        : this.shape(x.n.shape ?? 'rounded', at.x, at.y, x.w, x.h, x.n.label, style)
      made[x.ref] = el.id
      this.refs.set(x.ref, el)
      if (x.n.label) this.refs.set(x.n.label, el)
      if (x.n.group) {
        const list = groups.get(x.n.group) ?? []
        list.push(
          ...this.elements.filter(
            (e) =>
              e.id === el.id ||
              (el.groupIds.length && e.groupIds?.includes(el.groupIds[0])) ||
              e.containerId === el.id
          )
        )
        groups.set(x.n.group, list)
      }
    }
    for (const e of edges) {
      const a = this.refs.get(e.from)
      const b = this.refs.get(e.to)
      if (!a || !b) continue
      this.arrow(a, b, {
        label: e.label,
        stroke: e.color ? colorOf(e.color).stroke : undefined,
        dashed: e.dashed,
        heads: e.heads
      })
    }
    for (const [name, els] of groups) this.frame(name, els)
    return made
  }
}

function primToEls(
  p: Prim,
  P: (x: number, y: number) => [number, number],
  scale: number,
  st: Style,
  fill: string
): El[] {
  const f = (want?: boolean) =>
    want ? (fill === 'transparent' ? st.stroke! : fill) : 'transparent'
  switch (p.t) {
    case 'rect': {
      const [x, y] = P(p.x, p.y)
      const e = base('rectangle', x, y, p.w * scale, p.h * scale, {
        ...st,
        fill: f(p.fill),
        dashed: p.dashed
      })
      if (p.round) e.roundness = { type: 3 }
      return [e]
    }
    case 'ellipse': {
      const [x, y] = P(p.x, p.y)
      return [
        base('ellipse', x, y, p.w * scale, p.h * scale, {
          ...st,
          fill: f(p.fill),
          dashed: p.dashed
        })
      ]
    }
    case 'diamond': {
      const [x, y] = P(p.x, p.y)
      return [base('diamond', x, y, p.w * scale, p.h * scale, { ...st, fill: f(p.fill) })]
    }
    case 'line':
    case 'arrow': {
      const pts = p.pts.map(([a, b]) => P(a, b))
      if (p.t === 'line' && p.closed) pts.push(pts[0])
      const [x0, y0] = pts[0]
      const xs = pts.map((q) => q[0])
      const ys = pts.map((q) => q[1])
      const e = base(
        p.t,
        x0,
        y0,
        Math.max(...xs) - Math.min(...xs),
        Math.max(...ys) - Math.min(...ys),
        {
          ...st,
          fill: p.t === 'line' ? f(p.fill) : 'transparent',
          dashed: p.t === 'line' ? p.dashed : false
        }
      )
      Object.assign(e, {
        points: pts.map(([a, b]) => [
          Math.round((a - x0) * 10) / 10,
          Math.round((b - y0) * 10) / 10
        ]),
        lastCommittedPoint: null,
        startBinding: null,
        endBinding: null,
        startArrowhead: null,
        endArrowhead: p.t === 'arrow' ? 'arrow' : null
      })
      if (p.t === 'line' && p.closed) e.polygon = true
      return [e]
    }
    case 'text': {
      const [x, y] = P(p.x, p.y)
      return [textEl(x, y, p.s, { size: Math.max(8, (p.size ?? 16) * scale), stroke: st.stroke })]
    }
  }
}

/** The text of a shape's bound label, or of an icon's grouped caption. */
export function labelOf(els: El[], el: El): string | undefined {
  if (el.type === 'text' || el.type === 'arrow') return undefined
  const bound = els.find((t) => t.type === 'text' && !t.isDeleted && t.containerId === el.id)
  if (bound) return String(bound.text).trim()
  if (el.customData?.shipyardIcon && el.groupIds?.length) {
    const g = el.groupIds[0]
    const texts = els.filter((t) => t.type === 'text' && !t.isDeleted && t.groupIds?.[0] === g)
    const cap = texts.find((t) => t.customData?.shipyardLabel) ?? texts[texts.length - 1]
    if (cap) return String(cap.text).trim()
  }
  return undefined
}

// ── File format ──

export interface DrawingDoc {
  /** Everything before the drawing (front matter, notes, text elements). */
  head: string
  scene: {
    type: string
    version: number
    source: string
    elements: El[]
    appState: Record<string, unknown>
    files: Record<string, unknown>
  }
  compressed: boolean
}

const SOURCE = 'https://github.com/zsviczian/obsidian-excalidraw-plugin'

export function emptyScene(): DrawingDoc['scene'] {
  return {
    type: 'excalidraw',
    version: 2,
    source: SOURCE,
    elements: [],
    appState: { gridSize: 20, viewBackgroundColor: '#ffffff', currentItemFontFamily: 5 },
    files: {}
  }
}

const DRAWING_RE = /## Drawing\s*\n```(compressed-json|json)\n([\s\S]*?)\n```/

export function parseDrawing(md: string): DrawingDoc {
  const m = DRAWING_RE.exec(md)
  if (!m) return { head: md, scene: emptyScene(), compressed: false }
  const compressed = m[1] === 'compressed-json'
  let json = m[2]
  if (compressed) json = LZString.decompressFromBase64(json.replace(/\s+/g, '')) ?? ''
  let scene = emptyScene()
  try {
    scene = { ...emptyScene(), ...JSON.parse(json) }
  } catch {
    /* keep empty */
  }
  return { head: md.slice(0, m.index), scene, compressed }
}

/** Writes the drawing back, regenerating the "Text Elements" section. */
export function serializeDrawing(doc: DrawingDoc, tags: string[] = ['excalidraw']): string {
  let head = doc.head
  if (!/^---\n[\s\S]*?excalidraw-plugin:/.test(head)) {
    head = `---\n\nexcalidraw-plugin: parsed\ntags: [${tags.join(', ')}]\n\n---\n==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠== You can decompress Drawing data with the command palette: 'Decompress current Excalidraw file'. For more info check in plugin settings under 'Saving'\n\n`
  }
  // Rebuild the text section so Obsidian search and links see the labels.
  head = head
    .replace(/# Excalidraw Data[\s\S]*$/, '')
    .replace(/%%\s*$/, '')
    .trimEnd()
  const texts = doc.scene.elements
    .filter((e) => e.type === 'text' && !e.isDeleted && String(e.text ?? '').trim())
    .map((e) => `${String(e.text).replace(/\n/g, ' ')} ^${e.id}`)
  const json = JSON.stringify(doc.scene, null, '\t')
  const body = doc.compressed ? chunk(LZString.compressToBase64(JSON.stringify(doc.scene))) : json
  return `${head}\n\n# Excalidraw Data\n\n## Text Elements\n${texts.join('\n\n')}\n\n%%\n## Drawing\n\`\`\`${doc.compressed ? 'compressed-json' : 'json'}\n${body}\n\`\`\`\n%%`
}

function chunk(s: string, n = 256): string {
  const out: string[] = []
  for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n))
  return out.join('\n\n')
}

/** A one-line-per-element description for agents. */
export function describeDrawing(doc: DrawingDoc): string {
  const els = doc.scene.elements.filter((e) => !e.isDeleted)
  const label = (id: string) => {
    const el = els.find((e) => e.id === id)
    if (!el) return id
    const t = labelOf(els, el)
    const icon = el.customData?.shipyardIcon
    return `${t ? `"${t}"` : ''}${icon ? ` (${icon})` : ''} [${id}]`.trim()
  }
  const lines: string[] = []
  for (const e of els) {
    if (e.type === 'arrow') {
      const t = els.find((x) => x.type === 'text' && x.containerId === e.id)
      lines.push(
        `- arrow ${e.startBinding ? label(e.startBinding.elementId) : '?'} → ${e.endBinding ? label(e.endBinding.elementId) : '?'}${t ? ` "${t.text}"` : ''}`
      )
    } else if (
      ['rectangle', 'ellipse', 'diamond'].includes(e.type) &&
      (e.boundElements?.some((b: any) => b.type === 'text') || e.customData?.shipyardIcon)
    )
      lines.push(
        `- ${e.customData?.shipyardIcon ? 'icon' : e.type} ${label(e.id)} @(${e.x},${e.y})`
      )
    else if (
      e.type === 'text' &&
      !e.containerId &&
      !(
        e.groupIds?.length &&
        els.some((x) => x.customData?.shipyardIcon && x.groupIds?.[0] === e.groupIds[0])
      )
    )
      lines.push(`- text "${e.text}" [${e.id}]`)
    else if (e.type === 'frame') lines.push(`- frame "${e.name}" [${e.id}]`)
  }
  return `${els.length} elements\n${lines.join('\n') || '(empty drawing)'}`
}

/** An SVG preview of an icon, for pickers. */
export function iconSvg(def: IconDef, size = 48, stroke = 'currentColor'): string {
  const pad = 6
  const s = (size - pad * 2) / Math.max(def.w, def.h)
  const ox = pad + (size - pad * 2 - def.w * s) / 2
  const oy = pad + (size - pad * 2 - def.h * s) / 2
  const X = (x: number) => (ox + x * s).toFixed(1)
  const Y = (y: number) => (oy + y * s).toFixed(1)
  const parts = def.prims.map((p) => {
    const fill = 'fill' in p && p.fill ? stroke : 'none'
    const dash = 'dashed' in p && p.dashed ? ' stroke-dasharray="3 2"' : ''
    switch (p.t) {
      case 'rect':
        return `<rect x="${X(p.x)}" y="${Y(p.y)}" width="${(p.w * s).toFixed(1)}" height="${(p.h * s).toFixed(1)}" rx="${p.round ? 4 : 0}" fill="${fill}"${dash}/>`
      case 'ellipse':
        return `<ellipse cx="${X(p.x + p.w / 2)}" cy="${Y(p.y + p.h / 2)}" rx="${((p.w * s) / 2).toFixed(1)}" ry="${((p.h * s) / 2).toFixed(1)}" fill="${fill}"${dash}/>`
      case 'diamond':
        return `<polygon points="${X(p.x + p.w / 2)},${Y(p.y)} ${X(p.x + p.w)},${Y(p.y + p.h / 2)} ${X(p.x + p.w / 2)},${Y(p.y + p.h)} ${X(p.x)},${Y(p.y + p.h / 2)}" fill="${fill}"/>`
      case 'line':
      case 'arrow': {
        const pts = p.pts.map(([a, b]) => `${X(a)},${Y(b)}`).join(' ')
        return p.t === 'line' && p.closed
          ? `<polygon points="${pts}" fill="${fill}"${dash}/>`
          : `<polyline points="${pts}" fill="none"${dash}${p.t === 'arrow' ? ' marker-end="url(#sy-ah)"' : ''}/>`
      }
      case 'text':
        return `<text x="${X(p.x)}" y="${Y(p.y + (p.size ?? 16))}" font-size="${((p.size ?? 16) * s).toFixed(1)}" fill="${stroke}" stroke="none" font-family="sans-serif">${p.s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`
    }
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><defs><marker id="sy-ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="${stroke}" stroke="none"/></marker></defs>${parts.join('')}</svg>`
}

/** A new drawing file with a title, optionally drawn from nodes and edges. */
export function newDrawing(
  title: string,
  nodes: Node[] = [],
  edges: Edge[] = [],
  layout: 'grid' | 'right' | 'down' = 'right'
): { md: string; refs: Record<string, string> } {
  const b = new DiagramBuilder()
  let refs: Record<string, string> = {}
  if (nodes.length) refs = b.addGraph(nodes, edges, layout)
  const box = b.bounds()
  b.elements.unshift(textEl(box.x, box.y - 80, title, { size: 32 }))
  const doc: DrawingDoc = {
    head: '',
    scene: { ...emptyScene(), elements: b.elements },
    compressed: false
  }
  return { md: serializeDrawing(doc), refs }
}
