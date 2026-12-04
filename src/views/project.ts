/**
 * One project on one page: overview, board, calendar, map and graph,
 * diagrams, notes, code and GitHub. Everything here is a file in the
 * project folder (or the project's repository); this view only gathers it.
 */

import * as fs from 'fs'
import * as nodePath from 'path'
import {
  Component,
  ItemView,
  MarkdownRenderer,
  Notice,
  TFile,
  setIcon,
  type WorkspaceLeaf
} from 'obsidian'
import { moment } from '../model/time'
import type ShipyardPlugin from '../main'
import { domain } from '../domains'
import { excalidrawInstalled } from '../excalidraw/ops'
import { cssColor } from '../model/colors'
import { todayIso } from '../model/dates'
import { previewUrl, parseGoogleDoc, googleKindLabel } from '../model/gdocs'
import { GitHub, type GhTreeEntry } from '../model/github'
import { parseBoard } from '../model/kanban'
import type { Project } from '../model/projects'
import { addTask, projectBoard, toggleTask } from '../model/taskOps'
import { GoogleDocModal } from '../modals/GoogleDocModal'
import { promptText } from '../modals/prompt'
import { BoardRenderer } from './board'
import { CalendarRenderer } from './calendar'
import { button, emptyState, icon, iconButton, progressBar, taskRow } from './dom'

export const PROJECT_VIEW = 'shipyard-project'

type Tab = 'overview' | 'board' | 'calendar' | 'map' | 'diagrams' | 'notes' | 'code' | 'github'

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: 'home' },
  { id: 'board', label: 'Board', icon: 'square-kanban' },
  { id: 'calendar', label: 'Calendar', icon: 'calendar-days' },
  { id: 'map', label: 'Map', icon: 'layout-dashboard' },
  { id: 'diagrams', label: 'Diagrams', icon: 'pen-tool' },
  { id: 'notes', label: 'Notes', icon: 'files' },
  { id: 'code', label: 'Code', icon: 'code-2' },
  { id: 'github', label: 'GitHub', icon: 'github' }
]

const CODE_EXT: Record<string, string> = {
  ts: 'ts',
  tsx: 'tsx',
  js: 'js',
  jsx: 'jsx',
  mjs: 'js',
  py: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  sh: 'bash',
  ps1: 'powershell',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  sql: 'sql',
  html: 'html',
  css: 'css',
  scss: 'scss',
  md: 'markdown',
  vue: 'html',
  svelte: 'html',
  ino: 'cpp',
  v: 'verilog',
  sv: 'verilog',
  vhd: 'vhdl',
  vhdl: 'vhdl',
  kicad_sch: 'lisp',
  scad: 'c',
  gcode: 'gcode',
  m: 'matlab',
  r: 'r',
  lua: 'lua',
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  txt: 'text',
  ld: 'text',
  s: 'asm'
}
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'target',
  'dist',
  'build',
  '.venv',
  '__pycache__',
  '.next',
  '.idea',
  '.vscode',
  'vendor'
])

