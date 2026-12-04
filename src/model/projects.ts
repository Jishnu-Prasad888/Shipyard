/**
 * Projects, boards and tasks in the vault, read through Obsidian's metadata
 * cache. A project is a note with `shipyard: project` in its front matter;
 * the folder it sits in holds its boards, canvases, diagrams and notes.
 */

import { TFile, type App, type CachedMetadata } from 'obsidian'
import { domain } from '../domains'
import { parseBoard, type Board } from './kanban'
import { parseTask, subtasks, type TaskMeta } from './task'

export interface ProjectLink {
  title: string
  url: string
}

export interface Project {
  file: TFile
  path: string
  folder: string
  name: string
  domain: string
  color: string
  icon: string
  github?: string
  code?: string
  links: ProjectLink[]
}

export interface TaskItem {
  key: string
  source: 'board' | 'note'
  path: string
  lane?: number
  laneTitle?: string
  laneComplete?: boolean
  card?: number
  line?: number
  checked: boolean
  text: string
  body: string[]
  meta: TaskMeta
  project?: string
  subtasksDone: number
  subtasksTotal: number
  /** Note the card links to, when it has one of its own. */
  notePath?: string
}

const isDiagram = (f: TFile) => f.path.endsWith('.excalidraw.md') || f.extension === 'excalidraw'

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

export function isBoardCache(cache: CachedMetadata | null | undefined): boolean {
  return !!cache?.frontmatter && 'kanban-plugin' in cache.frontmatter
}

export function isThreadCache(cache: CachedMetadata | null | undefined): boolean {
  const fm = cache?.frontmatter
  return fm?.shipyard === 'thread' || fm?.['agent-canvas'] === 'thread'
}

export class ProjectIndex {
  private taskCache = new Map<string, { mtime: number; tasks: TaskItem[] }>()

  constructor(private app: App) {}

  projects(): Project[] {
    const out: Project[] = []
    for (const file of this.app.vault.getMarkdownFiles()) {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter
      if (fm?.shipyard !== 'project') continue
      const d = domain(fm.domain)
      out.push({
        file,
        path: file.path,
        folder: file.parent?.path === '/' ? '' : (file.parent?.path ?? ''),
        name: file.basename,
        domain: d.id,
        color: String(fm.color ?? d.color),
        icon: String(fm.icon ?? d.icon),
        github: typeof fm.github === 'string' ? fm.github : undefined,
        code: typeof fm.code === 'string' ? fm.code : undefined,
        links: asLinks(fm.links)
      })
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }

  project(path: string): Project | undefined {
    return this.projects().find((p) => p.path === path)
  }

  /** The project a file belongs to: the deepest project folder holding it. */
  projectOf(path: string): Project | undefined {
    return this.projects()
      .filter((p) => path === p.path || (p.folder ? path.startsWith(p.folder + '/') : false))
      .sort((a, b) => b.folder.length - a.folder.length)[0]
  }

  private inFolder(folder: string, f: TFile) {
    return folder ? f.path.startsWith(folder + '/') : true
  }

  boards(project?: Project): TFile[] {
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => isBoardCache(this.app.metadataCache.getFileCache(f)))
      .filter(
        (f) =>
          !project ||
          (project.folder
            ? this.inFolder(project.folder, f)
            : this.projectOf(f.path)?.path === project.path)
      )
      .sort((a, b) => a.path.localeCompare(b.path))
  }

  canvases(project: Project): TFile[] {
    return this.app.vault
      .getFiles()
      .filter((f) => f.extension === 'canvas' && project.folder && this.inFolder(project.folder, f))
  }

  diagrams(project?: Project): TFile[] {
    return this.app.vault
      .getFiles()
      .filter(isDiagram)
      .filter((f) => !project || (project.folder && this.inFolder(project.folder, f)))
  }

  notes(project: Project): TFile[] {
    if (!project.folder) return []
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => this.inFolder(project.folder, f) && f.path !== project.path && !isDiagram(f))
      .filter((f) => !isBoardCache(this.app.metadataCache.getFileCache(f)))
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
  }

  async board(file: TFile): Promise<Board> {
    return parseBoard(await this.app.vault.cachedRead(file))
  }

  /** Tasks on boards, plus dated checklist lines in other notes. */
  async tasks(project?: Project): Promise<TaskItem[]> {
    const out: TaskItem[] = []
    const files = this.app.vault.getMarkdownFiles().filter((f) => {
      if (project && !(project.folder ? this.inFolder(project.folder, f) : f.path === project.path))
        return false
      const cache = this.app.metadataCache.getFileCache(f)
      return isBoardCache(cache) || cache?.listItems?.some((li) => li.task !== undefined)
    })
    for (const f of files) out.push(...(await this.tasksIn(f)))
    return out
  }

  async tasksIn(file: TFile): Promise<TaskItem[]> {
    const hit = this.taskCache.get(file.path)
    if (hit && hit.mtime === file.stat.mtime) return hit.tasks
    const text = await this.app.vault.cachedRead(file)
    const cache = this.app.metadataCache.getFileCache(file)
    const project = this.projectOf(file.path)?.path
    const tasks: TaskItem[] = []
    if (isBoardCache(cache)) {
      parseBoard(text).lanes.forEach((lane, li) =>
        lane.cards.forEach((card, ci) => {
          const meta = parseTask(card.text)
          const subs = subtasks(card.body)
          const own = meta.links
            .map((l) => this.app.metadataCache.getFirstLinkpathDest(l.target, file.path)?.path)
            .find(Boolean)
          tasks.push({
            key: `${file.path}::${li}:${ci}`,
            source: 'board',
            path: file.path,
            lane: li,
            laneTitle: lane.title,
            laneComplete: lane.complete,
            card: ci,
            checked: card.checked,
            text: card.text,
            body: card.body,
            meta,
            project,
            subtasksDone: subs.filter((s) => s.checked).length,
            subtasksTotal: subs.length,
            notePath: own
          })
        })
      )
    } else {
      const lines = text.split('\n')
      for (const li of cache?.listItems ?? []) {
        if (li.task === undefined) continue
        const line = li.position.start.line
        const m = /^\s*[-*+] \[(.)\] (.+)$/.exec(lines[line] ?? '')
        if (!m) continue
        const meta = parseTask(m[2])
        if (!meta.due) continue
        tasks.push({
          key: `${file.path}::L${line}`,
          source: 'note',
          path: file.path,
          line,
          checked: m[1] !== ' ',
          text: m[2],
          body: [],
          meta,
          project,
          subtasksDone: 0,
          subtasksTotal: 0
        })
      }
    }
    this.taskCache.set(file.path, { mtime: file.stat.mtime, tasks })
    return tasks
  }

  async progress(project: Project) {
    const items = (await this.tasks(project)).filter((t) => t.source === 'board')
    return { done: items.filter((t) => t.checked || t.laneComplete).length, total: items.length }
  }

  file(path: string): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(path)
    return f instanceof TFile ? f : null
  }
}
