/**
 * JSON Canvas (https://jsoncanvas.org) as Obsidian stores it, plus the
 * Agent Canvas conventions on top: card kinds chosen by a prefix
 * ("plan:", "todo:", "risk:"…) that set colours and badges, edge labels that
 * set edge colours, free-space placement and plan drawing for agents.
 */

export type Side = 'top' | 'right' | 'bottom' | 'left'

export interface CanvasNode {
  id: string
  type: 'text' | 'file' | 'link' | 'group' | string
  x: number
  y: number
  width: number
  height: number
  color?: string
  text?: string
  file?: string
  subpath?: string
  url?: string
  label?: string
  [extra: string]: unknown
}

export interface CanvasEdge {
  id: string
  fromNode: string
  toNode: string
  fromSide?: Side
  toSide?: Side
  fromEnd?: 'none' | 'arrow'
  toEnd?: 'none' | 'arrow'
  color?: string
  label?: string
  [extra: string]: unknown
}

export interface CanvasData {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  [extra: string]: unknown
}

const NODE_TYPES = new Set(['text', 'file', 'link', 'group'])
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

export function emptyCanvas(): CanvasData {
  return { nodes: [], edges: [] }
}

/** Reads a canvas file. Unknown fields are kept; broken entries are dropped. */
export function parseCanvas(text: string): CanvasData {
  type Raw = Record<string, unknown>
  let raw: Raw = {}
  try {
    const parsed: unknown = text.trim() ? JSON.parse(text) : {}
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Raw
  } catch {
    raw = {}
  }
  const list = (v: unknown): Raw[] =>
    Array.isArray(v) ? v.filter((x): x is Raw => !!x && typeof x === 'object') : []
  const nodes = list(raw.nodes)
    .filter((n) => typeof n.id === 'string' && NODE_TYPES.has(n.type as string))
    .map((n) => ({
      ...n,
      x: num(n.x, 0),
      y: num(n.y, 0),
      width: Math.max(20, num(n.width, 250)),
      height: Math.max(20, num(n.height, 60))
    })) as CanvasNode[]
  const ids = new Set(nodes.map((n) => n.id))
  const edges = list(raw.edges).filter(
    (e) => typeof e.id === 'string' && ids.has(e.fromNode as string) && ids.has(e.toNode as string)
  ) as unknown as CanvasEdge[]
  return { ...raw, nodes, edges }
}

/** Writes JSON the way Obsidian does (tab indented). */
export function serializeCanvas(data: CanvasData): string {
  return JSON.stringify(data, null, '\t')
}

export function canvasId(): string {
  let s = ''
  for (let i = 0; i < 16; i++) s += Math.floor(Math.random() * 16).toString(16)
  return s
}

// ── Kinds and semantic colours ──

export interface KindDef {
  kind: string
  label: string
  /** Obsidian preset colour: 1 red, 2 orange, 3 yellow, 4 green, 5 cyan, 6 purple. */
  color: string
  icon: string
  prefixes: string[]
  description: string
}

