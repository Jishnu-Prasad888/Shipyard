/** Things the user does to files, shared by menus, the palette and views. */

import { exampleProject } from '@/bridge/demo'
import { ask, confirm } from '@/components/overlays'
import { serializeCanvas, canvasId } from '@/lib/canvas'
import { newBoard, serializeBoard } from '@/lib/kanban'
import { basename, dirname, extname, joinPath, stem } from '@/lib/links'
import { reportError, useUi, type ProjectSection, type View } from '@/store/ui'
import { safeName, useVault } from '@/store/vault'

const vault = () => useVault.getState()
const ui = () => useUi.getState()

export function viewForPath(path: string): View {
  const project = vault().index.projects.find((p) => p.path === path)
  if (project) return { kind: 'project', path, section: 'map' }
  return { kind: 'file', path }
}

export function openPath(path: string, opts?: { newTab?: boolean; focus?: string }) {
  const view = viewForPath(path)
  ui().open(view.kind === 'file' && opts?.focus ? { ...view, focus: opts.focus } : view, opts)
}

export function openProject(path: string, section: ProjectSection = 'map', newTab = false) {
  ui().open({ kind: 'project', path, section }, { newTab })
}

const nameCheck = (folder: string, ext: string) => (value: string) => {
  const name = safeName(value)
  const path = joinPath(folder, ext ? `${name}.${ext}` : name)
  return vault().exists(path) ? `"${basename(path)}" already exists here.` : null
}

export async function createProject(parent = '') {
  const name = await ask({
    title: 'New project',
    label: 'Project name',
    placeholder: 'Website relaunch',
    confirmLabel: 'Create project',
    validate: nameCheck(parent, '')
  })
  if (!name) return
  const folder = joinPath(parent, safeName(name))
  const hub = joinPath(folder, `${basename(folder)}.md`)
  try {
    await vault().write(
      hub,
      `---\nshipyard: project\ncolor: '5'\n---\n\nWhat is this project for?\n`
    )
    await vault().write(joinPath(folder, 'Board.md'), serializeBoard(newBoard()))
    await vault().write(
      joinPath(folder, 'Map.canvas'),
      serializeCanvas({
        nodes: [
          {
            id: canvasId(),
            type: 'text',
            text: `# ${basename(folder)}\nSketch the plan here. Drag tasks from the board, notes from the sidebar, or paste a link.`,
            x: -200,
            y: -80,
            width: 400,
            height: 140,
            color: '5'
          }
        ],
        edges: []
      })
    )
    openProject(hub)
  } catch (e) {
    reportError(e, 'Could not create the project')
  }
}

export async function addExampleProject() {
  let folder = 'Website relaunch'
  for (let n = 2; vault().exists(folder); n++) folder = `Website relaunch ${n}`
  try {
    for (const [p, c] of Object.entries(exampleProject(folder))) await vault().write(p, c)
    openProject(`${folder}/${folder}.md`)
  } catch (e) {
    reportError(e, 'Could not add the example')
  }
}

export async function newNote(folder = '', title?: string, body = '') {
  const name =
    title ??
    (await ask({
      title: 'New note',
      label: 'Title',
      confirmLabel: 'Create note',
      validate: nameCheck(folder, 'md')
    }))
  if (!name) return null
  try {
    const path = await vault().create(joinPath(folder, `${safeName(name)}.md`), body)
    openPath(path)
    return path
  } catch (e) {
    reportError(e, 'Could not create the note')
    return null
  }
}

export async function newBoardFile(folder = '') {
  const name = await ask({
    title: 'New board',
    label: 'Board name',
    value: 'Board',
    confirmLabel: 'Create board',
    validate: nameCheck(folder, 'md')
  })
  if (!name) return
  try {
    const path = await vault().create(
      joinPath(folder, `${safeName(name)}.md`),
      serializeBoard(newBoard())
    )
    openPath(path)
  } catch (e) {
    reportError(e, 'Could not create the board')
  }
}