export class ProjectView extends ItemView {
  private path = ''
  private tab: Tab = 'overview'
  private body!: HTMLElement
  private tabsEl!: HTMLElement
  private headEl!: HTMLElement
  private child = new Component()
  private timer = 0
  private boardFile?: string
  private calendar?: CalendarRenderer
  private codeSource: 'local' | 'github' = 'local'
  private openDirs = new Set<string>()
  private codeFile = ''

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: ShipyardPlugin
  ) {
    super(leaf)
    this.navigation = true
  }

  getViewType() {
    return PROJECT_VIEW
  }
  getIcon() {
    return this.project?.icon ?? 'folder-kanban'
  }
  getDisplayText() {
    return this.project?.name ?? 'Project'
  }

  get project(): Project | undefined {
    return this.path ? this.plugin.index.project(this.path) : undefined
  }

  async setState(state: any, result: any) {
    if (state?.path && state.path !== this.path) {
      this.path = state.path
      this.calendar = undefined
      this.boardFile = undefined
      this.codeFile = ''
      this.openDirs.clear()
    }
    if (state?.tab) this.tab = state.tab
    await super.setState(state, result)
    await this.render()
  }

  getState() {
    return { path: this.path, tab: this.tab }
  }

  async onOpen() {
    this.contentEl.addClass('sy-project-view')
    this.headEl = this.contentEl.createDiv({ cls: 'sy-project-head' })
    this.tabsEl = this.contentEl.createDiv({ cls: 'sy-tabs' })
    this.body = this.contentEl.createDiv({ cls: 'sy-project-body' })
    this.addChild(this.child)
    this.registerEvent(
      this.app.metadataCache.on('changed', (f) => {
        const p = this.project
        if (!p) return
        if (f.path === p.path || (p.folder && f.path.startsWith(p.folder + '/'))) this.schedule()
      })
    )
    this.registerEvent(this.app.vault.on('create', () => this.schedule()))
    this.registerEvent(this.app.vault.on('delete', () => this.schedule()))
  }

  async onClose() {
    this.child.unload()
  }

  private schedule() {
    // Board edits re-render the board only; other tabs refresh as a whole.
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.render(false), 200)
  }

  private setTab(t: Tab) {
    this.tab = t
    void this.render()
    this.app.workspace.requestSaveLayout()
  }

  async render(scrollTop = true) {
    if (!this.body) return
    const p = this.project
    this.headEl.empty()
    this.tabsEl.empty()
    if (!p) {
      this.body.empty()
      emptyState(
        this.body,
        'folder-x',
        'Project not found',
        'It may have been moved, or its note no longer has “shipyard: project”.'
      )
      return
    }
    ;(this as any).titleEl?.setText?.(p.name)
    ;(this.leaf as any).updateHeader?.()
    const d = domain(p.domain)
    const color = cssColor(p.color)
    this.contentEl.style.setProperty('--sy-proj', color)
    const title = this.headEl.createDiv({ cls: 'sy-project-title' })
    icon(title, p.icon, 'sy-project-icon')
    const t = title.createDiv()
    t.createDiv({ cls: 'sy-h1', text: p.name })
    const sub = t.createDiv({ cls: 'sy-project-sub' })
    sub.createSpan({ cls: 'sy-chip sy-domain-chip', text: d.label })
    if (p.github) {
      const a = sub.createEl('a', { cls: 'sy-chip', href: `https://github.com/${p.github}` })
      icon(a, 'github')
      a.createSpan({ text: p.github })
    }
    const prog = await this.plugin.index.progress(p)
    if (prog.total) {
      const pw = sub.createSpan({ cls: 'sy-chip' })
      pw.createSpan({ text: `${prog.done}/${prog.total} done` })
    }
    this.headEl.createDiv({ cls: 'sy-spacer' })
    const actions = this.headEl.createDiv({ cls: 'sy-head-actions' })
    iconButton(actions, 'bot', 'Ask an agent about this project', () =>
      this.plugin.askAboutProject(p)
    )
    iconButton(actions, 'folder-cog', 'Agent access for this project', () =>
      this.plugin.editAccess(p.path)
    )
    iconButton(
      actions,
      'file-text',
      'Open the project note',
      () => void this.app.workspace.getLeaf('tab').openFile(p.file)
    )

    for (const tab of TABS) {
      if (tab.id === 'github' && !p.github) continue
      if (tab.id === 'code' && !p.code && !p.github) continue
      const b = this.tabsEl.createEl('button', {
        cls: `sy-tab ${this.tab === tab.id ? 'is-active' : ''}`
      })
      setIcon(b.createSpan({ cls: 'sy-btn-icon' }), tab.icon)
      b.createSpan({ text: tab.label })
      b.addEventListener('click', () => this.setTab(tab.id))
    }

    const scroll = this.body.scrollTop
    this.child.unload()
    this.child = new Component()
    this.addChild(this.child)
    this.body.empty()
    this.body.className = `sy-project-body sy-tab-${this.tab}`
    switch (this.tab) {
      case 'overview':
        await this.overview(p)
        break
      case 'board':
        await this.board(p)
        break
      case 'calendar':
        this.calendar ??= new CalendarRenderer(this.plugin, p, () => this.schedule())
        await this.calendar.render(this.body.createDiv())
        break
      case 'map':
        this.map(p)
        break
      case 'diagrams':
        this.diagrams(p)
        break
      case 'notes':
        this.notes(p)
        break
      case 'code':
        await this.code(p)
        break
      case 'github':
        await this.github(p)
        break
    }
    if (!scrollTop) this.body.scrollTop = scroll
  }

  // ── Overview ──

  private async overview(p: Project) {
    const grid = this.body.createDiv({ cls: 'sy-overview' })
    const main = grid.createDiv({ cls: 'sy-overview-main' })
    const side = grid.createDiv({ cls: 'sy-overview-side' })

    // Quick actions: each opens an Obsidian feature with the project in it.
    const quick = main.createDiv({ cls: 'sy-quick' })
    const q = (iconName: string, label: string, fn: () => void) => {
      const b = quick.createEl('button', { cls: 'sy-quick-btn' })
      icon(b, iconName)
      b.createSpan({ text: label })
      b.addEventListener('click', fn)
    }
    q('plus-circle', 'Add task', () => void this.quickTask(p))
    q('layout-dashboard', 'Open map', () => void this.plugin.openMap(p))
    q('git-fork', 'Graph', () => void this.plugin.openGraph(p))
    if (excalidrawInstalled(this.app))
      q('pen-tool', 'New diagram', () => void this.plugin.newDiagram(p))
    q('file-plus', 'New note', () => void this.newNote(p))
    q('file-input', 'Google Doc', () => new GoogleDocModal(this.plugin, p).open())

    const tasks = await this.plugin.index.tasks(p)
    const today = todayIso()
    const open = tasks.filter((t) => !t.checked && !t.laneComplete)
    const due = open
      .filter((t) => t.meta.due)
      .sort((a, b) => a.meta.due!.localeCompare(b.meta.due!))
    const sec = (parent: HTMLElement, title: string, iconName: string) => {
      const s = parent.createDiv({ cls: 'sy-section' })
      const h = s.createDiv({ cls: 'sy-section-title' })
      icon(h, iconName)
      h.createSpan({ text: title })
      return s
    }

    // Columns at a glance.
    const boards = this.plugin.index.boards(p)
    if (boards.length) {
      const s = sec(main, 'Board', 'square-kanban')
      const b = parseBoard(await this.app.vault.cachedRead(boards[0]))
      const lanes = s.createDiv({ cls: 'sy-lane-summary' })
      b.lanes.forEach((l) => {
        const cell = lanes.createDiv({ cls: 'sy-lane-sum' })
        cell.style.flexGrow = String(Math.max(1, l.cards.length))
        cell.createDiv({ cls: 'sy-lane-sum-n', text: String(l.cards.length) })
        cell.createDiv({ cls: 'sy-lane-sum-t', text: l.title })
        cell.addEventListener('click', () => this.setTab('board'))
      })
      const prog = await this.plugin.index.progress(p)
      progressBar(s, prog.done, prog.total, cssColor(p.color))
    }

    const dueSec = sec(
      main,
      due.length ? `Coming up (${due.length})` : 'Coming up',
      'calendar-clock'
    )
    if (!due.length)
      dueSec.createDiv({
        cls: 'sy-muted',
        text: 'No dates yet. Give tasks a due date and they show here and in the calendar.'
      })
    for (const t of due.slice(0, 8))
      taskRow(dueSec, t, {
        onToggle: () => void toggleTask(this.app, t),
        onOpen: () => this.plugin.openTask(t),
        domain: p.domain,
        showWhere: t.meta.due! < today ? 'overdue' : t.laneTitle
      })

    // The project note itself, rendered by Obsidian.
    const noteSec = sec(main, 'Project note', 'file-text')
    const noteEl = noteSec.createDiv({ cls: 'sy-note-render markdown-rendered' })
    const text = await this.app.vault.cachedRead(p.file)
    const bodyText = text.replace(/^---\n[\s\S]*?\n---\n?/, '')
    await MarkdownRenderer.render(this.app, bodyText, noteEl, p.path, this.child)

    // Side: links, threads, recent files.
    const linkSec = sec(side, 'Links', 'link')
    for (const l of p.links) {
      const row = linkSec.createDiv({ cls: 'sy-link-row' })
      const g = parseGoogleDoc(l.url)
      icon(row, g ? 'file-text' : 'globe')
      const a = row.createEl('a', { text: l.title, href: l.url })
      a.addClass('external-link')
      if (g) {
        row.createSpan({ cls: 'sy-muted', text: googleKindLabel[g.kind] })
        iconButton(row, 'eye', 'Preview', () => window.open(previewUrl(g)))
      }
    }
    button(linkSec, 'Add link', () => void this.addLink(p), { icon: 'plus' })

    const threads = this.plugin.threads
      .allThreads()
      .filter(
        (t) =>
          this.plugin.index.projectOf(t.canvas || t.about?.split('#')[0] || '')?.path === p.path ||
          t.file.path.includes(`/${p.name}/`)
      )
    const thSec = sec(side, 'Agent threads', 'messages-square')
    if (!threads.length)
      thSec.createDiv({
        cls: 'sy-muted',
        text: 'None yet. Use Ask agent on a task, or a comm: card on the map.'
      })
    for (const t of threads.slice(0, 6)) {
      const row = thSec.createDiv({ cls: `sy-link-row sy-status-${t.status}` })
      icon(
        row,
        t.status === 'agent-working'
          ? 'loader'
          : t.status === 'resolved'
            ? 'check'
            : 'message-circle'
      )
      const a = row.createEl('a', { text: t.title })
      a.addEventListener('click', () => void this.app.workspace.getLeaf('tab').openFile(t.file))
    }

    const recent = sec(side, 'Recently changed', 'history')
    const files = [
      ...this.plugin.index.notes(p),
      ...this.plugin.index.diagrams(p),
      ...this.plugin.index.canvases(p)
    ]
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
      .slice(0, 8)
    for (const f of files) this.fileRow(recent, f)
  }

  private fileRow(parent: HTMLElement, f: TFile) {
    const row = parent.createDiv({ cls: 'sy-link-row' })
    icon(
      row,
      f.extension === 'canvas'
        ? 'layout-dashboard'
        : f.path.endsWith('.excalidraw.md')
          ? 'pen-tool'
          : 'file-text'
    )
    const a = row.createEl('a', { text: f.basename.replace(/\.excalidraw$/, '') })
    a.addEventListener('click', () => void this.app.workspace.getLeaf('tab').openFile(f))
    row.createSpan({ cls: 'sy-muted', text: moment(f.stat.mtime).fromNow() })
  }

  private async quickTask(p: Project) {
    const text = await promptText(this.app, `New task in ${p.name}`, {
      placeholder: 'What needs doing? #tag @{2026-12-31}'
    })
    if (!text) return
    const board = await projectBoard(this.app, p, this.plugin.index.boards(p))
    await addTask(this.app, board, text)
  }

  private async addLink(p: Project) {
    const url = await promptText(this.app, 'Add a link', { placeholder: 'https://…', cta: 'Add' })
    if (!url) return
    if (parseGoogleDoc(url)) return void new GoogleDocModal(this.plugin, p).open()
    await this.app.fileManager.processFrontMatter(p.file, (fm) => {
      const links = Array.isArray(fm.links) ? fm.links : []
      links.push({ title: url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60), url })
      fm.links = links
    })
  }

  private async newNote(p: Project) {
    const name = await promptText(this.app, `New note in ${p.name}`, {
      placeholder: 'Note title',
      cta: 'Create'
    })
    if (!name) return
    const folder = p.folder ? `${p.folder}/Notes` : ''
    if (folder) await this.plugin.threads.ensureFolder(folder)
    const path = await this.plugin.threads.uniquePath(
      folder || '/',
      name.replace(/[\\/:*?"<>|#^[\]]/g, '')
    )
    const f = await this.app.vault.create(path, `---\nproject: "[[${p.name}]]"\n---\n# ${name}\n\n`)
    await this.app.workspace.getLeaf('tab').openFile(f)
  }

  // ── Board ──

  private async board(p: Project) {
    const boards = this.plugin.index.boards(p)
    const bar = this.body.createDiv({ cls: 'sy-toolbar' })
    if (!boards.length) {
      emptyState(
        this.body,
        'square-kanban',
        'No board yet',
        'A board is a Markdown file with one heading per column.',
        {
          label: 'Create board',
          run: () => void projectBoard(this.app, p, []).then(() => this.render())
        }
      )
      return
    }
    const file = boards.find((f) => f.path === this.boardFile) ?? boards[0]
    if (boards.length > 1) {
      const sel = bar.createEl('select', { cls: 'dropdown' })
      for (const b of boards) sel.createEl('option', { text: b.basename, value: b.path })
      sel.value = file.path
      sel.addEventListener('change', () => {
        this.boardFile = sel.value
        void this.render()
      })
    }
    const renderer = new BoardRenderer(this.plugin, file)
    const search = bar.createEl('input', {
      type: 'search',
      cls: 'sy-search',
      attr: { placeholder: 'Filter cards' }
    })
    bar.createDiv({ cls: 'sy-spacer' })
    button(bar, 'Open board', () => void this.app.workspace.getLeaf('tab').openFile(file), {
      icon: 'external-link'
    })
    const host = this.body.createDiv({ cls: 'sy-board-wrap' })
    search.addEventListener('input', async () => {
      renderer.filter = search.value
      renderer.render(host, parseBoard(await this.app.vault.cachedRead(file)))
    })
    renderer.render(host, parseBoard(await this.app.vault.cachedRead(file)))
  }

  // ── Map and graph (Obsidian canvas and graph) ──

  private map(p: Project) {
    const canvases = this.plugin.index.canvases(p)
    const wrap = this.body.createDiv({ cls: 'sy-cards-grid' })
    for (const c of canvases) {
      const card = wrap.createDiv({ cls: 'sy-file-card' })
      icon(card, 'layout-dashboard', 'sy-file-card-icon')
      card.createDiv({ cls: 'sy-file-card-title', text: c.basename })
      card.createDiv({ cls: 'sy-muted', text: `Edited ${moment(c.stat.mtime).fromNow()}` })
      card.addEventListener('click', () => void this.app.workspace.getLeaf('tab').openFile(c))
    }
    const add = wrap.createDiv({ cls: 'sy-file-card is-new' })
    icon(add, 'plus', 'sy-file-card-icon')
    add.createDiv({ cls: 'sy-file-card-title', text: 'New map' })
    add.addEventListener('click', () => void this.plugin.openMap(p, true))
    const g = wrap.createDiv({ cls: 'sy-file-card' })
    icon(g, 'git-fork', 'sy-file-card-icon')
    g.createDiv({ cls: 'sy-file-card-title', text: 'Graph' })
    g.createDiv({ cls: 'sy-muted', text: 'How the project’s notes link together' })
    g.addEventListener('click', () => void this.plugin.openGraph(p))
    this.body.createDiv({
      cls: 'sy-hint',
      text: 'Maps are Obsidian canvases. Drag tasks onto them from the board, write comm: cards to talk to agents, and start cards with idea:, risk: or decision: to colour them.'
    })
  }

  // ── Diagrams (Excalidraw) ──

  private diagrams(p: Project) {
    const bar = this.body.createDiv({ cls: 'sy-toolbar' })
    if (!excalidrawInstalled(this.app)) {
      emptyState(
        this.body,
        'pen-tool',
        'Diagrams need the Excalidraw plugin',
        'Install and enable “Excalidraw” from Community plugins. Shipyard adds domain icon libraries, colours and agent drawing on top of it.'
      )
      return
    }
    button(bar, 'New diagram', () => void this.plugin.newDiagram(p), { icon: 'plus', cta: true })
    button(bar, 'Icon library', () => this.plugin.pickIcon(p), { icon: 'shapes' })
    const wrap = this.body.createDiv({ cls: 'sy-cards-grid' })
    const list = this.plugin.index.diagrams(p).sort((a, b) => b.stat.mtime - a.stat.mtime)
    if (!list.length) wrap.createDiv({ cls: 'sy-muted', text: 'No diagrams yet.' })
    for (const f of list) {
      const card = wrap.createDiv({ cls: 'sy-file-card' })
      icon(card, 'pen-tool', 'sy-file-card-icon')
      card.createDiv({ cls: 'sy-file-card-title', text: f.basename.replace(/\.excalidraw$/, '') })
      card.createDiv({ cls: 'sy-muted', text: `Edited ${moment(f.stat.mtime).fromNow()}` })
      card.addEventListener('click', () => void this.app.workspace.getLeaf('tab').openFile(f))
      card.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        this.plugin.fileMenu(e, f)
      })
    }
  }

  // ── Notes ──

  private notes(p: Project) {
    const bar = this.body.createDiv({ cls: 'sy-toolbar' })
    button(bar, 'New note', () => void this.newNote(p), { icon: 'plus', cta: true })
    button(bar, 'Import Google Doc', () => new GoogleDocModal(this.plugin, p).open(), {
      icon: 'file-input'
    })
    const list = this.body.createDiv({ cls: 'sy-list' })
    const notes = this.plugin.index.notes(p).filter((f) => !this.plugin.threads.isThread(f))
    if (!notes.length) list.createDiv({ cls: 'sy-muted', text: 'No notes yet.' })
    for (const f of notes) this.fileRow(list, f)
  }

  // ── Code ──

  private async code(p: Project) {
    const bar = this.body.createDiv({ cls: 'sy-toolbar' })
    const hasLocal = !!p.code && fs.existsSync(p.code)
    if (!hasLocal) this.codeSource = 'github'
    if (!p.github) this.codeSource = 'local'
    if (hasLocal && p.github) {
      const seg = bar.createDiv({ cls: 'sy-seg' })
      for (const s of ['local', 'github'] as const) {
        const b = seg.createEl('button', {
          text: s === 'local' ? 'This computer' : 'GitHub',
          cls: this.codeSource === s ? 'is-active' : ''
        })
        b.addEventListener('click', () => {
          this.codeSource = s
          this.codeFile = ''
          void this.render()
        })
      }
    }
    if (p.code && !hasLocal) bar.createSpan({ cls: 'sy-path-bad', text: `Not found: ${p.code}` })
    const split = this.body.createDiv({ cls: 'sy-code' })
    const tree = split.createDiv({ cls: 'sy-code-tree' })
    const viewer = split.createDiv({ cls: 'sy-code-viewer' })
    if (this.codeSource === 'local' && hasLocal) this.localTree(tree, p.code!, '')
    else if (p.github) await this.githubTree(tree, p)
    if (this.codeFile) await this.showCode(viewer, p)
    else viewer.createDiv({ cls: 'sy-muted', text: 'Pick a file to read it here.' })
  }

  private localTree(parent: HTMLElement, root: string, rel: string) {
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(nodePath.join(root, rel), { withFileTypes: true })
    } catch {
      return
    }
    entries
      .filter((e) => !SKIP_DIRS.has(e.name) && !(e.name.startsWith('.') && e.name !== '.github'))
      .sort(
        (a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name)
      )
      .forEach((e) => {
        const path = rel ? `${rel}/${e.name}` : e.name
        const row = parent.createDiv({
          cls: `sy-tree-row ${this.codeFile === path ? 'is-active' : ''}`
        })
        if (e.isDirectory()) {
          const open = this.openDirs.has(path)
          icon(row, open ? 'folder-open' : 'folder')
          row.createSpan({ text: e.name })
          const kids = parent.createDiv({ cls: 'sy-tree-kids' })
          if (open) this.localTree(kids, root, path)
          row.addEventListener('click', () => {
            if (this.openDirs.has(path)) this.openDirs.delete(path)
            else this.openDirs.add(path)
            void this.render(false)
          })
        } else {
          icon(row, 'file-code')
          row.createSpan({ text: e.name })
          row.addEventListener('click', () => {
            this.codeFile = path
            void this.render(false)
          })
        }
      })
  }

  private async githubTree(parent: HTMLElement, p: Project) {
    const gh = new GitHub(this.plugin.settings.githubToken || undefined)
    let entries: GhTreeEntry[] = []
    try {
      const repo = await gh.repo(p.github!)
      entries = (await gh.tree(p.github!, repo.default_branch)).tree
    } catch (e) {
      parent.createDiv({ cls: 'sy-path-bad', text: (e as Error).message })
      return
    }
    const children = (dir: string) =>
      entries
        .filter((e) => e.type !== 'commit' && nodePath.posix.dirname(e.path) === (dir || '.'))
        .sort(
          (a, b) =>
            Number(b.type === 'tree') - Number(a.type === 'tree') || a.path.localeCompare(b.path)
        )
    const draw = (el: HTMLElement, dir: string) => {
      for (const e of children(dir)) {
        const name = e.path.split('/').pop()!
        const row = el.createDiv({
          cls: `sy-tree-row ${this.codeFile === e.path ? 'is-active' : ''}`
        })
        if (e.type === 'tree') {
          const open = this.openDirs.has(e.path)
          icon(row, open ? 'folder-open' : 'folder')
          row.createSpan({ text: name })
          const kids = el.createDiv({ cls: 'sy-tree-kids' })
          if (open) draw(kids, e.path)
          row.addEventListener('click', () => {
            if (open) this.openDirs.delete(e.path)
            else this.openDirs.add(e.path)
            void this.render(false)
          })
        } else {
          icon(row, 'file-code')
          row.createSpan({ text: name })
          row.addEventListener('click', () => {
            this.codeFile = e.path
            void this.render(false)
          })
        }
      }
    }
    draw(parent, '')
  }

  private async showCode(viewer: HTMLElement, p: Project) {
    const path = this.codeFile
    const head = viewer.createDiv({ cls: 'sy-code-head' })
    head.createSpan({ cls: 'sy-code-path', text: path })
    head.createDiv({ cls: 'sy-spacer' })
    iconButton(head, 'bot', 'Ask an agent about this file', () => this.plugin.askAboutCode(p, path))
    if (p.github)
      iconButton(head, 'github', 'Open on GitHub', () =>
        window.open(`https://github.com/${p.github}/blob/HEAD/${path}`)
      )
    let text = ''
    try {
      if (this.codeSource === 'local' && p.code) {
        const abs = nodePath.join(p.code, path)
        if (fs.statSync(abs).size > 400_000) throw new Error('This file is too large to show here.')
        text = fs.readFileSync(abs, 'utf8')
      } else {
        const gh = new GitHub(this.plugin.settings.githubToken || undefined)
        text = await gh.file(p.github!, path, (await gh.repo(p.github!)).default_branch)
      }
    } catch (e) {
      viewer.createDiv({ cls: 'sy-path-bad', text: (e as Error).message })
      return
    }
    const ext = path.toLowerCase().split('.').pop() ?? ''
    const base = path.toLowerCase().split('/').pop() ?? ''
    const out = viewer.createDiv({ cls: 'sy-code-body markdown-rendered' })
    if (ext === 'md') await MarkdownRenderer.render(this.app, text, out, p.path, this.child)
    else {
      const lang = CODE_EXT[ext] ?? CODE_EXT[base] ?? ''
      const fence = text.includes('```') ? '~~~~' : '```'
      await MarkdownRenderer.render(
        this.app,
        `${fence}${lang}\n${text}\n${fence}`,
        out,
        p.path,
        this.child
      )
    }
  }

  // ── GitHub ──

  private async github(p: Project) {
    const gh = new GitHub(this.plugin.settings.githubToken || undefined)
    const cols = this.body.createDiv({ cls: 'sy-gh' })
    const issuesEl = cols.createDiv({ cls: 'sy-section' })
    const commitsEl = cols.createDiv({ cls: 'sy-section' })
    issuesEl.createDiv({ cls: 'sy-section-title', text: 'Open issues and pull requests' })
    commitsEl.createDiv({ cls: 'sy-section-title', text: 'Recent commits' })
    try {
      const [issues, commits] = await Promise.all([gh.issues(p.github!), gh.commits(p.github!)])
      if (!issues.length) issuesEl.createDiv({ cls: 'sy-muted', text: 'Nothing open.' })
      for (const i of issues) {
        const row = issuesEl.createDiv({ cls: 'sy-gh-row' })
        icon(row, i.pull_request ? 'git-pull-request' : 'circle-dot')
        const body = row.createDiv({ cls: 'sy-gh-body' })
        body.createEl('a', { text: i.title, href: i.html_url, cls: 'external-link' })
        const meta = body.createDiv({ cls: 'sy-muted' })
        meta.setText(`#${i.number} · ${i.user?.login ?? ''} · ${moment(i.updated_at).fromNow()}`)
        for (const l of i.labels.slice(0, 3)) {
          const c = meta.createSpan({ cls: 'sy-chip sy-gh-label', text: l.name })
          c.style.setProperty('--sy-tag', `#${l.color}`)
        }
        iconButton(row, 'plus-square', 'Add as a task', async () => {
          const board = await projectBoard(this.app, p, this.plugin.index.boards(p))
          await addTask(
            this.app,
            board,
            `${i.title} ${p.github}#${i.number}${i.pull_request ? ' #review' : ''}`
          )
          new Notice(`Added “${i.title}” to ${board.basename}`)
        })
        iconButton(row, 'bot', 'Ask an agent about this', () =>
          this.plugin.askAbout(
            `${i.pull_request ? 'Pull request' : 'Issue'} ${p.github}#${i.number}: ${i.title}`,
            i.html_url,
            `${i.title}`
          )
        )
      }
      for (const c of commits) {
        const row = commitsEl.createDiv({ cls: 'sy-gh-row' })
        icon(row, 'git-commit-horizontal')
        const body = row.createDiv({ cls: 'sy-gh-body' })
        body.createEl('a', {
          text: c.commit.message.split('\n')[0],
          href: c.html_url,
          cls: 'external-link'
        })
        body.createDiv({
          cls: 'sy-muted',
          text: `${c.sha.slice(0, 7)} · ${c.author?.login ?? c.commit.author?.name ?? ''} · ${moment(c.commit.author?.date).fromNow()}`
        })
      }
    } catch (e) {
      issuesEl.createDiv({ cls: 'sy-path-bad', text: (e as Error).message })
    }
  }
}