export const KINDS: KindDef[] = [
  {
    kind: 'plan',
    label: 'Plan',
    color: '5',
    icon: 'map',
    prefixes: ['plan'],
    description: 'A plan or step in a plan'
  },
  {
    kind: 'todo',
    label: 'To do',
    color: '',
    icon: 'circle',
    prefixes: ['todo', 'task'],
    description: 'Work not started'
  },
  {
    kind: 'doing',
    label: 'In progress',
    color: '3',
    icon: 'loader',
    prefixes: ['doing', 'wip'],
    description: 'Work in progress'
  },
  {
    kind: 'done',
    label: 'Done',
    color: '4',
    icon: 'check-circle-2',
    prefixes: ['done'],
    description: 'Finished work'
  },
  {
    kind: 'decision',
    label: 'Decision',
    color: '6',
    icon: 'gavel',
    prefixes: ['decision', 'decided'],
    description: 'A decision that was made'
  },
  {
    kind: 'question',
    label: 'Question',
    color: '3',
    icon: 'help-circle',
    prefixes: ['question', 'q'],
    description: 'An open question'
  },
  {
    kind: 'idea',
    label: 'Idea',
    color: '2',
    icon: 'lightbulb',
    prefixes: ['idea'],
    description: 'An idea or proposal'
  },
  {
    kind: 'risk',
    label: 'Risk / bug',
    color: '1',
    icon: 'alert-triangle',
    prefixes: ['risk', 'bug', 'issue'],
    description: 'A risk, bug or blocker'
  },
  {
    kind: 'spec',
    label: 'Spec',
    color: '5',
    icon: 'file-text',
    prefixes: ['spec', 'requirement', 'req'],
    description: 'A requirement or specification'
  },
  {
    kind: 'test',
    label: 'Test',
    color: '4',
    icon: 'flask-conical',
    prefixes: ['test', 'verify'],
    description: 'A test, measurement or verification'
  },
  {
    kind: 'component',
    label: 'Component',
    color: '',
    icon: 'box',
    prefixes: ['component', 'part', 'module'],
    description: 'A part, module or service'
  },
  {
    kind: 'note',
    label: 'Note',
    color: '',
    icon: 'sticky-note',
    prefixes: ['note'],
    description: 'General note'
  }
]

export function kindDef(kind?: string): KindDef | undefined {
  if (!kind) return undefined
  return KINDS.find((k) => k.kind === kind.toLowerCase())
}

