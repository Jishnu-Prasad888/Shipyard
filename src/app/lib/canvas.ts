/**
 * Diagrams are `.canvas` files in the open JSON Canvas format
 * (https://jsoncanvas.org), the same files Obsidian Canvas reads and writes.
 */

export type CanvasColor = '1' | '2' | '3' | '4' | '5' | '6' | string

export type Side = 'top' | 'right' | 'bottom' | 'left'

interface NodeBase {
  id: string
  x: number
  y: number
  width: number
  height: number
  color?: CanvasColor
  [extra: string]: unknown
}

export interface TextNode extends NodeBase {
  type: 'text'
  text: string
}
export interface FileNode extends NodeBase {
  type: 'file'
  file: string
  /** `#Heading` or `#^block-id` inside the file. */
  subpath?: string
}
export interface LinkNode extends NodeBase {
  type: 'link'
  url: string
}
export interface GroupNode extends NodeBase {
  type: 'group'
  label?: string
  background?: string
  backgroundStyle?: 'cover' | 'ratio' | 'repeat'
}

export type CanvasNode = TextNode | FileNode | LinkNode | GroupNode

export interface CanvasEdge {
  id: string
  fromNode: string
  toNode: string
  fromSide?: Side
  toSide?: Side
  fromEnd?: 'none' | 'arrow'
  toEnd?: 'none' | 'arrow'
  color?: CanvasColor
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
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Preset colours from the JSON Canvas spec, by number. */
export const PRESET_COLORS: Record<string, string> = {
  '1': '#e5484d',
  '2': '#f2762e',
  '3': '#e3ad00',
  '4': '#2f9e6b',
  '5': '#2e7bd6',
  '6': '#8358d4'
}

/** A CSS colour for a canvas colour; presets follow the light or dark theme. */
export function resolveColor(color?: CanvasColor): string | undefined {
  if (!color) return undefined
  return PRESET_COLORS[color] ? `var(--c${color})` : color
}

/** Like resolveColor, but a concrete value (for drawing on a <canvas>). */
export function resolveColorValue(color?: CanvasColor): string | undefined {
  if (!color) return undefined
  if (!PRESET_COLORS[color]) return color
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--c${color}`).trim()
  return v || PRESET_COLORS[color]
}

export function bounds(nodes: CanvasNode[]) {
  if (!nodes.length) return { x: 0, y: 0, width: 0, height: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of nodes) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
    maxX = Math.max(maxX, n.x + n.width)
    maxY = Math.max(maxY, n.y + n.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** The point on a node's side where an edge attaches. */
export function anchor(node: NodeBase, side: Side): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: node.x + node.width / 2, y: node.y }
    case 'bottom':
      return { x: node.x + node.width / 2, y: node.y + node.height }
    case 'left':
      return { x: node.x, y: node.y + node.height / 2 }
    case 'right':
      return { x: node.x + node.width, y: node.y + node.height / 2 }
  }
}

/** Picks the facing sides when an edge does not say which to use. */
export function bestSides(a: NodeBase, b: NodeBase): [Side, Side] {
  const dx = b.x + b.width / 2 - (a.x + a.width / 2)
  const dy = b.y + b.height / 2 - (a.y + a.height / 2)
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? ['right', 'left'] : ['left', 'right']
  return dy > 0 ? ['bottom', 'top'] : ['top', 'bottom']
}

const sideVector: Record<Side, [number, number]> = {
  top: [0, -1],
  bottom: [0, 1],
  left: [-1, 0],
  right: [1, 0]
}

/** An SVG path for an edge, curving out of each side like Obsidian's. */
export function edgePath(
  from: { x: number; y: number },
  fromSide: Side,
  to: { x: number; y: number },
  toSide: Side
): string {
  const dist = Math.hypot(to.x - from.x, to.y - from.y)
  const k = Math.min(160, Math.max(40, dist * 0.4))
  const [fx, fy] = sideVector[fromSide]
  const [tx, ty] = sideVector[toSide]
  return `M ${from.x} ${from.y} C ${from.x + fx * k} ${from.y + fy * k}, ${to.x + tx * k} ${
    to.y + ty * k
  }, ${to.x} ${to.y}`
}

/** Groups that fully contain a node, innermost last. */
export function containingGroups(data: CanvasData, node: CanvasNode): GroupNode[] {
  return data.nodes.filter(
    (g): g is GroupNode =>
      g.type === 'group' &&
      g.id !== node.id &&
      node.x >= g.x &&
      node.y >= g.y &&
      node.x + node.width <= g.x + g.width &&
      node.y + node.height <= g.y + g.height
  )
}

/** Nodes inside a group (they move with it). */
export function nodesInGroup(data: CanvasData, group: GroupNode): CanvasNode[] {
  return data.nodes.filter(
    (n) =>
      n.id !== group.id &&
      n.x >= group.x &&
      n.y >= group.y &&
      n.x + n.width <= group.x + group.width &&
      n.y + n.height <= group.y + group.height
  )
}
