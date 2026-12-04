/**
 * Creating and changing Excalidraw drawings in the vault. When a drawing is
 * open in the Excalidraw plugin, new elements go in through its
 * ExcalidrawAutomate API so the open view stays in step; otherwise the file
 * is rewritten.
 */

import { Notice, TFile, normalizePath, type App } from 'obsidian'
import {
  DiagramBuilder,
  newDrawing,
  parseDrawing,
  serializeDrawing,
  type Edge,
  type El,
  type Node
} from './diagram'

export const EXCALIDRAW_ID = 'obsidian-excalidraw-plugin'

export function excalidrawInstalled(app: App): boolean {
  return !!(app as any).plugins?.enabledPlugins?.has?.(EXCALIDRAW_ID)
}

function openView(app: App, path: string): any {
  for (const leaf of app.workspace.getLeavesOfType('excalidraw')) {
    const v = leaf.view as any
    if (v?.file?.path === path) return v
  }
  return null
}

function automate(): any {
  return (window as any).ExcalidrawAutomate ?? null
}

async function ensureFolder(app: App, folder: string) {
  let cur = ''
  for (const part of normalizePath(folder).split('/').filter(Boolean)) {
    cur = cur ? `${cur}/${part}` : part
    if (!app.vault.getAbstractFileByPath(cur))
      await app.vault.createFolder(cur).catch(() => undefined)
  }
}

export async function createDiagram(
  app: App,
  folder: string,
  title: string,
  nodes: Node[] = [],
  edges: Edge[] = [],
  layout: 'grid' | 'right' | 'down' = 'right'
): Promise<{ file: TFile; refs: Record<string, string> }> {
  if (folder) await ensureFolder(app, folder)
  const base = title.replace(/[\\/:*?"<>|#^[\]]/g, '').trim() || 'Diagram'
  let path = normalizePath(`${folder ? folder + '/' : ''}${base}.excalidraw.md`)
  for (let i = 2; app.vault.getAbstractFileByPath(path); i++)
    path = normalizePath(`${folder ? folder + '/' : ''}${base} ${i}.excalidraw.md`)
  const { md, refs } = newDrawing(title, nodes, edges, layout)
  const file = await app.vault.create(path, md)
  return { file, refs }
}

/** Current elements of a drawing (from the open view when there is one). */
export async function drawingElements(app: App, file: TFile): Promise<El[]> {
  const view = openView(app, file.path)
  const api = view?.excalidrawAPI
  if (api?.getSceneElements) return structuredClone(api.getSceneElements()) as El[]
  return parseDrawing(await app.vault.read(file)).scene.elements
}

/** Adds nodes and edges to a drawing. Refs may be existing element ids or labels. */
export async function addToDiagram(
  app: App,
  file: TFile,
  nodes: Node[],
  edges: Edge[],
  layout: 'grid' | 'right' | 'down' = 'right'
): Promise<Record<string, string>> {
  const view = openView(app, file.path)
  const ea = automate()
  if (view && ea) {
    const existing = await drawingElements(app, file)
    const b = new DiagramBuilder(existing)
    const refs = b.addGraph(nodes, edges, layout)
    const before = new Set(existing.map((e) => e.id))
    const added = b.elements.filter((e) => !before.has(e.id))
    // Arrows bound to existing shapes change those shapes' boundElements too.
    const touched = b.elements.filter(
      (e) =>
        before.has(e.id) &&
        added.some((a) => a.startBinding?.elementId === e.id || a.endBinding?.elementId === e.id)
    )
    try {
      ea.reset()
      ea.setView(view)
      for (const e of [...added, ...touched]) ea.elementsDict[e.id] = e
      await ea.addElementsToView(false, true, true)
      return refs
    } catch (e) {
      console.warn('[shipyard] ExcalidrawAutomate failed, writing the file instead', e)
    }
  }
  let refs: Record<string, string> = {}
  await app.vault.process(file, (md) => {
    const doc = parseDrawing(md)
    const b = new DiagramBuilder(doc.scene.elements)
    refs = b.addGraph(nodes, edges, layout)
    doc.scene.elements = b.elements
    return serializeDrawing(doc)
  })
  if (view) new Notice('Shipyard updated the drawing file. Reopen it if the view does not refresh.')
  return refs
}

/** Sets stroke and fill of selected elements in the open drawing. */
export function colorSelection(app: App, stroke: string, fill: string): boolean {
  const api = (app.workspace.getMostRecentLeaf()?.view as any)?.excalidrawAPI
  if (!api) return false
  const scene: El[] = api.getSceneElements()
  const ids = new Set(Object.keys(api.getAppState?.().selectedElementIds ?? {}))
  if (!ids.size) return false
  // Colour whole groups (icons are groups) and the labels inside shapes.
  const groups = new Set(scene.filter((e) => ids.has(e.id)).flatMap((e) => e.groupIds ?? []))
  const hit = (e: El) =>
    ids.has(e.id) ||
    (e.groupIds ?? []).some((g: string) => groups.has(g)) ||
    (e.containerId && ids.has(e.containerId))
  const els = scene.map((e) => {
    if (!hit(e)) return e
    if (e.type === 'text' || e.type === 'arrow' || e.type === 'line')
      return { ...e, strokeColor: stroke, version: (e.version ?? 1) + 1 }
    const keep =
      e.backgroundColor === 'transparent' && (e.customData?.shipyardIcon || e.groupIds?.length)
    return {
      ...e,
      strokeColor: stroke,
      backgroundColor: keep ? 'transparent' : fill,
      version: (e.version ?? 1) + 1
    }
  })
  api.updateScene({ elements: els })
  return true
}

/** Inserts an icon into the open drawing at the centre of the view. */
export async function insertIconIntoView(app: App, file: TFile, node: Node): Promise<boolean> {
  const view = openView(app, file.path)
  if (!view) return false
  const api = view.excalidrawAPI
  const st = api?.getAppState?.()
  if (st) {
    const zoom = st.zoom?.value ?? 1
    node.x = node.x ?? Math.round(-st.scrollX + st.width / zoom / 2 - 50)
    node.y = node.y ?? Math.round(-st.scrollY + st.height / zoom / 2 - 50)
  }
  await addToDiagram(app, file, [node], [])
  return true
}

/**
 * Opens a drawing in the Excalidraw view. A file opened right after it was
 * created isn't indexed yet, so Obsidian would otherwise show it as Markdown.
 */
export async function openDrawing(app: App, file: TFile, where: 'tab' | 'same' = 'tab') {
  const leaf = app.workspace.getLeaf(where === 'tab' ? 'tab' : false)
  if (excalidrawInstalled(app))
    await leaf.setViewState({ type: 'excalidraw', state: { file: file.path }, active: true })
  else await leaf.openFile(file)
}
