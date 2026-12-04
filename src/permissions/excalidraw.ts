/** Permission rings as Excalidraw elements and files. No Obsidian imports (bundled into the skill script). */

import {
  base,
  emptyScene,
  serializeDrawing,
  textEl,
  type DrawingDoc,
  type El
} from '../excalidraw/diagram'
import { layoutRings, type PermissionSpec } from './levels'

export function ringsElements(spec: PermissionSpec, origin = { x: 0, y: 0 }): El[] {
  const L = layoutRings(spec)
  const cx = origin.x + L.size / 2
  const cy = origin.y + L.size / 2 + (L.title ? 70 : 0)
  const els: El[] = []
  const group = `perm-${Math.random().toString(36).slice(2, 10)}`
  if (L.title) {
    const t = textEl(0, origin.y + L.title.y, L.title.text, { size: L.title.size })
    t.x = Math.round(cx - t.width / 2)
    els.push(t)
  }
  for (const ring of L.rings) {
    const e = base('ellipse', cx - ring.r, cy - ring.r, ring.r * 2, ring.r * 2, {
      stroke: ring.stroke,
      fill: ring.fill,
      opacity: 100
    })
    e.roundness = { type: 2 }
    e.customData = { shipyardLevel: ring.level.name }
    els.push(e)
  }
  for (const ring of L.rings)
    for (const t of ring.texts) {
      const el = textEl(0, origin.y + t.y, t.text, {
        size: t.size,
        align: 'center',
        stroke: t.bold ? ring.stroke : '#1e1e1e'
      })
      el.x = Math.round(origin.x + t.x - el.width / 2)
      els.push(el)
    }
  for (const e of els) e.groupIds = [group]
  return els
}

/** An Obsidian Excalidraw file (.excalidraw.md). */
export function ringsDrawing(spec: PermissionSpec): string {
  const doc: DrawingDoc = {
    head: '',
    scene: { ...emptyScene(), elements: ringsElements(spec) },
    compressed: false
  }
  return serializeDrawing(doc)
}

/** A plain Excalidraw scene (.excalidraw), for excalidraw.com or VS Code. */
export function ringsScene(spec: PermissionSpec): string {
  const scene = {
    ...emptyScene(),
    source: 'https://github.com/Jishnu-Prasad888/Shipyard',
    elements: ringsElements(spec)
  }
  return JSON.stringify(scene, null, 2)
}
