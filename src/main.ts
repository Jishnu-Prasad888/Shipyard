/**
 * Shipyard: project management on top of what Obsidian already has.
 *
 *   Obsidian base        Shipyard adds
 *   ──────────────       ─────────────────────────────────────────────────
 *   Notes, folders       Projects (a note + folder) with a domain pack
 *   Canvas               Maps: task cards with live chips, comm: cards that
 *                        talk to agents, semantic colours, legend
 *   Graph                Opened on the project note
 *   Daily notes          A calendar of due tasks around them
 *   Kanban files         A board view for the same Markdown format
 *   Excalidraw plugin    Domain icon libraries, colours, starter diagrams,
 *                        canvas → diagram, agents that draw
 *
 * Agents (Claude Code, Codex, Gemini) work through a local MCP server and
 * conversations that live in notes or in canvas cards (from Agent Canvas).
 */

import { EditorView, keymap } from '@codemirror/view'
import { Prec } from '@codemirror/state'
import {
  ItemView,
  MarkdownView,
  Menu,
  Notice,
  Plugin,
  TFile,
  debounce,
  editorInfoField,
  normalizePath,
  setIcon,
  type TAbstractFile,
  type WorkspaceLeaf
} from 'obsidian'
import { Decorator } from './agent/decorate'
import { renderIcon } from './agent/icons'
import {
  canvasLeaves,
  focusNode,
  mutateCanvas,
  readCanvas,
  selectedNodeIds
} from './agent/liveCanvas'
import { McpServer } from './agent/mcpServer'
import { PLACEHOLDER, parseCardChat } from './agent/cardChat'
import { ThreadController } from './agent/threads'
import { AccessModal, AskModal, PANEL_VIEW, ThreadsPanel } from './agent/ui'
import { domain } from './domains'
import { PALETTE } from './excalidraw/diagram'
import { canvasToGraph } from './excalidraw/fromCanvas'
import {
  addToDiagram,
  colorSelection,
  createDiagram,
  excalidrawInstalled,
  insertIconIntoView,
  openDrawing
} from './excalidraw/ops'
import { STARTERS } from './excalidraw/starters'
import { BLOCK_LANG, EXAMPLE, parsePermissions } from './permissions/levels'
import { drawPermissions, registerPermissionsBlock } from './permissions/view'
import {
  EDGE_KINDS,
  KINDS,
  addItems,
  applySemanticColors,
  canvasId,
  detectKind,
  getNode,
  parseCanvas,
  parseComm,
  serializeCanvas,
  type CanvasData
} from './model/canvas'
import { ProjectIndex, isBoardCache, type Project, type TaskItem } from './model/projects'
import { addTask, projectBoard } from './model/taskOps'
import { IconPickerModal, activeDrawing } from './modals/IconPicker'
import { NewProjectModal } from './modals/NewProjectModal'
import { GoogleDocModal } from './modals/GoogleDocModal'
import { ProjectSuggest } from './modals/ProjectSuggest'
import { promptText } from './modals/prompt'
import { TaskModal } from './modals/TaskModal'
import {
  MCP_NAME,
  PERMISSIONS,
  DEFAULT_AGENTS,
  defaultSettings,
  emptyPermissionArgs,
  importAgentCanvas,
  type ShipyardSettings
} from './settings'
import { ShipyardSettingTab } from './settingsTab'
import { BOARD_VIEW, BoardView } from './views/board'
import { CALENDAR_VIEW, CalendarView } from './views/calendar'
import { HOME_VIEW, HomeView } from './views/home'
import { PROJECT_VIEW, ProjectView } from './views/project'

const AGENT_CANVAS_ID = 'agent-canvas'
const KANBAN_ID = 'obsidian-kanban'

type SendTarget =
  | { kind: 'none'; reason: string }
  | { kind: 'thread'; file: TFile; delay?: number; save?: () => Promise<void> }
  | { kind: 'card'; file: TFile; nodeId: string; text: string; from: string }

export default class ShipyardPlugin extends Plugin {
  settings!: ShipyardSettings
  index!: ProjectIndex
  threads!: ThreadController
  decorator!: Decorator
  server: McpServer | null = null

  private sendActions = new WeakMap<MarkdownView, HTMLElement>()
  private boardActions = new WeakMap<MarkdownView, HTMLElement>()
  private canvasActions = new WeakMap<
    object,
    { eye: HTMLElement; gear: HTMLElement; legend: HTMLElement }
  >()
  private modDown = false
  private lastSend = 0
  /** Board files the user chose to edit as Markdown (until they open them as a board again). */
  private markdownMode = new Set<string>()
  /** Buttons added to view headers, removed again when the plugin unloads. */
  private actionEls: HTMLElement[] = []
  /** `board path#^blockid` of tasks placed on any canvas. */
  private onMaps = new Set<string>()

  private refreshPanel = debounce(
    () => {
      for (const l of this.app.workspace.getLeavesOfType(PANEL_VIEW))
        if (l.view instanceof ThreadsPanel) l.view.render()
    },
    300,
    true
  )

  async onload() {
    await this.loadSettings()
    this.index = new ProjectIndex(this.app)
    this.threads = new ThreadController(this)
    this.decorator = new Decorator(this)
    this.server = new McpServer(this)

    this.registerView(HOME_VIEW, (leaf) => new HomeView(leaf, this))
    this.registerView(PROJECT_VIEW, (leaf) => new ProjectView(leaf, this))
    this.registerView(BOARD_VIEW, (leaf) => new BoardView(leaf, this))
    this.registerView(CALENDAR_VIEW, (leaf) => new CalendarView(leaf, this))
    this.registerView(PANEL_VIEW, (leaf) => new ThreadsPanel(leaf, this))
    this.addSettingTab(new ShipyardSettingTab(this.app, this))

    this.addRibbonIcon('ship', 'Shipyard', () => void this.openHome())
    this.addRibbonIcon('messages-square', 'Agent threads', () => void this.openPanel())

    this.registerEvents()
    this.registerCommands()
    this.registerMenus()
    this.registerPostProcessors()
    registerPermissionsBlock(this, BLOCK_LANG)
    this.registerEditorExtension(
      Prec.highest(keymap.of([{ key: 'Mod-Enter', run: (v) => this.trySendAt(v.contentDOM) }]))
    )
    this.registerDomEvent(window, 'keydown', (e) => this.onKeydown(e), { capture: true })
    this.registerDomEvent(window, 'keyup', (e) => this.onKeyup(e), { capture: true })
    this.registerDomEvent(window, 'blur', () => (this.modDown = false))
    this.registerDomEvent(window, 'beforeinput', (e) => this.onBeforeInput(e as InputEvent), {
      capture: true
    })
    this.registerInterval(window.setInterval(() => this.decorator.refreshAll(), 1000))

    this.app.workspace.onLayoutReady(async () => {
      await this.migrateFromAgentCanvas()
      if (this.settings.mcpEnabled) await this.startServer()
      this.updateLeafActions()
      void this.scanMaps()
    })
  }

