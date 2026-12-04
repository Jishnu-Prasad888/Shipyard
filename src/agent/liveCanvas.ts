/**
 * Reading and changing canvases while they are open in Obsidian, through the
 * canvas view's own data (so nothing the user is typing is lost), falling back
 * to the file when the canvas is closed. Changes to one file are queued.
 */

import type { App, TFile, WorkspaceLeaf } from 'obsidian'
import { parseCanvas, serializeCanvas, type CanvasData } from '../model/canvas'

export function canvasLeaves(app: App): WorkspaceLeaf[] {
  return app.workspace.getLeavesOfType('canvas')
}

export function liveCanvasFor(app: App, path: string): any {
  for (const leaf of canvasLeaves(app)) {
    const v = leaf.view as any
    if (v?.file?.path === path && v.canvas) return v.canvas
  }
  return null
}

function usable(c: any): boolean {
  return c && typeof c.getData === 'function' && typeof c.setData === 'function'
}

export async function readCanvas(app: App, file: TFile): Promise<CanvasData> {
  const c = liveCanvasFor(app, file.path)
  if (usable(c)) {
    try {
      const data = structuredClone(c.getData())
      syncEditingText(c, data)
      return data
    } catch (e) {
      console.warn('[shipyard] live getData failed, reading file', e)
    }
  }
  return parseCanvas(await app.vault.read(file))
}

function liveEditorText(node: any): string | null {
  if (!node?.isEditing) return null
  try {
    const ed = node.child?.editor
    if (ed?.cm?.state?.doc) return ed.cm.state.doc.toString()
    if (typeof ed?.getValue === 'function') return ed.getValue()
  } catch {
    /* ignore */
  }
  return null
}

function syncEditingText(c: any, data: CanvasData) {
  const nodes = c?.nodes
  if (!nodes?.values) return
  for (const node of nodes.values()) {
    const t = liveEditorText(node)
    if (t === null) continue
    const n = data.nodes.find((x) => x.id === node.id)
    if (n && n.type === 'text') n.text = t
  }
}

export function isEditingNode(app: App, path: string, id: string): boolean {
  const c = liveCanvasFor(app, path)
  const node = c?.nodes?.get?.(id)
  return !!node?.isEditing
}

const queues = new Map<string, Promise<unknown>>()

/** Changes a canvas. Return false from `fn` to leave it unchanged. */
export function mutateCanvas<T>(
  app: App,
  file: TFile,
  fn: (d: CanvasData) => T | false
): Promise<T | false> {
  const prev = queues.get(file.path) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(() => doMutate(app, file, fn))
  queues.set(file.path, next)
  return next
}

async function doMutate<T>(
  app: App,
  file: TFile,
  fn: (d: CanvasData) => T | false
): Promise<T | false> {
  const c = liveCanvasFor(app, file.path)
  if (usable(c)) {
    try {
      const data = structuredClone(c.getData())
      syncEditingText(c, data)
      const result = fn(data)
      if (result !== false) {
        c.setData(data)
        c.requestSave?.()
      }
      return result
    } catch (e) {
      console.warn('[shipyard] live mutation failed, editing file instead', e)
    }
  }
  let result: T | false = false
  await app.vault.process(file, (raw) => {
    const data = parseCanvas(raw)
    result = fn(data)
    return result === false ? raw : serializeCanvas(data)
  })
  return result
}

export async function focusNode(app: App, file: TFile, id: string): Promise<boolean> {
  let leaf = canvasLeaves(app).find((l) => (l.view as any)?.file?.path === file.path)
  if (!leaf) {
    leaf = app.workspace.getLeaf(false)
    await leaf.openFile(file)
  }
  app.workspace.setActiveLeaf(leaf, { focus: true })
  for (let i = 0; i < 20; i++) {
    const c = (leaf.view as any)?.canvas
    const node = c?.nodes?.get?.(id)
    if (node) {
      try {
        c.selectOnly?.(node)
        c.zoomToSelection?.()
        return true
      } catch {
        return false
      }
    }
    await new Promise((r) => window.setTimeout(r, 100))
  }
  return false
}

export function selectedNodeIds(canvas: any): string[] {
  const sel = canvas?.selection
  if (!sel) return []
  return Array.from(sel as Set<any>)
    .filter((n) => n && n.nodeEl)
    .map((n) => n.id)
    .filter(Boolean)
}