export async function newCanvasFile(folder = '') {
  const name = await ask({
    title: 'New canvas',
    label: 'Canvas name',
    value: 'Map',
    confirmLabel: 'Create canvas',
    validate: nameCheck(folder, 'canvas')
  })
  if (!name) return
  try {
    const path = await vault().create(
      joinPath(folder, `${safeName(name)}.canvas`),
      serializeCanvas({ nodes: [], edges: [] })
    )
    openPath(path)
  } catch (e) {
    reportError(e, 'Could not create the canvas')
  }
}

export async function newFolder(parent = '') {
  const name = await ask({
    title: 'New folder',
    label: 'Folder name',
    confirmLabel: 'Create folder',
    validate: nameCheck(parent, '')
  })
  if (!name) return
  try {
    await vault().mkdir(joinPath(parent, safeName(name)))
  } catch (e) {
    reportError(e, 'Could not create the folder')
  }
}

/** Points open tabs at a file's new path. */
function retarget(from: string, to: string) {
  const move = (p: string) =>
    p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p
  useUi.setState((s) => ({
    tabs: s.tabs.map((t) => ({
      ...t,
      history: t.history.map((v) =>
        v.kind === 'file' || v.kind === 'project' ? { ...v, path: move(v.path) } : v
      )
    }))
  }))
}

export async function renamePath(path: string) {
  const isDir = vault().entries.find((e) => e.path === path)?.kind === 'dir'
  const ext = isDir ? '' : extname(path)
  const current = isDir
    ? basename(path)
    : ext === 'md' || ext === 'canvas'
      ? stem(path)
      : basename(path)
  const project = vault().index.projects.find((p) => p.folder === path || p.path === path)
  const name = await ask({
    title: project ? 'Rename project' : isDir ? 'Rename folder' : 'Rename',
    value: current,
    confirmLabel: 'Rename',
    validate: (v) => {
      if (safeName(v) === current) return null
      return nameCheck(dirname(path), isDir || !['md', 'canvas'].includes(ext) ? '' : ext)(v)
    }
  })
  if (!name || safeName(name) === current) return
  const newName =
    isDir || !['md', 'canvas'].includes(ext) ? safeName(name) : `${safeName(name)}.${ext}`
  try {
    if (project) {
      // A project is its folder plus the hub note named after it.
      const newFolder = joinPath(dirname(project.folder), safeName(name))
      await vault().rename(project.folder, newFolder)
      retarget(project.folder, newFolder)
      const oldHub = joinPath(newFolder, `${basename(project.folder)}.md`)
      const newHub = joinPath(newFolder, `${safeName(name)}.md`)
      await vault().rename(oldHub, newHub)
      retarget(oldHub, newHub)
      return
    }
    const to = joinPath(dirname(path), newName)
    await vault().rename(path, to)
    retarget(path, to)
  } catch (e) {
    reportError(e, 'Could not rename')
  }
}

export async function deletePath(path: string) {
  const isDir = vault().entries.find((e) => e.path === path)?.kind === 'dir'
  const ok = await confirm({
    title: `Delete "${basename(path)}"?`,
    body: isDir
      ? 'The folder and everything in it moves to the vault’s .trash folder.'
      : 'The file moves to the vault’s .trash folder.',
    confirmLabel: 'Delete',
    danger: true
  })
  if (!ok) return
  try {
    await vault().remove(path)
    useUi.setState((s) => {
      const gone = (v: View) =>
        (v.kind === 'file' || v.kind === 'project') &&
        (v.path === path || v.path.startsWith(path + '/'))
      const tabs = s.tabs
        .map((t) => {
          const history = t.history.filter((v) => !gone(v))
          return history.length ? { ...t, history, at: Math.min(t.at, history.length - 1) } : null
        })
        .filter(Boolean) as typeof s.tabs
      if (!tabs.length) tabs.push({ id: 'home', history: [{ kind: 'home' }], at: 0 })
      return {
        tabs,
        active: tabs.some((t) => t.id === s.active) ? s.active : tabs[0].id
      }
    })
  } catch (e) {
    reportError(e, 'Could not delete')
  }
}