  async onunload() {
    for (const el of this.actionEls) el.remove()
    for (const r of this.threads.running.values()) r.handle.cancel()
    await this.server?.stop()
  }

  // ── Events ──

  private registerEvents() {
    const ws = this.app.workspace
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (!(f instanceof TFile)) return
        if (f.extension === 'canvas') {
          this.threads.scheduleScan(f)
          this.scanMapsSoon()
        }
      })
    )
    this.registerEvent(
      this.app.metadataCache.on('changed', (f) => {
        if (this.threads.isThread(f)) this.onThreadsChanged()
      })
    )
    this.registerEvent(
      this.app.vault.on('rename', (f: TAbstractFile, old: string) => {
        const map = this.settings.canvasConfig
        if (map[old]) {
          map[f.path] = map[old]
          delete map[old]
          void this.saveSettings()
        }
      })
    )
    this.registerEvent(ws.on('file-open', (file) => this.maybeOpenAsBoard(file)))
    this.registerEvent(
      ws.on('active-leaf-change', () => {
        this.updateLeafActions()
        this.refreshPanel()
      })
    )
    this.registerEvent(
      ws.on('layout-change', () => {
        this.updateLeafActions()
        this.switchBoards()
      })
    )
  }

  // ── Boards: open Kanban files in the board view ──

  private boardViewWanted(): boolean {
    const mode = this.settings.boardView
    if (mode === 'never') return false
    if (mode === 'always') return true
    return !(this.app as any).plugins?.enabledPlugins?.has?.(KANBAN_ID)
  }

  isBoard(file: TFile | null | undefined): file is TFile {
    return (
      !!file && file.extension === 'md' && isBoardCache(this.app.metadataCache.getFileCache(file))
    )
  }

  private maybeOpenAsBoard(file: TFile | null) {
    if (!this.isBoard(file)) return
    window.setTimeout(() => this.switchBoards(), 30)
  }

  /** Shows board files that are open as Markdown in the board view instead. */
  private switchBoards() {
    if (!this.boardViewWanted()) return
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const file = (leaf.view as MarkdownView).file
      if (!this.isBoard(file) || this.markdownMode.has(file.path)) continue
      const active = this.app.workspace.getMostRecentLeaf() === leaf
      void leaf.setViewState({ type: BOARD_VIEW, state: { file: file.path }, active })
    }
  }

  async openAsBoard(file: TFile, leaf?: WorkspaceLeaf) {
    this.markdownMode.delete(file.path)
    const l = leaf ?? this.app.workspace.getLeaf(false)
    await l.setViewState({ type: BOARD_VIEW, state: { file: file.path }, active: true })
  }

  async openAsMarkdown(leaf: WorkspaceLeaf, file: TFile | null) {
    if (!file) return
    this.markdownMode.add(file.path)
    await leaf.setViewState({
      type: 'markdown',
      state: { file: file.path, mode: 'source' },
      active: true
    })
  }

  refreshViews() {
    for (const l of this.app.workspace.getLeavesOfType(BOARD_VIEW))
      void (l.view as BoardView).draw()
    for (const l of this.app.workspace.getLeavesOfType(PROJECT_VIEW))
      void (l.view as ProjectView).render(false)
  }

  // ── Opening things ──

  private async reveal(
    type: string,
    state: Record<string, unknown> = {},
    where: 'tab' | 'right' = 'tab',
    match?: (v: any) => boolean
  ) {
    const ws = this.app.workspace
    let leaf = ws.getLeavesOfType(type).find((l) => !match || match(l.view))
    if (!leaf) {
      leaf = where === 'right' ? (ws.getRightLeaf(false) ?? ws.getLeaf('tab')) : ws.getLeaf('tab')
      await leaf.setViewState({ type, state, active: true })
    } else if (Object.keys(state).length) await leaf.setViewState({ type, state, active: true })
    ws.revealLeaf(leaf)
    return leaf
  }

  openHome() {
    return this.reveal(HOME_VIEW)
  }

  openProject(path: string, tab?: string) {
    return this.reveal(
      PROJECT_VIEW,
      { path, ...(tab ? { tab } : {}) },
      'tab',
      (v) => v.getState?.().path === path
    )
  }

  openCalendar(project?: string) {
    return this.reveal(
      CALENDAR_VIEW,
      { project: project ?? '' },
      'tab',
      (v) => (v.getState?.().project ?? '') === (project ?? '')
    )
  }

  async openPanel() {
    await this.reveal(PANEL_VIEW, {}, 'right')
  }

  openTask(t: TaskItem) {
    const f = this.index.file(t.path)
    if (!f) return
    if (t.source === 'board') new TaskModal(this, f, t.lane!, t.card!).open()
    else void this.app.workspace.getLeaf(false).openFile(f, { eState: { line: t.line } })
  }

  /** The project's map (its first canvas), made when there is none. */
  async projectMap(p: Project, createNew = false): Promise<TFile> {
    const existing = this.index.canvases(p)
    if (existing.length && !createNew)
      return existing.find((f) => f.basename === 'Map') ?? existing[0]
    const folder = p.folder || ''
    let path = normalizePath(
      `${folder ? folder + '/' : ''}${createNew && existing.length ? 'Map 2' : 'Map'}.canvas`
    )
    for (let i = 3; this.app.vault.getAbstractFileByPath(path); i++)
      path = normalizePath(`${folder ? folder + '/' : ''}Map ${i}.canvas`)
    const data: CanvasData = {
      nodes: [
        {
          id: canvasId(),
          type: 'file',
          file: p.path,
          x: 0,
          y: 0,
          width: 440,
          height: 400,
          color: p.color
        }
      ],
      edges: []
    }
    return this.app.vault.create(path, serializeCanvas(data))
  }

  async openMap(p: Project, createNew = false) {
    const f = await this.projectMap(p, createNew)
    await this.app.workspace.getLeaf('tab').openFile(f)
  }

  /** Obsidian's local graph, centred on the project note. */
  async openGraph(p: Project) {
    const leaf = this.app.workspace.getLeaf('tab')
    await leaf.openFile(p.file)
    const ok = (this.app as any).commands?.executeCommandById?.('graph:open-local')
    if (!ok) new Notice('Turn on the core “Graph view” plugin to see the project graph.')
  }

  /** Whether a board task is on any canvas (for the map chip on cards). */
  isOnMap(boardPath: string, blockId: string) {
    return this.onMaps.has(`${boardPath}#^${blockId}`)
  }

  private scanMapsSoon = debounce(() => void this.scanMaps(), 1500, true)

  private async scanMaps() {
    const next = new Set<string>()
    for (const f of this.app.vault.getFiles().filter((x) => x.extension === 'canvas')) {
      try {
        const d = parseCanvas(await this.app.vault.cachedRead(f))
        for (const n of d.nodes)
          if (n.type === 'file' && n.file && n.subpath?.startsWith('#^'))
            next.add(`${n.file}${n.subpath}`)
      } catch {
        /* ignore broken canvases */
      }
    }
    this.onMaps = next
  }

  /** Puts a file (or one board card) on its project's map and shows it there. */
  async putOnMap(file: TFile, subpath?: string, canvas?: TFile | null) {
    const p = this.index.projectOf(file.path)
    let target = canvas ?? null
    if (!target) {
      if (!p) return void new Notice('This file is not in a project, so it has no map.')
      target = await this.projectMap(p)
    }
    const id = (await mutateCanvas(this.app, target, (d) => {
      const existing = d.nodes.find(
        (n) => n.type === 'file' && n.file === file.path && (n.subpath ?? '') === (subpath ?? '')
      )
      if (existing) return existing.id
      const near = d.nodes.find((n) => n.type === 'file' && n.file === file.path)?.id
      return addItems(d, [{ ref: 'n', type: 'file', file: file.path, subpath, near }]).ids.n
    })) as string
    this.onMaps.add(`${file.path}${subpath ?? ''}`)
    await focusNode(this.app, target, id)
  }

  editAccess(path: string) {
    new AccessModal(this.app, this, path).open()
  }

  fileMenu(e: MouseEvent, f: TFile) {
    const m = new Menu()
    m.addItem((i) =>
      i
        .setTitle('Open in new tab')
        .setIcon('file-plus')
        .onClick(() => void this.app.workspace.getLeaf('tab').openFile(f))
    )
    m.addItem((i) =>
      i
        .setTitle('Put on project map')
        .setIcon('layout-dashboard')
        .onClick(() => void this.putOnMap(f))
    )
    m.addItem((i) =>
      i
        .setTitle('Ask an agent about it')
        .setIcon('bot')
        .onClick(() => this.askAbout(`Ask an agent about ${f.basename}`, f.path, f.basename))
    )
    m.showAtMouseEvent(e)
  }

  // ── Asking agents (the Agent Canvas workflow, from anywhere) ──

  askAgent() {
    const view = this.app.workspace.getMostRecentLeaf()?.view as any
    const file: TFile | undefined = view?.file
    if (view?.canvas && file?.extension === 'canvas') {
      const ids = selectedNodeIds(view.canvas)
      new AskModal(
        this.app,
        this,
        ids.length
          ? `Ask an agent about ${ids.length} selected card${ids.length > 1 ? 's' : ''}`
          : 'Ask an agent about this map',
        (text, agentId) => {
          void this.threads.createThread(file, { text, agentId, contextIds: ids })
        }
      ).open()
      return
    }
    if (file) return this.askAbout(`Ask an agent about ${file.basename}`, file.path, undefined)
    new ProjectSuggest(this, (p) => this.askAboutProject(p)).open()
  }

  askAbout(heading: string, about: string, title?: string, canvas?: TFile | null, initial = '') {
    new AskModal(
      this.app,
      this,
      heading,
      (text, agentId) => {
        void this.threads
          .startThread({
            text,
            agentId,
            about,
            title: title
              ? `${title.slice(0, 50)} – ${text.split('\n')[0].slice(0, 30)}`
              : undefined,
            canvas
          })
          .then(
            (f) =>
              new Notice(
                `Asked ${this.threads.agentName(agentId)} — the reply will appear in “${f.basename}”.`
              )
          )
      },
      initial
    ).open()
  }

  askAboutTask(file: TFile, title: string, canvas: TFile | null, blockId?: string | null) {
    this.askAbout(
      `Ask an agent about “${title}”`,
      blockId ? `${file.path}#^${blockId}` : file.path,
      title,
      canvas
    )
  }

  askAboutProject(p: Project) {
    this.askAbout(`Ask an agent about ${p.name}`, p.path, p.name)
  }

  askAboutCode(p: Project, path: string) {
    this.askAbout(
      `Ask an agent about ${path}`,
      p.path,
      path.split('/').pop(),
      null,
      `About \`${path}\` in the code folder:\n`
    )
  }

  async setCardAgent(canvasFile: TFile, nodeId: string, agentId: string) {
    await mutateCanvas(this.app, canvasFile, (d) => {
      const n = getNode(d, nodeId)
      if (!n || n.type !== 'text' || !n.text) return false
      n.text = n.text.replace(/^(\s*)comm(?:@[\w-]+|\([\w-]+\))?\s*:/i, `$1comm@${agentId}:`)
      return true
    })
    const key = this.threads.cardKey(canvasFile.path, nodeId)
    const st = this.settings.cardChats[key]
    if (st && st.agent !== agentId) {
      this.settings.cardChats[key] = { ...st, agent: agentId, session: undefined }
      await this.saveSettings()
    }
    this.decorator.refreshAll(true)
  }

  // ── Diagrams ──

  async newDiagram(p?: Project) {
    if (!excalidrawInstalled(this.app))
      return void new Notice('Install and enable the Excalidraw plugin to make diagrams.')
    const project = p ?? this.index.projectOf(this.app.workspace.getActiveFile()?.path ?? '')
    const name = await promptText(this.app, `New diagram${project ? ` in ${project.name}` : ''}`, {
      placeholder: 'Diagram name',
      cta: 'Create'
    })
    if (!name) return
    const starter = STARTERS[domain(project?.domain).id]
    const useStarter = !!project && !this.index.diagrams(project).length
    const folder = project?.folder ? `${project.folder}/Diagrams` : 'Diagrams'
    const { file } = await createDiagram(
      this.app,
      folder,
      name,
      useStarter ? starter.nodes : [],
      useStarter ? starter.edges : [],
      starter.layout
    )
    await openDrawing(this.app, file)
  }

  pickIcon(p?: Project) {
    if (!excalidrawInstalled(this.app))
      return void new Notice('Install and enable the Excalidraw plugin to use icons.')
    const drawing = activeDrawing(this)
    const project =
      p ?? this.index.projectOf(drawing?.path ?? this.app.workspace.getActiveFile()?.path ?? '')
    new IconPickerModal(
      this,
      async (c) => {
        const node = { icon: c.icon.id, label: c.label, color: c.color, filled: c.filled }
        if (drawing && (await insertIconIntoView(this.app, drawing, node))) return
        // No drawing open: add to the project's newest diagram, or start one.
        const list = project
          ? this.index.diagrams(project).sort((a, b) => b.stat.mtime - a.stat.mtime)
          : []
        if (list[0]) {
          await addToDiagram(this.app, list[0], [node], [])
          await openDrawing(this.app, list[0])
        } else {
          const folder = project?.folder ? `${project.folder}/Diagrams` : 'Diagrams'
          const { file } = await createDiagram(
            this.app,
            folder,
            project ? `${project.name} diagram` : 'Diagram',
            [node],
            []
          )
          await openDrawing(this.app, file)
        }
      },
      project?.domain
    ).open()
  }

  private colourMenu(e?: MouseEvent) {
    const m = new Menu()
    for (const [id, c] of Object.entries(PALETTE))
      m.addItem((i) =>
        i
          .setTitle(c.label)
          .setIcon('circle')
          .onClick(() => {
            if (!colorSelection(this.app, c.stroke, c.fill))
              new Notice('Select something in an Excalidraw drawing first.')
          })
          .setSection(id === 'black' ? 'a' : 'b')
      )
    if (e) m.showAtMouseEvent(e)
    else m.showAtPosition({ x: window.innerWidth / 2, y: window.innerHeight / 3 })
  }

  /** Draws the selected canvas cards (or the whole canvas) as an Excalidraw diagram. */
  async canvasToDiagram(file: TFile, canvas?: any) {
    if (!excalidrawInstalled(this.app))
      return void new Notice('Install and enable the Excalidraw plugin first.')
    const d = await readCanvas(this.app, file)
    const ids = canvas ? selectedNodeIds(canvas) : []
    const { nodes, edges } = canvasToGraph(d, ids.length ? new Set(ids) : undefined)
    if (!nodes.length) return void new Notice('Nothing to draw.')
    const p = this.index.projectOf(file.path)
    const folder = p?.folder ? `${p.folder}/Diagrams` : 'Diagrams'
    const { file: out } = await createDiagram(
      this.app,
      folder,
      `${file.basename} diagram`,
      nodes,
      edges
    )
    await mutateCanvas(this.app, file, (data) => {
      const anchor = ids[0]
      const r = addItems(data, [{ ref: 'd', type: 'file', file: out.path, near: anchor }])
      return r.ids.d
    })
    await openDrawing(this.app, out)
  }

  /** Turns a text card on a canvas into a board task, shown in its place. */
  async cardToTask(file: TFile, nodeId: string) {
    const d = await readCanvas(this.app, file)
    const n = getNode(d, nodeId)
    if (!n || n.type !== 'text' || !n.text?.trim()) return
    if (parseComm(n.text)) return void new Notice('That is a message to an agent, not a task.')
    const go = async (p: Project) => {
      const lines = n.text!.split('\n').filter((l) => l.trim())
      const title = lines[0]
        .replace(/^\s*(todo|doing|done|plan|idea|risk|question)\s*:\s*/i, '')
        .replace(/[*_#]/g, '')
        .trim()
      const kind = detectKind(n.text)?.kind
      const board = await projectBoard(this.app, p, this.index.boards(p))
      const lanes = (await this.index.board(board)).lanes
      const lane =
        kind === 'doing' ? Math.min(1, lanes.length - 1) : kind === 'done' ? lanes.length - 1 : 0
      const added = await addTask(this.app, board, title, { lane, withBlockId: true })
      if (!added?.id) return
      if (lines.length > 1) {
        const { editBoard } = await import('./model/taskOps')
        const { updateCard } = await import('./model/kanban')
        await editBoard(this.app, board, (b) =>
          updateCard(b, added, { body: lines.slice(1).map((l) => l.replace(/^\s*/, '')) })
        )
      }
      await mutateCanvas(this.app, file, (data) => {
        const node = getNode(data, nodeId)
        if (!node) return false
        for (const k of Object.keys(node))
          if (!['id', 'x', 'y', 'color'].includes(k)) delete (node as any)[k]
        Object.assign(node, {
          type: 'file',
          file: board.path,
          subpath: `#^${added.id}`,
          width: 320,
          height: 120
        })
        return true
      })
      this.onMaps.add(`${board.path}#^${added.id}`)
      new Notice(`Added “${title}” to ${p.name}’s board.`)
    }
    const p = this.index.projectOf(file.path)
    if (p) await go(p)
    else new ProjectSuggest(this, (x) => void go(x)).open()
  }

  // ── Commands ──

  private registerCommands() {
    const activeCanvas = (): { file: TFile; canvas: any } | null => {
      const v = this.app.workspace.getMostRecentLeaf()?.view as any
      return v?.canvas && v.file instanceof TFile && v.file.extension === 'canvas'
        ? { file: v.file, canvas: v.canvas }
        : null
    }
    const activeProject = () => this.index.projectOf(this.app.workspace.getActiveFile()?.path ?? '')

    this.addCommand({
      id: 'open-home',
      name: 'Open Shipyard',
      callback: () => void this.openHome()
    })
    this.addCommand({
      id: 'new-project',
      name: 'New project',
      callback: () => new NewProjectModal(this).open()
    })
    this.addCommand({
      id: 'open-project',
      name: 'Open project…',
      callback: () => new ProjectSuggest(this, (p) => void this.openProject(p.path)).open()
    })
    this.addCommand({
      id: 'open-this-project',
      name: 'Open the project of this file',
      checkCallback: (checking) => {
        const p = activeProject()
        if (!p) return false
        if (!checking) void this.openProject(p.path)
        return true
      }
    })
    this.addCommand({
      id: 'open-calendar',
      name: 'Open calendar',
      callback: () => void this.openCalendar()
    })
    this.addCommand({
      id: 'add-task',
      name: 'Add a task…',
      callback: async () => {
        const go = async (p: Project) => {
          const text = await promptText(this.app, `New task in ${p.name}`, {
            placeholder: 'What needs doing? #tag @{2026-12-31}'
          })
          if (!text) return
          await addTask(this.app, await projectBoard(this.app, p, this.index.boards(p)), text)
          new Notice(`Added to ${p.name}`)
        }
        const p = activeProject()
        if (p) await go(p)
        else new ProjectSuggest(this, (x) => void go(x)).open()
      }
    })
    this.addCommand({
      id: 'toggle-board-view',
      name: 'Switch between board and Markdown',
      checkCallback: (checking) => {
        const leaf = this.app.workspace.getMostRecentLeaf()
        const v = leaf?.view
        if (v instanceof BoardView && v.file) {
          if (!checking) void this.openAsMarkdown(leaf!, v.file)
          return true
        }
        if (v instanceof MarkdownView && this.isBoard(v.file)) {
          if (!checking) void this.openAsBoard(v.file!, leaf!)
          return true
        }
        return false
      }
    })
    this.addCommand({
      id: 'open-map',
      name: 'Open project map',
      checkCallback: (checking) => {
        const p = activeProject()
        if (!p) return false
        if (!checking) void this.openMap(p)
        return true
      }
    })
    this.addCommand({
      id: 'open-graph',
      name: 'Open project graph',
      checkCallback: (checking) => {
        const p = activeProject()
        if (!p) return false
        if (!checking) void this.openGraph(p)
        return true
      }
    })
    this.addCommand({
      id: 'import-google-doc',
      name: 'Link or import a Google Doc',
      callback: () => new GoogleDocModal(this, activeProject()).open()
    })

    // Diagrams
    this.addCommand({
      id: 'new-diagram',
      name: 'New Excalidraw diagram',
      callback: () => void this.newDiagram()
    })
    this.addCommand({
      id: 'insert-icon',
      name: 'Insert icon into diagram',
      callback: () => this.pickIcon()
    })
    this.addCommand({
      id: 'colour-selection',
      name: 'Colour selected diagram elements',
      checkCallback: (checking) => {
        if (!activeDrawing(this)) return false
        if (!checking) this.colourMenu()
        return true
      }
    })
    this.addCommand({
      id: 'insert-permission-levels',
      name: 'Insert permission levels (nested rings)',
      editorCallback: (editor) => {
        editor.replaceSelection(`\`\`\`${BLOCK_LANG}\n${EXAMPLE}\n\`\`\`\n`)
      }
    })
    this.addCommand({
      id: 'draw-permission-levels',
      name: 'Draw the permission levels in this note as an Excalidraw diagram',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile()
        if (!f || f.extension !== 'md' || !excalidrawInstalled(this.app)) return false
        if (!checking)
          void this.app.vault.cachedRead(f).then((text) => {
            const m = new RegExp('```' + BLOCK_LANG + '\\n([\\s\\S]*?)\\n```').exec(text)
            if (!m)
              return void new Notice(
                `No ${BLOCK_LANG} block in this note. Use “Insert permission levels” first.`
              )
            void drawPermissions(this, parsePermissions(m[1]), f.path)
          })
        return true
      }
    })
    this.addCommand({
      id: 'canvas-to-diagram',
      name: 'Draw this map (or the selected cards) as a diagram',
      checkCallback: (checking) => {
        const c = activeCanvas()
        if (!c) return false
        if (!checking) void this.canvasToDiagram(c.file, c.canvas)
        return true
      }
    })

    // Agents
    this.addCommand({ id: 'ask-agent', name: 'Ask an agent…', callback: () => this.askAgent() })
    this.addCommand({
      id: 'send-message',
      name: 'Send message to agent (from the comm: card or thread note you are typing in)',
      hotkeys: [{ modifiers: ['Mod'], key: 'Enter' }],
      checkCallback: (checking) => {
        const el = document.activeElement as HTMLElement | null
        if (!el || this.resolveSendTarget(el).kind === 'none') return false
        if (!checking) this.trySendAt(el)
        return true
      }
    })
    const threadCmd = (
      id: string,
      name: string,
      run: (f: TFile) => void,
      cond: (f: TFile) => boolean = (f) => this.threads.isThread(f)
    ) =>
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          const f = this.app.workspace.getActiveFile()
          if (!f || !cond(f)) return false
          if (!checking) run(f)
          return true
        }
      })
    threadCmd('send-reply', 'Send reply to agent', (f) => void this.threads.sendReply(f))
    threadCmd(
      'stop-agent',
      'Stop the agent working on this thread',
      (f) => this.threads.stop(f),
      (f) => this.threads.running.has(f.path)
    )
    threadCmd('resolve-thread', 'Resolve this thread', (f) => void this.threads.resolve(f))
    this.addCommand({
      id: 'open-panel',
      name: 'Open agent threads panel',
      callback: () => void this.openPanel()
    })
    this.addCommand({
      id: 'toggle-conversation-cards',
      name: 'Show or hide conversation cards',
      callback: () =>
        void this.setHideThreads(this.settings.hideThreads === 'none' ? 'all' : 'none')
    })
    this.addCommand({
      id: 'hide-resolved-conversation-cards',
      name: 'Hide resolved conversation cards',
      callback: () => void this.setHideThreads('resolved')
    })
    this.addCommand({
      id: 'copy-mcp-setup',
      name: 'Copy MCP setup command for terminal agents',
      callback: () => this.copyMcpSetup()
    })
    this.addCommand({
      id: 'agent-access',
      name: 'Agent access for this map or project',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile()
        const path = f?.extension === 'canvas' ? f.path : activeProject()?.path
        if (!path) return false
        if (!checking) this.editAccess(path)
        return true
      }
    })
    this.addCommand({
      id: 'apply-colors',
      name: 'Apply semantic colours to this map',
      checkCallback: (checking) => {
        const c = activeCanvas()
        if (!c) return false
        if (!checking)
          void mutateCanvas(this.app, c.file, (d) => applySemanticColors(d)).then(
            (n) => new Notice(`Coloured ${n} items`)
          )
        return true
      }
    })
    this.addCommand({
      id: 'insert-legend',
      name: 'Insert colour legend into this map',
      checkCallback: (checking) => {
        const c = activeCanvas()
        if (!c) return false
        if (!checking) void this.insertLegend(c.file)
        return true
      }
    })
    this.addCommand({
      id: 'card-to-task',
      name: 'Turn the selected map card into a task',
      checkCallback: (checking) => {
        const c = activeCanvas()
        const ids = c ? selectedNodeIds(c.canvas) : []
        if (!c || ids.length !== 1) return false
        if (!checking) void this.cardToTask(c.file, ids[0])
        return true
      }
    })
  }

  // ── Menus on files, canvas cards and Excalidraw ──

  private registerMenus() {
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (!(file instanceof TFile)) return
        const p = this.index.projectOf(file.path)
        if (this.isBoard(file))
          menu.addItem((i) =>
            i
              .setTitle('Open as board')
              .setIcon('square-kanban')
              .setSection('open')
              .onClick(() => void this.openAsBoard(file))
          )
        if (
          file.extension === 'md' &&
          this.app.metadataCache.getFileCache(file)?.frontmatter?.shipyard === 'project'
        )
          menu.addItem((i) =>
            i
              .setTitle('Open project')
              .setIcon('folder-kanban')
              .setSection('open')
              .onClick(() => void this.openProject(file.path))
          )
        if (p && file.path !== p.path)
          menu.addItem((i) =>
            i
              .setTitle('Put on project map')
              .setIcon('layout-dashboard')
              .onClick(() => void this.putOnMap(file))
          )
        menu.addItem((i) =>
          i
            .setTitle('Ask an agent about it')
            .setIcon('bot')
            .onClick(() =>
              this.askAbout(`Ask an agent about ${file.basename}`, file.path, file.basename)
            )
        )
        if (file.extension === 'canvas')
          menu.addItem((i) =>
            i
              .setTitle('Draw as diagram')
              .setIcon('pen-tool')
              .onClick(() => void this.canvasToDiagram(file))
          )
      })
    )
    const ws = this.app.workspace as any
    this.registerEvent(
      ws.on('canvas:node-menu', (menu: Menu, node: any) => {
        const canvas = node?.canvas
        const file: TFile | undefined = canvas?.view?.file
        if (!file) return
        const data = node.getData?.() ?? {}
        menu.addItem((i) =>
          i
            .setTitle('Ask an agent about this')
            .setIcon('bot')
            .setSection('shipyard')
            .onClick(() =>
              new AskModal(
                this.app,
                this,
                'Ask an agent about this card',
                (text, agentId) =>
                  void this.threads.createThread(file, { text, agentId, contextIds: [data.id] })
              ).open()
            )
        )
        if (data.type === 'text' && !parseComm(data.text))
          menu.addItem((i) =>
            i
              .setTitle('Turn into a task')
              .setIcon('square-check')
              .setSection('shipyard')
              .onClick(() => void this.cardToTask(file, data.id))
          )
        if (data.type === 'file' && data.file?.endsWith('.excalidraw.md'))
          menu.addItem((i) =>
            i
              .setTitle('Open diagram')
              .setIcon('pen-tool')
              .setSection('shipyard')
              .onClick(() => {
                const f = this.index.file(data.file)
                if (f) void this.app.workspace.getLeaf('tab').openFile(f)
              })
          )
      })
    )
    this.registerEvent(
      ws.on('canvas:selection-menu', (menu: Menu, canvas: any) => {
        const file: TFile | undefined = canvas?.view?.file
        if (!file) return
        const ids = selectedNodeIds(canvas)
        if (!ids.length) return
        menu.addItem((i) =>
          i
            .setTitle(`Ask an agent about ${ids.length} cards`)
            .setIcon('bot')
            .setSection('shipyard')
            .onClick(() =>
              new AskModal(
                this.app,
                this,
                `Ask an agent about ${ids.length} cards`,
                (text, agentId) =>
                  void this.threads.createThread(file, { text, agentId, contextIds: ids })
              ).open()
            )
        )
        menu.addItem((i) =>
          i
            .setTitle('Draw as diagram')
            .setIcon('pen-tool')
            .setSection('shipyard')
            .onClick(() => void this.canvasToDiagram(file, canvas))
        )
      })
    )
  }

  private registerPostProcessors() {
    this.registerMarkdownPostProcessor((el) => {
      el.querySelectorAll<HTMLElement>('.callout[data-callout="agent"]').forEach((c) => {
        const ic = c.querySelector<HTMLElement>('.callout-icon')
        if (ic) renderIcon(ic, this.threads.agent(c.dataset.calloutMetadata).icon)
      })
    })
    this.registerMarkdownPostProcessor((el, ctx) => {
      if (!ctx.sourcePath?.endsWith('.canvas')) return
      this.renderChatLines(el)
    })
  }

  private async insertLegend(f: TFile) {
    await mutateCanvas(this.app, f, (d) => {
      const xs = d.nodes.map((n) => n.x + n.width)
      const x0 = (xs.length ? Math.max(...xs) : 0) + 200
      const y0 = d.nodes.length ? Math.min(...d.nodes.map((n) => n.y)) : 0
      const edgeKinds = EDGE_KINDS.filter((e) => e.color)
      const rows = Math.max(KINDS.length, edgeKinds.length)
      const h = 80 + rows * 80 + 140
      addItems(
        d,
        [
          { type: 'group', label: 'Legend', x: x0, y: y0, width: 800, height: h },
          ...KINDS.map((k, i) => ({
            ref: `k${i}`,
            text: `${k.prefixes[0]}: ${k.description}`,
            color: k.color || undefined,
            x: x0 + 40,
            y: y0 + 60 + i * 80,
            width: 320,
            height: 60
          })),
          ...edgeKinds.map((e, i) => ({
            ref: `e${i}`,
            text: `“${e.words[0]}” edges`,
            x: x0 + 580,
            y: y0 + 60 + i * 80,
            width: 180,
            height: 60
          })),
          {
            text: 'comm: write a card like this, connect it to cards or notes for context, then press ✉ above it to talk to an agent (comm@codex: picks the agent)',
            x: x0 + 40,
            y: y0 + h - 120,
            width: 720,
            height: 80
          }
        ],
        edgeKinds.map((e, i) => ({
          from: `k${i}`,
          to: `e${i}`,
          label: e.words[0],
          color: e.color,
          fromSide: 'right' as const,
          toSide: 'left' as const
        }))
      )
      return true
    })
  }

  // ── Chat lines inside comm: cards ──

  private renderChatLines(root: HTMLElement) {
    const match = this.threads.lineMatcher()
    root.querySelectorAll('p, li').forEach((p) => {
      const kids = Array.from(p.childNodes)
      kids.forEach((node, i) => {
        if (node.nodeType !== Node.TEXT_NODE) return
        const prev = kids[i - 1]
        if (prev && prev.nodeName !== 'BR') return
        const raw = node.textContent ?? ''
        const lead = raw.length - raw.trimStart().length
        const m = match(raw.slice(lead))
        if (!m) return
        const agent = this.threads.agent(m.agent)
        const line = createSpan({ cls: 'sy-chat-line' })
        p.insertBefore(line, node)
        let cur: ChildNode | null = node
        while (cur && cur.nodeName !== 'BR') {
          const next: ChildNode | null = cur.nextSibling
          line.appendChild(cur)
          cur = next
        }
        node.textContent = raw.slice(lead + m.prefixLength)
        const who = createSpan({ cls: 'sy-chat-who', attr: { 'aria-label': agent.name } })
        if (agent.emoji) who.createSpan({ cls: 'sy-chat-emoji', text: agent.emoji })
        else renderIcon(who.createSpan({ cls: 'sy-logo' }), agent.icon)
        who.createSpan({ cls: 'sy-chat-colon', text: ':' })
        line.prepend(who)
        if ((node.textContent ?? '').startsWith('⏳')) {
          node.textContent = ''
          const dots = line.createSpan({ cls: 'sy-typing', attr: { 'aria-label': PLACEHOLDER } })
          for (let k = 0; k < 3; k++) dots.createSpan()
        }
      })
    })
  }

  // ── Ctrl/Cmd+Enter sends ──

  private isEnter(e: KeyboardEvent) {
    return e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.keyCode === 13
  }

  private sendFromTarget(target: EventTarget | null) {
    const el =
      target instanceof HTMLElement ? target : ((target as Node | null)?.parentElement ?? null)
    return !!el && this.trySendAt(el)
  }

  private onKeydown(e: KeyboardEvent) {
    if (e.key === 'Control' || e.key === 'Meta') this.modDown = true
    if (!this.isEnter(e) || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
    if (this.sendFromTarget(e.target)) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }

  private onKeyup(e: KeyboardEvent) {
    if (e.key === 'Control' || e.key === 'Meta' || !(e.ctrlKey || e.metaKey)) this.modDown = false
  }

  /** With an input method active, Enter can arrive only as a "new line" input event. */
  private onBeforeInput(e: InputEvent) {
    if (!this.modDown || (e.inputType !== 'insertParagraph' && e.inputType !== 'insertLineBreak'))
      return
    if (this.sendFromTarget(e.target)) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }

  private canvasNodeFor(el: HTMLElement): { file: TFile; node: any; how: string } | null {
    const all = (nodes: any): any[] =>
      !nodes
        ? []
        : nodes instanceof Map
          ? Array.from(nodes.values())
          : Array.isArray(nodes)
            ? nodes
            : Object.values(nodes)
    const views = canvasLeaves(this.app)
      .map((l) => l.view as any)
      .filter((v) => v?.canvas && v.file instanceof TFile)
    const nodeDom = el.closest('.canvas-node')
    for (const v of views)
      for (const node of all(v.canvas.nodes)) {
        const ne = node?.nodeEl
        if (ne && (ne === nodeDom || ne.contains(el)))
          return { file: v.file, node, how: 'card element' }
      }
    for (const v of views) {
      if (!v.containerEl?.contains(el)) continue
      const n = all(v.canvas.nodes).find((x) => x?.isEditing)
      if (n) return { file: v.file, node: n, how: 'editing card in this canvas' }
    }
    const active = this.app.workspace.getActiveViewOfType(ItemView) as any
    if (active?.canvas && active.file instanceof TFile) {
      const n = all(active.canvas.nodes).find((x) => x?.isEditing)
      if (n) return { file: active.file, node: n, how: 'editing card in active canvas' }
    }
    return null
  }

  private resolveSendTarget(el: HTMLElement): SendTarget {
    const cmEl = el.closest('.cm-editor') as HTMLElement | null
    let view: EditorView | null = null
    try {
      view = cmEl ? EditorView.findFromDOM(cmEl) : null
    } catch {
      view = null
    }
    const hit = this.canvasNodeFor(el)
    if (!hit && el.closest('.canvas-node'))
      return { kind: 'none', reason: 'card not found in any open canvas view' }
    if (hit) {
      const data = hit.node.getData?.() ?? {}
      if (data.type === 'file') {
        const f = this.index.file(data.file ?? '')
        if (f && this.threads.isThread(f)) return { kind: 'thread', file: f, delay: 600 }
        return { kind: 'none', reason: `file card that isn't a thread (${data.file})` }
      }
      let child: string | undefined
      try {
        child = hit.node.child?.editor?.getValue?.()
      } catch {
        child = undefined
      }
      const candidates = [
        { from: 'editor', text: view?.state.doc.toString() },
        { from: 'node editor', text: child },
        { from: 'node.text', text: hit.node.text },
        { from: 'node data', text: data.text },
        {
          from: 'dom',
          text: (
            (cmEl?.querySelector('.cm-content') ?? el.closest('.cm-content')) as HTMLElement | null
          )?.innerText
        }
      ]
      const found = candidates.find((c) => typeof c.text === 'string' && parseComm(c.text))
      if (!found) return { kind: 'none', reason: `card ${hit.node.id} doesn't start with comm:` }
      return {
        kind: 'card',
        file: hit.file,
        nodeId: hit.node.id,
        text: found.text!,
        from: `${found.from}, via ${hit.how}`
      }
    }
    const md = this.app.workspace.getActiveViewOfType(MarkdownView)
    const info = view?.state.field(editorInfoField, false)
    const file = info?.file ?? (md && md.containerEl.contains(el) ? md.file : null)
    if (file && this.threads.isThread(file))
      return { kind: 'thread', file, save: md && md.file === file ? () => md.save() : undefined }
    return { kind: 'none', reason: 'not a comm: card or thread note' }
  }

  private trySendAt(el: HTMLElement): boolean {
    const t = this.resolveSendTarget(el)
    if (t.kind === 'none') return false
    if (Date.now() - this.lastSend < 400) return true
    this.lastSend = Date.now()
    if (t.kind === 'thread') {
      const file = t.file
      if (t.save) void t.save().then(() => this.threads.sendReply(file))
      else window.setTimeout(() => void this.threads.sendReply(file), t.delay ?? 0)
      return true
    }
    if (this.settings.chatMode === 'card') {
      const chat = parseCardChat(t.text, this.threads.lineMatcher())
      if (chat?.busy) new Notice("Still waiting for the agent's reply…")
      else void this.threads.sendCardChat(t.file, t.nodeId, t.text)
    } else this.threads.sendCommNow(t.file, t.nodeId)
    return true
  }

  // ── Buttons in view headers ──

  async setHideThreads(mode: ShipyardSettings['hideThreads']) {
    this.settings.hideThreads = mode
    await this.saveSettings()
    this.decorator.refreshAll(true)
    this.updateLeafActions()
    new Notice(
      {
        none: 'Showing all conversation cards',
        resolved: 'Hiding resolved conversation cards',
        all: 'Hiding all conversation cards'
      }[mode]
    )
  }

  private updateLeafActions() {
    const mode = this.settings.hideThreads
    for (const leaf of canvasLeaves(this.app)) {
      const view = leaf.view as any
      if (typeof view.addAction !== 'function') continue
      let acts = this.canvasActions.get(view)
      if (!acts || !acts.eye.isConnected) {
        const eye = view.addAction('eye', 'Conversation cards', (evt: MouseEvent) => {
          const menu = new Menu()
          const item = (m: ShipyardSettings['hideThreads'], title: string, ic: string) =>
            menu.addItem((i) =>
              i
                .setTitle(title)
                .setIcon(ic)
                .setChecked(this.settings.hideThreads === m)
                .onClick(() => void this.setHideThreads(m))
            )
          item('none', 'Show conversation cards', 'eye')
          item('resolved', 'Hide resolved conversations', 'eye-off')
          item('all', 'Hide all conversation cards', 'eye-off')
          menu.showAtMouseEvent(evt)
        })
        const gear = view.addAction('folder-cog', 'Agent access for this map', () => {
          if (view.file instanceof TFile) this.editAccess(view.file.path)
        })
        const legend = view.addAction('ship', 'Shipyard', (evt: MouseEvent) => {
          const f: TFile = view.file
          const menu = new Menu()
          const p = this.index.projectOf(f.path)
          if (p)
            menu.addItem((i) =>
              i
                .setTitle(`Open ${p.name}`)
                .setIcon(p.icon)
                .onClick(() => void this.openProject(p.path))
            )
          menu.addItem((i) =>
            i
              .setTitle('Ask an agent')
              .setIcon('bot')
              .onClick(() => this.askAgent())
          )
          menu.addItem((i) =>
            i
              .setTitle('Draw as diagram')
              .setIcon('pen-tool')
              .onClick(() => void this.canvasToDiagram(f, view.canvas))
          )
          menu.addItem((i) =>
            i
              .setTitle('Apply semantic colours')
              .setIcon('palette')
              .onClick(() => void mutateCanvas(this.app, f, (d) => applySemanticColors(d)))
          )
          menu.addItem((i) =>
            i
              .setTitle('Insert colour legend')
              .setIcon('list')
              .onClick(() => void this.insertLegend(f))
          )
          menu.showAtMouseEvent(evt)
        })
        acts = { eye, gear, legend }
        this.actionEls.push(eye, gear, legend)
        this.canvasActions.set(view, acts)
      }
      const f = view.file
      if (f instanceof TFile) {
        const a = this.threads.accessFor(f.path)
        const perm = PERMISSIONS.find((p) => p.id === a.permission)?.label ?? a.permission
        acts.gear.setAttr(
          'aria-label',
          `Agent access: ${perm} · ${a.cwd}${a.dirs.length ? ` +${a.dirs.length}` : ''}${a.missing.length ? ' · ⚠ folder missing' : ''}`
        )
        acts.gear.toggleClass('is-active', !!this.settings.canvasConfig[f.path])
        acts.gear.toggleClass('sy-gear-warn', a.missing.length > 0)
      }
      setIcon(acts.eye, mode === 'none' ? 'eye' : 'eye-off')
      acts.eye.toggleClass('is-active', mode !== 'none')
    }

    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view
      if (!(view instanceof MarkdownView)) return
      // Send button on thread notes.
      const send = this.sendActions.get(view)
      const isThread = this.threads.isThread(view.file)
      if (isThread && !send) {
        const el = view.addAction(
          'send',
          'Send reply to agent (Ctrl/Cmd+Enter)',
          () => view.file && void this.threads.sendReply(view.file)
        )
        el.addClass('sy-send-action')
        this.actionEls.push(el)
        this.sendActions.set(view, el)
      } else if (!isThread && send) {
        send.remove()
        this.sendActions.delete(view)
      }
      // "Open as board" on board files shown as Markdown.
      const board = this.boardActions.get(view)
      const isBoard = this.isBoard(view.file)
      if (isBoard && !board) {
        const el = view.addAction(
          'square-kanban',
          'Open as board',
          () => view.file && void this.openAsBoard(view.file, leaf)
        )
        this.actionEls.push(el)
        this.boardActions.set(view, el)
      } else if (!isBoard && board) {
        board.remove()
        this.boardActions.delete(view)
      }
    })
  }

  onThreadsChanged() {
    this.refreshPanel()
    this.updateLeafActions()
    window.setTimeout(() => this.decorator.refreshAll(), 150)
  }

  // ── MCP ──

  mcpUrl() {
    return `http://127.0.0.1:${this.settings.mcpPort}/mcp`
  }

  mcpConfigPath() {
    return `${this.threads.vaultPath()}/${this.manifest.dir}/mcp.json`
  }

  private async writeMcpConfig() {
    const cfg = {
      mcpServers: {
        [MCP_NAME]: {
          type: 'http',
          url: this.mcpUrl(),
          headers: { Authorization: `Bearer ${this.settings.mcpToken}` }
        }
      }
    }
    await this.app.vault.adapter.write(
      `${this.manifest.dir}/mcp.json`,
      JSON.stringify(cfg, null, 2)
    )
  }

  async startServer() {
    await this.writeMcpConfig()
    await this.server?.start()
    if (!this.server?.running) {
      const clash = (this.app as any).plugins?.enabledPlugins?.has?.(AGENT_CANVAS_ID)
      new Notice(
        clash
          ? 'Shipyard: the Agent Canvas plugin is using the same port. Shipyard includes everything Agent Canvas did — turn Agent Canvas off and restart Shipyard’s server in its settings.'
          : `Shipyard: the MCP server could not listen on port ${this.settings.mcpPort}. Agents will edit files directly.`,
        12000
      )
    }
  }

  async restartServer() {
    await this.server?.stop()
    if (this.settings.mcpEnabled) await this.startServer()
  }

  copyMcpSetup() {
    const cmd = `claude mcp add --scope user --transport http ${MCP_NAME} ${this.mcpUrl()} --header "Authorization: Bearer ${this.settings.mcpToken}"`
    void navigator.clipboard.writeText(cmd)
    new Notice(
      'Copied. Paste it in a terminal; Claude Code sessions can then use Shipyard while Obsidian is open.'
    )
  }

  // ── Settings ──

  /** Brings over settings and conversations from the Agent Canvas plugin, once. */
  private async migrateFromAgentCanvas() {
    const enabled = (this.app as any).plugins?.enabledPlugins?.has?.(AGENT_CANVAS_ID)
    if (!this.settings.importedAgentCanvas) {
      const path = `${this.app.vault.configDir}/plugins/${AGENT_CANVAS_ID}/data.json`
      if (await this.app.vault.adapter.exists(path)) {
        try {
          const old = JSON.parse(await this.app.vault.adapter.read(path))
          // Keep Shipyard's own token and port so both can run during the switch.
          const keep = { mcpToken: this.settings.mcpToken, mcpPort: this.settings.mcpPort }
          this.settings = { ...importAgentCanvas(this.settings, old), ...(enabled ? keep : {}) }
          await this.saveSettings()
          new Notice('Shipyard brought over your Agent Canvas settings and conversations.')
        } catch (e) {
          console.warn('[shipyard] could not import Agent Canvas settings', e)
        }
      }
    }
    if (enabled)
      new Notice(
        'Shipyard now does everything Agent Canvas did. You can turn Agent Canvas off in Community plugins.',
        10000
      )
  }

  async loadSettings() {
    const d = defaultSettings()
    const saved = (await this.loadData()) ?? {}
    this.settings = {
      ...d,
      ...saved,
      canvasConfig: { ...(saved.canvasConfig ?? {}) },
      cardChats: { ...(saved.cardChats ?? {}) }
    }
    if (!saved.agents) this.settings.agents = d.agents
    for (const a of this.settings.agents) {
      const def = DEFAULT_AGENTS.find((x) => x.id === a.id)
      if (a.dirArg === undefined) a.dirArg = def?.dirArg ?? ''
      if (a.emoji === undefined) a.emoji = def?.emoji ?? ''
      if (!a.permissionArgs)
        a.permissionArgs = def ? { ...def.permissionArgs } : emptyPermissionArgs()
    }
    if (!saved.mcpToken) await this.saveData(this.settings)
  }

  async saveSettings() {
    await this.saveData(this.settings)
  }
}