export function detectKind(text?: string): KindDef | undefined {
  if (!text) return undefined
  const m = /^\s*(?:#{1,6}\s*)?([a-z]+)\s*:/i.exec(text)
  if (!m) return undefined
  const word = m[1].toLowerCase()
  return KINDS.find((k) => k.prefixes.includes(word))
}

export interface EdgeKind {
  words: string[]
  color: string
  style: 'solid' | 'dashed' | 'dotted'
}

export const EDGE_KINDS: EdgeKind[] = [
  { words: ['blocks', 'blocked by', 'breaks', 'conflicts'], color: '1', style: 'solid' },
  { words: ['depends', 'depends on', 'needs', 'requires'], color: '2', style: 'dashed' },
  { words: ['question', 'asks', 'unclear'], color: '3', style: 'dotted' },
  { words: ['implements', 'done', 'fixes', 'resolves'], color: '4', style: 'solid' },
  { words: ['then', 'next', 'step', 'leads to'], color: '5', style: 'solid' },
  { words: ['decided', 'decision', 'chose', 'because'], color: '6', style: 'solid' },
  { words: ['comments on', 'comment', 'discusses', 'about'], color: '', style: 'dashed' },
  { words: ['powers', 'supplies', 'drives', 'signal', 'feeds'], color: '2', style: 'solid' },
  {
    words: ['calls', 'reads', 'writes', 'sends', 'publishes', 'subscribes'],
    color: '5',
    style: 'dashed'
  },
  { words: ['contains', 'part of', 'mounts', 'attaches'], color: '', style: 'solid' }
]

export function edgeKindForLabel(label?: string): EdgeKind | undefined {
  if (!label) return undefined
  const l = label.trim().toLowerCase()
  return EDGE_KINDS.find((k) => k.words.some((w) => l === w || l.startsWith(w + ' ')))
}

const COMM_RE = /^\s*comm(?:\s*[@(]\s*([\w.-]+)\s*\)?)?\s*:\s*/i

export function parseComm(text?: string): { agent?: string; body: string } | null {
  if (!text) return null
  const m = COMM_RE.exec(text)
  if (!m) return null
  return { agent: m[1]?.toLowerCase(), body: text.slice(m[0].length).trim() }
}

// ── Queries ──

export function getNode(d: CanvasData, id: string): CanvasNode | undefined {
  return d.nodes.find((n) => n.id === id)
}

export function edgesOf(d: CanvasData, id: string): CanvasEdge[] {
  return d.edges.filter((e) => e.fromNode === id || e.toNode === id)
}

export function neighbours(d: CanvasData, id: string): CanvasNode[] {
  const ids = new Set<string>()
  for (const e of edgesOf(d, id)) ids.add(e.fromNode === id ? e.toNode : e.fromNode)
  ids.delete(id)
  return d.nodes.filter((n) => ids.has(n.id))
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

function overlaps(a: Box, b: Box, pad: number) {
  return (
    a.x < b.x + b.width + pad &&
    a.x + a.width + pad > b.x &&
    a.y < b.y + b.height + pad &&
    a.y + a.height + pad > b.y
  )
}

export function bbox(nodes: Box[]): Box | undefined {
  if (!nodes.length) return undefined
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (const n of nodes) {
    x1 = Math.min(x1, n.x)
    y1 = Math.min(y1, n.y)
    x2 = Math.max(x2, n.x + n.width)
    y2 = Math.max(y2, n.y + n.height)
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

export type Place = 'right' | 'left' | 'below' | 'above'

/** A free spot of the given size next to `anchor` (or the whole canvas). */
export function findFreeSpot(
  d: CanvasData,
  w: number,
  h: number,
  anchor?: Box,
  side: Place = 'right',
  gap = 80
) {
  const obstacles = d.nodes.filter((n) => n.type !== 'group')
  const box = anchor ?? bbox(obstacles)
  if (!box) return { x: 0, y: 0 }
  let x: number
  let y: number
  let dx = 0
  let dy = 0
  switch (side) {
    case 'left':
      x = box.x - gap - w
      y = box.y
      dy = 40
      break
    case 'below':
      x = box.x
      y = box.y + box.height + gap
      dx = 40
      break
    case 'above':
      x = box.x
      y = box.y - gap - h
      dx = 40
      break
    default:
      x = box.x + box.width + gap
      y = box.y
      dy = 40
  }
  for (let i = 0; i < 400; i++) {
    const r = { x, y, width: w, height: h }
    const hit = obstacles.find((n) => overlaps(r, n, 20))
    if (!hit) return { x: Math.round(x), y: Math.round(y) }
    if (dy) y = hit.y + hit.height + dy
    else x = hit.x + hit.width + dx
  }
  return { x: Math.round(x), y: Math.round(y) }
}

export function autoSides(a: Box, b: Box): { fromSide: Side; toSide: Side } {
  const ax = a.x + a.width / 2
  const ay = a.y + a.height / 2
  const bx = b.x + b.width / 2
  const by = b.y + b.height / 2
  const dx = bx - ax
  const dy = by - ay
  if (Math.abs(dx) * 0.75 >= Math.abs(dy))
    return dx >= 0 ? { fromSide: 'right', toSide: 'left' } : { fromSide: 'left', toSide: 'right' }
  return dy >= 0 ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' }
}

export interface NodeSpec {
  ref?: string
  id?: string
  type?: string
  text?: string
  file?: string
  subpath?: string
  url?: string
  label?: string
  kind?: string
  color?: string
  near?: string
  side?: Place
  x?: number
  y?: number
  width?: number
  height?: number
}

export interface EdgeSpec {
  from: string
  to: string
  label?: string
  color?: string
  fromSide?: Side
  toSide?: Side
}

export function defaultSize(spec: NodeSpec): { w: number; h: number } {
  const type = spec.type ?? (spec.file ? 'file' : spec.url ? 'link' : 'text')
  if (type === 'file') {
    if (spec.subpath?.startsWith('#^')) return { w: 320, h: 120 }
    if (/\.(excalidraw\.md|excalidraw|png|jpe?g|svg|webp)$/i.test(spec.file ?? ''))
      return { w: 520, h: 380 }
    return { w: 420, h: 320 }
  }
  if (type === 'link') return { w: 400, h: 260 }
  if (type === 'group') return { w: 600, h: 400 }
  const t = spec.text ?? ''
  const lines = t.split('\n').reduce((acc, l) => acc + Math.max(1, Math.ceil(l.length / 38)), 0)
  return { w: 300, h: Math.min(520, Math.max(80, 30 + lines * 26)) }
}

/** Adds nodes (placed in free space unless positioned) and edges between them. */
export function addItems(d: CanvasData, nodes: NodeSpec[] = [], edges: EdgeSpec[] = []) {
  const ids: Record<string, string> = {}
  const created: CanvasNode[] = []
  const resolve = (r: string) => ids[r] ?? r
  let lastPlaced: CanvasNode | undefined
  for (const spec of nodes) {
    const type = spec.type ?? (spec.file ? 'file' : spec.url ? 'link' : 'text')
    const size = defaultSize({ ...spec, type })
    const w = spec.width ?? size.w
    const h = spec.height ?? size.h
    let x = spec.x
    let y = spec.y
    if (x === undefined || y === undefined) {
      const anchor = spec.near ? getNode(d, resolve(spec.near)) : lastPlaced
      const pos = findFreeSpot(d, w, h, anchor, spec.side ?? (spec.near ? 'right' : 'below'))
      x = x ?? pos.x
      y = y ?? pos.y
    }
    const kd = kindDef(spec.kind) ?? (type === 'text' ? detectKind(spec.text) : undefined)
    let text = spec.text
    if (type === 'text' && spec.kind && kd && !detectKind(text)) text = `${kd.kind}: ${text ?? ''}`
    const node: CanvasNode = {
      id: spec.id && !getNode(d, spec.id) ? spec.id : canvasId(),
      type,
      x,
      y,
      width: w,
      height: h
    }
    if (type === 'text') node.text = text ?? ''
    if (type === 'file') {
      node.file = spec.file
      if (spec.subpath) node.subpath = spec.subpath
    }
    if (type === 'link') node.url = spec.url
    if (type === 'group' && spec.label) node.label = spec.label
    const color = spec.color ?? (kd?.color || undefined)
    if (color) node.color = color
    d.nodes.push(node)
    created.push(node)
    if (spec.ref) ids[spec.ref] = node.id
    if (type !== 'group') lastPlaced = node
  }
  const edgeIds: string[] = []
  for (const e of edges) {
    const edge = addEdge(d, { ...e, from: resolve(e.from), to: resolve(e.to) })
    if (edge) edgeIds.push(edge.id)
  }
  return { ids, created, edgeIds }
}

export function addEdge(d: CanvasData, e: EdgeSpec): CanvasEdge | undefined {
  const a = getNode(d, e.from)
  const b = getNode(d, e.to)
  if (!a || !b) return undefined
  const sides = autoSides(a, b)
  const edge: CanvasEdge = {
    id: canvasId(),
    fromNode: a.id,
    fromSide: e.fromSide ?? sides.fromSide,
    toNode: b.id,
    toSide: e.toSide ?? sides.toSide
  }
  if (e.label) edge.label = e.label
  const color = e.color ?? (edgeKindForLabel(e.label)?.color || undefined)
  if (color) edge.color = color
  d.edges.push(edge)
  return edge
}

export function removeItems(d: CanvasData, ids: string[]): number {
  const set = new Set(ids)
  const before = d.nodes.length + d.edges.length
  d.nodes = d.nodes.filter((n) => !set.has(n.id))
  d.edges = d.edges.filter((e) => !set.has(e.id) && !set.has(e.fromNode) && !set.has(e.toNode))
  return before - d.nodes.length - d.edges.length
}

export interface PlanStep {
  text: string
  detail?: string
  status?: 'todo' | 'doing' | 'done'
}

/** Draws a plan: a cyan group with one card per step, chained by "then". */
export function addPlan(
  d: CanvasData,
  title: string,
  steps: PlanStep[],
  opts: { direction?: 'down' | 'right'; near?: string; linkFrom?: string[] } = {}
) {
  const dir = opts.direction ?? 'down'
  const cardW = 320
  const gap = 60
  const pad = 40
  const header = 40
  const heights = steps.map((s) => defaultSize({ text: `${s.text}\n${s.detail ?? ''}` }).h)
  const innerW = dir === 'down' ? cardW : steps.length * cardW + (steps.length - 1) * gap
  const innerH =
    dir === 'down'
      ? heights.reduce((a, b) => a + b, 0) + (steps.length - 1) * gap
      : Math.max(80, ...heights)
  const gw = innerW + pad * 2
  const gh = innerH + pad * 2 + header
  const anchor = opts.near ? getNode(d, opts.near) : undefined
  const pos = findFreeSpot(d, gw, gh, anchor, 'right')
  const group: CanvasNode = {
    id: canvasId(),
    type: 'group',
    label: `Plan: ${title}`,
    x: pos.x,
    y: pos.y,
    width: gw,
    height: gh,
    color: '5'
  }
  d.nodes.push(group)
  const stepIds: string[] = []
  let cx = pos.x + pad
  let cy = pos.y + pad + header
  steps.forEach((s, i) => {
    const status = s.status ?? 'todo'
    const kd = kindDef(status)
    const body = `${status}: **${i + 1}. ${s.text}**${s.detail ? `\n\n${s.detail}` : ''}`
    const node: CanvasNode = {
      id: canvasId(),
      type: 'text',
      text: body,
      x: cx,
      y: cy,
      width: cardW,
      height: heights[i]
    }
    if (kd?.color) node.color = kd.color
    d.nodes.push(node)
    stepIds.push(node.id)
    if (dir === 'down') cy += heights[i] + gap
    else cx += cardW + gap
  })
  for (let i = 1; i < stepIds.length; i++)
    addEdge(d, { from: stepIds[i - 1], to: stepIds[i], label: 'then' })
  for (const f of opts.linkFrom ?? []) addEdge(d, { from: f, to: group.id, label: 'plan' })
  return { groupId: group.id, stepIds }
}

function oneLine(s: string, max: number) {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

export function describeNode(n: CanvasNode, max = 160): string {
  const kd = n.type === 'text' ? detectKind(n.text) : undefined
  const color = n.color ? ` color=${n.color}` : ''
  const pos = ` @(${Math.round(n.x)},${Math.round(n.y)} ${Math.round(n.width)}×${Math.round(n.height)})`
  switch (n.type) {
    case 'text':
      return `[${n.id}] text${kd ? `/${kd.kind}` : ''}${color}${pos}: ${oneLine(n.text ?? '', max)}`
    case 'file':
      return `[${n.id}] file${color}${pos}: ${n.file}${n.subpath ?? ''}`
    case 'link':
      return `[${n.id}] link${color}${pos}: ${n.url}`
    case 'group':
      return `[${n.id}] group${color}${pos}: ${n.label ?? '(unlabelled)'}`
    default:
      return `[${n.id}] ${n.type}${color}${pos}`
  }
}

export function summarize(d: CanvasData, maxText = 160): string {
  const lines = [`${d.nodes.length} nodes, ${d.edges.length} edges`, '', 'Nodes:']
  for (const n of d.nodes) lines.push('- ' + describeNode(n, maxText))
  if (d.edges.length) {
    lines.push('', 'Edges:')
    for (const e of d.edges)
      lines.push(
        `- [${e.id}] ${e.fromNode} -> ${e.toNode}${e.label ? ` "${e.label}"` : ''}${e.color ? ` color=${e.color}` : ''}`
      )
  }
  return lines.join('\n')
}

/** Colours cards and edges by their prefix or label. Returns how many changed. */
export function applySemanticColors(d: CanvasData): number {
  let changed = 0
  for (const n of d.nodes) {
    if (n.color || n.type !== 'text') continue
    if (parseComm(n.text)) continue
    const kd = detectKind(n.text)
    if (kd?.color) {
      n.color = kd.color
      changed++
    }
  }
  for (const e of d.edges) {
    if (e.color) continue
    const ek = edgeKindForLabel(e.label)
    if (ek?.color) {
      e.color = ek.color
      changed++
    }
  }
  return changed
}

export function slugify(s: string, max = 48): string {
  const slug = s
    .toLowerCase()
    .replace(/[`*_#>[\]()]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug.slice(0, max).replace(/-+$/, '') || 'thread'
}

export function titleFrom(s: string, words = 8): string {
  const t = s
    .replace(/[#*_`>[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const w = t.split(' ').slice(0, words).join(' ')
  return (w.length < t.length ? w + '…' : w) || 'Conversation'
}
