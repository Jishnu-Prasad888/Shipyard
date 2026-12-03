/**
 * Builds a read-only picture of the vault from its files: projects, boards,
 * tasks, links between notes and the graph. Nothing here writes files.
 *
 * A project is a folder holding a note with the folder's name whose front
 * matter says `shipyard: project`:
 *
 *   Website/
 *     Website.md      ← shipyard: project, github: owner/repo, links: [...]
 *     Board.md        ← kanban-plugin: board
 *     Map.canvas
 *     Login bug.md    ← only for tasks with long notes
 */

import { parseCanvas, type CanvasData } from './canvas'
import { parseFrontmatter } from './frontmatter'
import { isBoardText, parseBoard, type Board } from './kanban'
import {
  basename,
  dirname,
  extname,
  LinkResolver,
  markdownFileLinks,
  stem,
  urls,
  wikiLinks
} from './links'
import { parseTask, subtasks, type TaskMeta } from './task'

export interface FileEntry {
  path: string
  kind: 'file' | 'dir'
  size: number
  mtime: number
}

export interface ProjectLink {
  title: string
  url: string
}

export interface Project {
  /** Path of the hub note. */
  path: string
  folder: string
  name: string
  color?: string
  github?: string
  /** Absolute path of a code folder on this computer. */
  code?: string
  links: ProjectLink[]
  description: string
  boards: string[]
  canvases: string[]
  notes: string[]
}

export interface TaskItem {
  key: string
  source: 'board' | 'note'
  path: string
  lane?: number
  laneTitle?: string
  laneComplete?: boolean
  card?: number
  /** Line number for checklist items in ordinary notes. */
  line?: number
  checked: boolean
  text: string
  meta: TaskMeta
  project?: string
  subtasksDone: number
  subtasksTotal: number
  /** Note the card links to, when it has one of its own. */
  notePath?: string
}

export interface NoteInfo {
  path: string
  title: string
  data: Record<string, unknown>
  tags: string[]
  /** Resolved vault paths this note links to. */
  links: string[]
  /** Links that point to files that do not exist (yet). */
  unresolved: string[]
  urls: string[]
  /** `date` or `due` from the front matter, YYYY-MM-DD. */
  date?: string
}

export type GraphKind = 'note' | 'project' | 'board' | 'canvas' | 'file' | 'missing'

export interface GraphNode {
  id: string
  label: string
  kind: GraphKind
  project?: string
}

export interface VaultIndex {
  entries: FileEntry[]
  paths: string[]
  resolver: LinkResolver
  projects: Project[]
  projectOf: (path: string) => Project | undefined
  boards: Map<string, Board>
  canvases: Map<string, CanvasData>
  notes: Map<string, NoteInfo>
  tasks: TaskItem[]
  backlinks: Map<string, Set<string>>
  graph: { nodes: GraphNode[]; edges: { source: string; target: string }[] }
  tags: Map<string, number>
}

const isText = (p: string) => ['md', 'canvas'].includes(extname(p))

function asDate(v: unknown): string | undefined {
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString().slice(0, 10)
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10)
  return undefined
}

