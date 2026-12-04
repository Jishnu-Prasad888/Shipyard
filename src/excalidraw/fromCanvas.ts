/** Turns canvas cards and edges into an Excalidraw diagram (for cleaning up a sketch). */

import { detectKind, type CanvasData } from '../model/canvas'
import type { Edge, Node } from './diagram'

const KIND_SHAPE: Record<string, { shape?: Node['shape']; icon?: string }> = {
  decision: { shape: 'diamond' },
  question: { shape: 'ellipse' },
  idea: { icon: 'sticky' },
  risk: { icon: 'warning' },
  done: { icon: 'check' },
  component: { icon: 'module' },
  spec: { icon: 'document' },
  test: { icon: 'check' }
}

function label(text: string): string {
  const first = text.split('\n').find((l) => l.trim()) ?? ''
  return first
    .replace(/^\s*[a-z]+(@[\w-]+)?\s*:\s*/i, '')
    .replace(/[*_`#>]/g, '')
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .trim()
    .slice(0, 60)
}

export function canvasToGraph(d: CanvasData, ids?: Set<string>): { nodes: Node[]; edges: Edge[] } {
  const pick = d.nodes.filter((n) => (!ids || ids.has(n.id)) && n.type !== 'group')
  if (!pick.length) return { nodes: [], edges: [] }
  const minX = Math.min(...pick.map((n) => n.x))
  const minY = Math.min(...pick.map((n) => n.y))
  const scale = 0.6
  const nodes: Node[] = pick.map((n) => {
    const kind = n.type === 'text' ? detectKind(n.text)?.kind : undefined
    const look = (kind && KIND_SHAPE[kind]) || {}
    const text =
      n.type === 'text'
        ? label(n.text ?? '')
        : n.type === 'file'
          ? (n.file ?? '')
              .split('/')
              .pop()!
              .replace(/\.(md|canvas)$/, '') + (n.subpath ? ` ${n.subpath}` : '')
          : n.type === 'link'
            ? (n.url ?? '').replace(/^https?:\/\//, '').slice(0, 40)
            : ''
    return {
      ref: n.id,
      label: text || ' ',
      color: n.color,
      filled: !!n.color,
      shape: look.icon ? undefined : (look.shape ?? (n.type === 'file' ? 'rectangle' : 'rounded')),
      icon: look.icon ?? (n.type === 'link' ? 'cloud' : undefined),
      x: Math.round((n.x - minX) * scale),
      y: Math.round((n.y - minY) * scale),
      width: look.icon ? 90 : Math.max(140, Math.round(n.width * scale)),
      height: look.icon ? undefined : Math.max(60, Math.round(Math.min(n.height, 220) * scale))
    }
  })
  const keep = new Set(pick.map((n) => n.id))
  const edges: Edge[] = d.edges
    .filter((e) => keep.has(e.fromNode) && keep.has(e.toNode))
    .map((e) => ({
      from: e.fromNode,
      to: e.toNode,
      label: e.label,
      color: e.color,
      heads: e.toEnd === 'none' ? 'none' : e.fromEnd === 'arrow' ? 'both' : 'arrow'
    }))
  return { nodes, edges }
}