function asLinks(v: unknown): ProjectLink[] {
  if (!Array.isArray(v)) return []
  const out: ProjectLink[] = []
  for (const item of v) {
    if (typeof item === 'string' && /^https?:\/\//.test(item)) out.push({ title: item, url: item })
    else if (item && typeof item === 'object') {
      const { url, title } = item as { url?: unknown; title?: unknown }
      if (typeof url === 'string') out.push({ title: String(title ?? url), url })
    }
  }
  return out
}

function noteTags(data: Record<string, unknown>, body: string): string[] {
  const tags = new Set<string>()
  const fm = data.tags
  if (Array.isArray(fm)) fm.forEach((t) => typeof t === 'string' && tags.add(t.replace(/^#/, '')))
  else if (typeof fm === 'string')
    fm.split(/[,\s]+/).forEach((t) => t && tags.add(t.replace(/^#/, '')))
  const noCode = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '')
  for (const m of noCode.matchAll(/(^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu))
    tags.add(m[2])
  return [...tags]
}

const CHECK_RE = /^\s*[-*+] \[([ xX])\] (.+)$/

export function buildIndex(entries: FileEntry[], contents: Map<string, string>): VaultIndex {
  const files = entries.filter((e) => e.kind === 'file')
  const paths = files.map((e) => e.path)
  const resolver = new LinkResolver(paths)

  // ── Projects ──
  const projects: Project[] = []
  for (const path of paths) {
    if (extname(path) !== 'md') continue
    const folder = dirname(path)
    if (!folder || stem(path) !== basename(folder)) continue
    const text = contents.get(path)
    if (!text) continue
    const { data, body } = parseFrontmatter(text)
    if (data.shipyard !== 'project') continue
    projects.push({
      path,
      folder,
      name: basename(folder),
      color: typeof data.color === 'string' ? data.color : undefined,
      github: typeof data.github === 'string' ? data.github : undefined,
      code: typeof data.code === 'string' ? data.code : undefined,
      links: asLinks(data.links),
      description: body.trim(),
      boards: [],
      canvases: [],
      notes: []
    })
  }
  // Deepest folder first, so nested projects win.
  const byDepth = [...projects].sort((a, b) => b.folder.length - a.folder.length)
  const projectOf = (path: string) =>
    byDepth.find((p) => path === p.path || path.startsWith(p.folder + '/'))

  const boards = new Map<string, Board>()
  const canvases = new Map<string, CanvasData>()
  const notes = new Map<string, NoteInfo>()
  const tasks: TaskItem[] = []
  const backlinks = new Map<string, Set<string>>()
  const tagCounts = new Map<string, number>()
  const edges: { source: string; target: string }[] = []
  const missing = new Set<string>()

  const link = (from: string, to: string) => {
    if (from === to) return
    edges.push({ source: from, target: to })
    if (!backlinks.has(to)) backlinks.set(to, new Set())
    backlinks.get(to)!.add(from)
  }

  for (const path of paths) {
    if (!isText(path)) continue
    const text = contents.get(path)
    if (text === undefined) continue
    const project = projectOf(path)

    if (extname(path) === 'canvas') {
      const data = parseCanvas(text)
      canvases.set(path, data)
      project?.canvases.push(path)
      for (const n of data.nodes) {
        if (n.type === 'file') {
          const target = resolver.resolve(n.file, path)
          if (target) link(path, target)
        }
      }
      continue
    }

    const { data, body } = parseFrontmatter(text)
    const resolved: string[] = []
    const unresolved: string[] = []
    const allLinks = [...wikiLinks(body).map((l) => l.target), ...markdownFileLinks(body)]
    for (const target of allLinks) {
      if (!target) continue
      const hit = resolver.resolve(target, path)
      if (hit) {
        if (!resolved.includes(hit)) resolved.push(hit)
      } else if (!unresolved.includes(target)) unresolved.push(target)
    }
    const tags = noteTags(data, body)
    for (const t of tags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1)
    notes.set(path, {
      path,
      title: typeof data.title === 'string' ? data.title : stem(path),
      data,
      tags,
      links: resolved,
      unresolved,
      urls: urls(body),
      date: asDate(data.due) ?? asDate(data.date)
    })
    for (const r of resolved) link(path, r)
    for (const u of unresolved) {
      const id = `missing:${u.toLowerCase()}`
      missing.add(u)
      link(path, id)
    }

    if (isBoardText(text)) {
      const board = parseBoard(text)
      boards.set(path, board)
      project?.boards.push(path)
      board.lanes.forEach((lane, li) => {
        lane.cards.forEach((card, ci) => {
          const meta = parseTask(card.text)
          const subs = subtasks(card.body)
          const own = meta.links.map((l) => resolver.resolve(l.target, path)).find(Boolean)
          tasks.push({
            key: `${path}::${li}:${ci}`,
            source: 'board',
            path,
            lane: li,
            laneTitle: lane.title,
            laneComplete: lane.complete,
            card: ci,
            checked: card.checked,
            text: card.text,
            meta,
            project: project?.path,
            subtasksDone: subs.filter((s) => s.checked).length,
            subtasksTotal: subs.length,
            notePath: own ?? undefined
          })
        })
      })
    } else {
      if (project && path !== project.path) project.notes.push(path)
      // Checklist lines with a date in ordinary notes show on the calendar.
      const lines = body.split('\n')
      const offset = text.split('\n').length - lines.length
      lines.forEach((line, i) => {
        const m = CHECK_RE.exec(line)
        if (!m) return
        const meta = parseTask(m[2])
        if (!meta.due) return
        tasks.push({
          key: `${path}::L${i + offset}`,
          source: 'note',
          path,
          line: i + offset,
          checked: m[1] !== ' ',
          text: m[2],
          meta,
          project: project?.path,
          subtasksDone: 0,
          subtasksTotal: 0
        })
      })
    }
  }

  // ── Graph ──
  const kindOf = (path: string): GraphKind => {
    if (projects.some((p) => p.path === path)) return 'project'
    if (boards.has(path)) return 'board'
    if (canvases.has(path)) return 'canvas'
    if (extname(path) === 'md') return 'note'
    return 'file'
  }
  const linked = new Set(edges.flatMap((e) => [e.source, e.target]))
  const nodes: GraphNode[] = paths
    .filter((p) => isText(p) || linked.has(p))
    .map((p) => ({
      id: p,
      label: extname(p) === 'md' ? stem(p) : basename(p),
      kind: kindOf(p),
      project: projectOf(p)?.path
    }))
  for (const m of missing)
    nodes.push({ id: `missing:${m.toLowerCase()}`, label: m, kind: 'missing' })
  // Each file inside a project hangs off its hub, so projects form clusters.
  for (const n of nodes) {
    if (
      n.project &&
      n.project !== n.id &&
      !edges.some((e) => e.target === n.id || e.source === n.id)
    )
      edges.push({ source: n.project, target: n.id })
  }
  const nodeIds = new Set(nodes.map((n) => n.id))
  const graphEdges = edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))

  return {
    entries,
    paths,
    resolver,
    projects: projects.sort((a, b) => a.name.localeCompare(b.name)),
    projectOf,
    boards,
    canvases,
    notes,
    tasks,
    backlinks,
    graph: { nodes, edges: graphEdges },
    tags: tagCounts
  }
}

/** Progress of a project's board tasks. */
export function projectProgress(index: VaultIndex, project: Project) {
  const items = index.tasks.filter((t) => t.project === project.path && t.source === 'board')
  const done = items.filter((t) => t.checked || t.laneComplete).length
  return { done, total: items.length }
}
