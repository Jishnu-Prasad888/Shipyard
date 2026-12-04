/**
 * Conversations with coding agents. Two styles (from Agent Canvas):
 *  - in the card: a `comm:` card on a canvas holds a short chat;
 *  - thread notes: a note per conversation, shown on the canvas as a card.
 * Threads can also start from a task, a project or a GitHub issue.
 */

import { EditorView } from '@codemirror/view'
import * as fs from 'fs'
import { FileSystemAdapter, Notice, TFile, normalizePath, type App } from 'obsidian'
import type ShipyardPlugin from '../main'
import {
  addEdge,
  applySemanticColors,
  bbox,
  describeNode,
  edgesOf,
  findFreeSpot,
  getNode,
  neighbours,
  parseComm,
  slugify,
  summarize,
  titleFrom,
  type CanvasData,
  type CanvasNode
} from '../model/canvas'
import { parseBoard } from '../model/kanban'
import { isThreadCache } from '../model/projects'
import { findCard } from '../model/taskOps'
import { PERMISSIONS, type AgentDef, type Permission } from '../settings'
import { runAgent, type RunHandle } from './agentRunner'
import {
  appendPlaceholder,
  estimateHeight,
  fillPlaceholder,
  makeMatcher,
  markerFor,
  minimalChange,
  parseCardChat,
  replaceAgentLine
} from './cardChat'
import { isEditingNode, liveCanvasFor, mutateCanvas, readCanvas } from './liveCanvas'
import { canvasGuide, cardSystemPrompt, cardUserPrompt, systemPrompt, userPrompt } from './prompt'
import {
  buildThread,
  commitPending,
  formatMessage,
  insertMessage,
  parseThread,
  stamp,
  transcript
} from './threadFormat'

export type ThreadStatus = 'waiting-user' | 'agent-working' | 'resolved' | 'error'

export interface ThreadMeta {
  file: TFile
  agent: string
  canvas: string
  node: string
  about?: string
  status: ThreadStatus
  session?: string
  title: string
}

interface Running {
  handle: RunHandle
  repliedViaTool: boolean
  agent: AgentDef
}

export interface Access {
  cwd: string
  dirs: string[]
  permission: Permission
  missing: string[]
}

const TEXT_EXT = [
  'md',
  'txt',
  'ts',
  'tsx',
  'js',
  'jsx',
  'py',
  'json',
  'canvas',
  'css',
  'html',
  'go',
  'rs',
  'java',
  'c',
  'h',
  'cpp',
  'yaml',
  'yml',
  'toml',
  'sql',
  'sh'
]

export class ThreadController {
  running = new Map<string, Running>()
  private inFlight = new Set<string>()
  private scanTimers = new Map<string, number>()
  private failed = new Map<string, string>()
  private forced = new Set<string>()

  constructor(private plugin: ShipyardPlugin) {}

  get app(): App {
    return this.plugin.app
  }
  get settings() {
    return this.plugin.settings
  }

  vaultPath(): string {
    const a = this.app.vault.adapter
    return a instanceof FileSystemAdapter ? a.getBasePath() : ''
  }

  agent(id?: string): AgentDef {
    const s = this.settings
    return (
      s.agents.find((a) => a.id === id && a.enabled) ??
      s.agents.find((a) => a.id === s.defaultAgent) ??
      s.agents[0]
    )
  }

  agentName(id?: string): string {
    return this.settings.agents.find((a) => a.id === id)?.name ?? id ?? 'Agent'
  }

  // ── Thread notes ──

  meta(file: TFile | null): ThreadMeta | null {
    if (!file) return null
    const cache = this.app.metadataCache.getFileCache(file)
    if (!isThreadCache(cache)) return null
    const fm = cache!.frontmatter!
    return {
      file,
      agent: String(fm.agent ?? this.settings.defaultAgent),
      canvas: String(fm.canvas ?? ''),
      node: String(fm.node ?? ''),
      about: fm.about ? String(fm.about) : undefined,
      status: this.running.has(file.path) ? 'agent-working' : (fm.status ?? 'waiting-user'),
      session: fm.session ? String(fm.session) : undefined,
      title: file.basename
    }
  }

  isThread(file: TFile | null | undefined): boolean {
    return !!file && file.extension === 'md' && !!this.meta(file)
  }

  allThreads(): ThreadMeta[] {
    return this.app.vault
      .getMarkdownFiles()
      .map((f) => this.meta(f))
      .filter((m): m is ThreadMeta => !!m)
      .sort((a, b) => b.file.stat.mtime - a.file.stat.mtime)
  }

  async setStatus(file: TFile, status: ThreadStatus, extra: Record<string, unknown> = {}) {
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      fm.status = status
      fm.updated = stamp()
      for (const [k, v] of Object.entries(extra)) fm[k] = v
    })
    this.plugin.onThreadsChanged()
  }

  // ── Canvas scanning (comm: cards) ──

  scheduleScan(file: TFile, delay = 700) {
    const prev = this.scanTimers.get(file.path)
    if (prev) window.clearTimeout(prev)
    this.scanTimers.set(
      file.path,
      window.setTimeout(() => {
        this.scanTimers.delete(file.path)
        this.scan(file).catch((e) => console.error('[shipyard] scan failed', e))
      }, delay)
    )
  }

  isSending(nodeId: string): boolean {
    const has = (set: Set<string>) => Array.from(set).some((k) => k.endsWith(`#${nodeId}`))
    return has(this.inFlight) || has(this.forced)
  }

  /** Send a comm: card now, with whatever it is connected to as context. */
  sendCommNow(file: TFile, nodeId: string) {
    if (this.settings.chatMode === 'card') return void this.sendCardChat(file, nodeId)
    this.forced.add(`${file.path}#${nodeId}`)
    this.scheduleScan(file, 0)
  }

  cardKey(canvasPath: string, nodeId: string) {
    return `${canvasPath}#${nodeId}`
  }

  lineMatcher() {
    return makeMatcher(this.settings.agents)
  }

  cardState(canvasPath: string, nodeId: string): { status: ThreadStatus; agent: string } | null {
    const key = this.cardKey(canvasPath, nodeId)
    if (this.running.has(key))
      return { status: 'agent-working', agent: this.running.get(key)!.agent.id }
    const st = this.settings.cardChats[key]
    return st ? { status: st.status, agent: st.agent } : null
  }

  /** The editor of a card the user is typing in, if any. */
  private cardEditor(
    canvasPath: string,
    nodeId: string
  ): { get(): string; change(c: { from: number; to: number; insert: string }): void } | null {
    const node = liveCanvasFor(this.app, canvasPath)?.nodes?.get?.(nodeId)
    if (!node?.isEditing) return null
    const isView = (v: any) => !!v && typeof v.dispatch === 'function' && !!v.state?.doc
    const fromView = (v: any) => ({
      get: () => v.state.doc.toString(),
      change: (c: any) => v.dispatch({ changes: c })
    })
    const ed = node.child?.editor
    if (isView(ed?.cm)) return fromView(ed.cm)
    const cmEl = node.nodeEl?.querySelector('.cm-editor') ?? null
    if (cmEl) {
      try {
        const v = EditorView.findFromDOM(cmEl)
        if (isView(v)) return fromView(v)
      } catch {
        /* ignore */
      }
    }
    if (
      ed &&
      typeof ed.getValue === 'function' &&
      typeof ed.replaceRange === 'function' &&
      typeof ed.offsetToPos === 'function'
    )
      return {
        get: () => ed.getValue(),
        change: (c) => ed.replaceRange(c.insert, ed.offsetToPos(c.from), ed.offsetToPos(c.to))
      }
    return null
  }

  private async cardText(file: TFile, nodeId: string): Promise<string | null> {
    const ed = this.cardEditor(file.path, nodeId)
    if (ed) return ed.get()
    const n = getNode(await readCanvas(this.app, file), nodeId)
    return n?.type === 'text' ? (n.text ?? '') : null
  }

  /** Changes a card's text without erasing what the user is typing in it. */
  private async updateCardText(
    file: TFile,
    nodeId: string,
    fn: (t: string) => string
  ): Promise<boolean> {
    for (let i = 0; ; i++) {
      const ed = this.cardEditor(file.path, nodeId)
      if (ed) {
        const cur = ed.get()
        const ch = minimalChange(cur, fn(cur))
        if (ch) ed.change(ch)
        return true
      }
      if (!isEditingNode(this.app, file.path, nodeId)) break
      if (i > 1200) return false
      await new Promise((r) => window.setTimeout(r, 500))
    }
    await mutateCanvas(this.app, file, (d) => {
      const n = getNode(d, nodeId)
      if (!n || n.type !== 'text') return false
      n.text = fn(n.text ?? '')
      n.height = Math.max(n.height, estimateHeight(n.text, n.width))
      return true
    })
    return true
  }

  async sendCardChat(file: TFile, nodeId: string, liveText?: string) {
    const key = this.cardKey(file.path, nodeId)
    if (this.running.has(key)) return void new Notice('The agent is still answering in this card.')
    const text = liveText ?? (await this.cardText(file, nodeId))
    const chat = text ? parseCardChat(text, this.lineMatcher()) : null
    if (!chat) return
    const pre = this.accessFor(file.path)
    if (pre.missing.length)
      return void new Notice(
        `Shipyard: folder not found: ${pre.missing.join(', ')}. Fix it in this canvas's agent access (folder icon).`,
        10000
      )
    const st = this.settings.cardChats[key]
    const agent = this.agent(chat.agent ?? st?.agent)
    const lastAgent = [...chat.messages].reverse().find((m) => m.role === 'agent')
    const retry = !chat.pending && !!lastAgent?.text.startsWith('⚠️')
    if (!chat.pending && !retry)
      return void new Notice('Write your message on a new line in the card first.')
    let placed: Promise<boolean>
    if (retry) {
      chat.messages.pop()
      const lastYou = [...chat.messages].reverse().find((m) => m.role === 'you')
      if (!lastYou) return void new Notice('Nothing to retry.')
      chat.pending = lastYou.text
      chat.messages = chat.messages.slice(0, chat.messages.lastIndexOf(lastYou))
      placed = this.updateCardText(
        file,
        nodeId,
        (t) =>
          replaceAgentLine(t, this.lineMatcher(), `${markerFor(agent)}: ⏳ thinking…`, '⚠️') ??
          appendPlaceholder(t, markerFor(agent))
      )
    } else placed = this.updateCardText(file, nodeId, (t) => appendPlaceholder(t, markerFor(agent)))
    const data = await readCanvas(this.app, file)
    const vaultPath = this.vaultPath()
    const access = this.accessFor(file.path)
    const mcp = this.plugin.server?.running ?? false
    const resumed = !!st?.session && st.agent === agent.id && !!agent.resumeArgs.trim()
    const parts = {
      agentName: agent.name,
      canvasPath: file.path,
      canvasAbs: vaultPath ? `${vaultPath}/${file.path}` : file.path,
      cwd: access.cwd,
      vaultPath,
      mcpAvailable: mcp,
      transcript: chat.messages
        .map((m) => `${m.role === 'you' ? 'User' : this.agentName(m.agent)}: ${m.text}`)
        .join('\n'),
      latest: chat.pending,
      contextBlocks: await this.contextBlocks(data, nodeId, []),
      canvasSummary: summarize(data),
      resumed,
      cardId: nodeId,
      access: this.accessText(access),
      domain: this.plugin.index.projectOf(file.path)?.domain
    }
    const handle = runAgent({
      agent,
      prompt: cardUserPrompt(parts),
      systemPrompt: cardSystemPrompt(canvasGuide(this.settings), parts),
      cwd: access.cwd,
      addDirs: access.dirs,
      permission: access.permission,
      session: resumed ? st!.session : undefined,
      timeoutMs: this.settings.timeoutMinutes * 60000,
      extraPath: this.settings.extraPath,
      vars: this.vars(file.path, ''),
      env: { ...this.env(file.path), SHIPYARD_CARD: nodeId }
    })
    this.running.set(key, { handle, repliedViaTool: false, agent })
    this.plugin.onThreadsChanged()
    const res = await handle.done
    this.running.delete(key)
    const reply =
      res.ok || res.reply
        ? res.reply
        : res.cancelled
          ? '⏹ stopped'
          : `⚠️ failed: ${res.error?.split('\n')[0].slice(0, 200)} — fix it and press ✉ to retry`
    await placed
    await this.updateCardText(file, nodeId, (t) =>
      fillPlaceholder(t, markerFor(agent), reply, this.lineMatcher())
    )
    this.settings.cardChats[key] = {
      agent: agent.id,
      session: res.session ?? st?.session,
      status: res.ok || res.cancelled ? 'waiting-user' : 'error',
      updated: stamp()
    }
    await this.plugin.saveSettings()
    this.plugin.onThreadsChanged()
    if (!res.ok && !res.cancelled)
      new Notice(`${agent.name} failed: ${res.error?.slice(0, 200)}`, 8000)
  }

  stopCard(canvasPath: string, nodeId: string) {
    this.running.get(this.cardKey(canvasPath, nodeId))?.handle.cancel()
  }

  async resolveCard(canvasPath: string, nodeId: string) {
    const key = this.cardKey(canvasPath, nodeId)
    this.running.get(key)?.handle.cancel()
    const st = this.settings.cardChats[key] ?? {
      agent: this.settings.defaultAgent,
      status: 'resolved' as const,
      updated: stamp()
    }
    this.settings.cardChats[key] = { ...st, status: 'resolved', updated: stamp() }
    await this.plugin.saveSettings()
    this.plugin.onThreadsChanged()
  }

  async reopenCard(canvasPath: string, nodeId: string) {
    const st = this.settings.cardChats[this.cardKey(canvasPath, nodeId)]
    if (st) {
      st.status = 'waiting-user'
      await this.plugin.saveSettings()
      this.plugin.onThreadsChanged()
    }
  }

  async scan(file: TFile) {
    const data = await readCanvas(this.app, file)
    let retry = false
    for (const n of data.nodes) {
      if (n.type !== 'text') continue
      const comm = parseComm(n.text)
      if (!comm || !comm.body) continue
      const key = `${file.path}#${n.id}`
      if (this.inFlight.has(key)) continue
      if (isEditingNode(this.app, file.path, n.id)) {
        retry = true
        continue
      }
      const links = neighbours(data, n.id)
      const forced = this.forced.delete(key)
      if (!forced && this.failed.get(key) === n.text) continue
      if (!forced && !(this.settings.sendMode === 'connect' && links.length > 0)) continue
      if (this.settings.chatMode === 'card') {
        const chat = parseCardChat(n.text ?? '', this.lineMatcher())
        if (chat && chat.replies === 0 && !chat.busy && !this.running.has(key))
          void this.sendCardChat(file, n.id, n.text)
        continue
      }
      this.inFlight.add(key)
      try {
        const threadNode = links.find(
          (l) => l.type === 'file' && l.file && this.isThread(this.plugin.index.file(l.file))
        )
        if (threadNode) await this.replyFromCard(file, n, threadNode, comm.body)
        else
          await this.createThread(file, {
            text: comm.body,
            agentId: comm.agent,
            contextIds: links.map((l) => l.id),
            replaceNodeId: n.id
          })
      } catch (e) {
        console.error('[shipyard]', e)
        this.failed.set(key, n.text ?? '')
        new Notice(`Shipyard: could not start thread — ${(e as Error).message}`)
      } finally {
        this.inFlight.delete(key)
      }
    }
    if (this.settings.autoColor) {
      const changed = applySemanticColors(structuredClone(data))
      if (changed)
        await mutateCanvas(this.app, file, (d) => (applySemanticColors(d) > 0 ? true : false))
    }
    if (retry) this.scheduleScan(file, 2000)
  }

  // ── Creating threads ──

  async ensureFolder(path: string) {
    const parts = normalizePath(path).split('/')
    let cur = ''
    for (const p of parts) {
      cur = cur ? `${cur}/${p}` : p
      if (!this.app.vault.getAbstractFileByPath(cur))
        await this.app.vault.createFolder(cur).catch(() => undefined)
    }
  }

  async uniquePath(folder: string, base: string, ext = 'md'): Promise<string> {
    await this.ensureFolder(folder)
    let p = normalizePath(`${folder}/${base}.${ext}`)
    for (let i = 2; this.app.vault.getAbstractFileByPath(p); i++)
      p = normalizePath(`${folder}/${base} ${i}.${ext}`)
    return p
  }

  async createThread(
    canvasFile: TFile,
    opts: { text: string; agentId?: string; contextIds: string[]; replaceNodeId?: string }
  ): Promise<TFile> {
    const agent = this.agent(opts.agentId)
    const title = titleFrom(opts.text)
    const path = await this.uniquePath(
      `${this.settings.threadsFolder}/${canvasFile.basename}`,
      slugify(title)
    )
    const nodeId = (await mutateCanvas(this.app, canvasFile, (d) => {
      if (opts.replaceNodeId) {
        const n = getNode(d, opts.replaceNodeId)
        if (!n) throw new Error('comment card disappeared')
        const keepX = n.x
        const keepY = n.y
        for (const k of Object.keys(n)) if (k !== 'id') delete (n as any)[k]
        Object.assign(n, { type: 'file', file: path, x: keepX, y: keepY, width: 440, height: 360 })
        if (agent.color) n.color = agent.color
        for (const e of edgesOf(d, n.id)) if (!e.label) e.label = 'comments on'
        return n.id
      }
      const ctx = opts.contextIds.map((id) => getNode(d, id)).filter((n): n is CanvasNode => !!n)
      const pos = findFreeSpot(d, 440, 360, bbox(ctx), 'right')
      const node: CanvasNode = {
        id: Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 10),
        type: 'file',
        file: path,
        x: pos.x,
        y: pos.y,
        width: 440,
        height: 360
      }
      if (agent.color) node.color = agent.color
      d.nodes.push(node)
      for (const c of ctx) addEdge(d, { from: node.id, to: c.id, label: 'comments on' })
      return node.id
    })) as string
    const md = buildThread({
      title,
      agentId: agent.id,
      canvas: canvasFile.path,
      node: nodeId,
      context: opts.contextIds,
      userText: opts.text,
      userName: this.settings.userName
    })
    const file = await this.app.vault.create(path, md)
    this.plugin.onThreadsChanged()
    void this.dispatch(file, agent.id)
    return file
  }

  /**
   * A thread about something that is not a canvas card: a task
   * ("Board.md#^id"), a project note, a diagram or a URL (GitHub issue).
   * If the project has a map, the thread is placed on it too.
   */
  async startThread(opts: {
    text: string
    agentId?: string
    about: string
    title?: string
    canvas?: TFile | null
  }): Promise<TFile> {
    const agent = this.agent(opts.agentId)
    const title = opts.title ?? titleFrom(opts.text)
    const project = this.plugin.index.projectOf(opts.about.split('#')[0])
    const path = await this.uniquePath(
      `${this.settings.threadsFolder}/${project?.name ?? 'General'}`,
      slugify(title)
    )
    let canvasPath = ''
    let nodeId = ''
    const canvas = opts.canvas ?? (project ? this.plugin.index.canvases(project)[0] : null)
    if (canvas) {
      canvasPath = canvas.path
      nodeId = String(
        await mutateCanvas(this.app, canvas, (d) => {
          const [file, sub] = opts.about.split('#')
          const near = d.nodes.find(
            (n) => n.type === 'file' && n.file === file && (!sub || n.subpath === `#${sub}`)
          )
          const pos = findFreeSpot(d, 440, 360, near, 'right')
          const node: CanvasNode = {
            id: Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 10),
            type: 'file',
            file: path,
            x: pos.x,
            y: pos.y,
            width: 440,
            height: 360
          }
          if (agent.color) node.color = agent.color
          d.nodes.push(node)
          if (near) addEdge(d, { from: node.id, to: near.id, label: 'comments on' })
          return node.id
        })
      )
    }
    const md = buildThread({
      title,
      agentId: agent.id,
      canvas: canvasPath,
      node: nodeId,
      context: [],
      about: opts.about,
      userText: opts.text,
      userName: this.settings.userName
    })
    const file = await this.app.vault.create(path, md)
    this.plugin.onThreadsChanged()
    void this.dispatch(file, agent.id)
    return file
  }

  async replyFromCard(canvasFile: TFile, card: CanvasNode, threadNode: CanvasNode, text: string) {
    const file = this.plugin.index.file(threadNode.file!)!
    const m = this.meta(file)
    if (m && this.running.has(file.path)) {
      new Notice(
        `${this.agentName(m.agent)} is still working on “${file.basename}”. Your card will be sent when you connect it again.`
      )
      return
    }
    await this.app.vault.process(file, (md) =>
      insertMessage(md, formatMessage('you', this.settings.userName, text))
    )
    await mutateCanvas(this.app, canvasFile, (d) => {
      d.nodes = d.nodes.filter((n) => n.id !== card.id)
      d.edges = d.edges.filter((e) => e.fromNode !== card.id && e.toNode !== card.id)
      return true
    })
    void this.dispatch(file, parseComm(card.text)?.agent)
  }

  // ── Replies ──

  async sendReply(file: TFile) {
    if (!this.isThread(file)) return void new Notice('This note isn’t a Shipyard thread.')
    if (this.running.has(file.path))
      return void new Notice('The agent is still working on this thread.')
    let sent = false
    await this.app.vault.process(file, (md) => {
      const c = commitPending(md, this.settings.userName)
      if (!c) return md
      sent = true
      return c.md
    })
    if (!sent) {
      if (this.meta(file)?.status === 'error') return void this.dispatch(file)
      return void new Notice('Write your reply at the bottom of the thread note first.')
    }
    await this.dispatch(file)
  }

  async resolve(file: TFile) {
    this.stop(file)
    await this.setStatus(file, 'resolved')
    new Notice(`Resolved “${file.basename}”`)
  }

  stop(file: TFile) {
    this.running.get(file.path)?.handle.cancel()
  }

  /** Called by the MCP thread_reply tool. */
  async appendAgentReply(file: TFile, message: string, status?: ThreadStatus) {
    const agentId = this.meta(file)?.agent ?? this.settings.defaultAgent
    await this.app.vault.process(file, (md) =>
      insertMessage(md, formatMessage('agent', this.agentName(agentId), message, agentId))
    )
    const run = this.running.get(file.path)
    if (run) run.repliedViaTool = true
    else await this.setStatus(file, status ?? 'waiting-user')
  }

  /** Folder, extra folders and permission agents get (per canvas or project, over the defaults). */
  accessFor(path: string): Access {
    const project = this.plugin.index.projectOf(path)
    const c =
      this.settings.canvasConfig[path] ??
      (project ? this.settings.canvasConfig[project.path] : undefined) ??
      {}
    const vault = this.vaultPath()
    const cwd = c.cwd || project?.code || this.settings.defaultCwd || vault || process.cwd()
    const includeVault = c.includeVault ?? this.settings.defaultIncludeVault
    const dirs = [...(c.dirs ?? [])]
    if (includeVault && vault && vault !== cwd) dirs.push(vault)
    const unique = Array.from(new Set(dirs.map((d) => d.trim()).filter((d) => d && d !== cwd)))
    const permission = c.permission ?? this.settings.defaultPermission
    const missing = [cwd, ...unique].filter((d) => !fs.existsSync(d))
    return { cwd, dirs: unique, permission, missing }
  }

  accessText(a: Access): string {
    const what: Record<Permission, string> = {
      read: 'READ ONLY: you may read and search files and use the Shipyard tools, but you cannot edit files or run commands. Suggest changes instead (or put them in a note on the canvas).',
      plan: 'PLAN ONLY: explore and propose plans; do not change files.',
      edit: 'You MAY edit and create files in these folders. You cannot run shell commands.',
      full: 'FULL ACCESS: you may edit files and run commands. Be careful and say what you changed.'
    }
    const dirs = a.dirs.length
      ? `\nYou may also read${a.permission === 'edit' || a.permission === 'full' ? '/edit' : ''} these folders:\n${a.dirs.map((d) => `- ${d}`).join('\n')}`
      : ''
    return `## Files you can use\nWorking folder (project): ${a.cwd}${dirs}\n${what[a.permission]}\nUse these files to answer the user — read the relevant code or notes instead of guessing, and say which files you looked at.`
  }

  async contextBlocks(
    data: CanvasData,
    threadNodeId: string,
    fallbackIds: string[]
  ): Promise<string> {
    const max = this.settings.maxContextChars
    let nodes = threadNodeId ? neighbours(data, threadNodeId) : []
    if (!nodes.length)
      nodes = fallbackIds.map((id) => getNode(data, id)).filter((n): n is CanvasNode => !!n)
    const out: string[] = []
    for (const n of nodes) {
      const edge = data.edges.find(
        (e) =>
          (e.fromNode === n.id && e.toNode === threadNodeId) ||
          (e.toNode === n.id && e.fromNode === threadNodeId)
      )
      const head = `### ${describeNode(n, 80)}${edge?.label ? ` — edge "${edge.label}"` : ''}`
      let body = ''
      if (n.type === 'text') body = n.text ?? ''
      else if (n.type === 'file' && n.file) body = await this.fileContext(n.file, n.subpath)
      else if (n.type === 'group') {
        const inside = data.nodes.filter(
          (c) =>
            c.id !== n.id &&
            c.x >= n.x &&
            c.y >= n.y &&
            c.x + c.width <= n.x + n.width &&
            c.y + c.height <= n.y + n.height
        )
        body = inside.map((c) => '- ' + describeNode(c, 120)).join('\n')
      } else if (n.type === 'link') body = n.url ?? ''
      if (body.length > max) body = body.slice(0, max) + '\n…(truncated)'
      out.push(`${head}\n${body}`)
    }
    return out.join('\n\n')
  }

  /** Text of a file (or one board card) for an agent's context. */
  async fileContext(path: string, subpath?: string): Promise<string> {
    const f = this.plugin.index.file(path)
    if (!f) return '(missing file)'
    if (!TEXT_EXT.includes(f.extension)) return '(binary file)'
    const text = await this.app.vault.cachedRead(f)
    if (subpath?.startsWith('#^')) {
      const board = parseBoard(text)
      const at = findCard(board, subpath.slice(1))
      if (at) {
        const card = board.lanes[at.lane].cards[at.card]
        return `Task on board ${path}, column "${board.lanes[at.lane].title}":\n- [${card.checked ? 'x' : ' '}] ${card.text}\n${card.body.map((l) => '  ' + l).join('\n')}`
      }
    }
    if (path.endsWith('.excalidraw.md')) {
      const { parseDrawing, describeDrawing } = await import('../excalidraw/diagram')
      return `Excalidraw diagram:\n${describeDrawing(parseDrawing(text))}`
    }
    return text
  }

  /** Context for threads about a task, project, diagram or link. */
  async aboutContext(about?: string): Promise<string> {
    if (!about) return ''
    if (/^https?:\/\//.test(about))
      return `### Link\n${about}\n(Use the GitHub CLI or the web to read it if you can.)`
    const [path, sub] = about.split('#')
    const project = this.plugin.index.projectOf(path)
    let out = `### ${about}\n${(await this.fileContext(path, sub ? `#${sub}` : undefined)).slice(0, this.settings.maxContextChars)}`
    if (project && project.path !== path)
      out += `\n\n### Project ${project.name} (${project.path})\n${(await this.app.vault.cachedRead(project.file)).slice(0, 2000)}`
    return out
  }

  private vars(canvas: string, thread: string): Record<string, string> {
    return {
      mcpConfig: this.plugin.mcpConfigPath(),
      mcpUrl: this.plugin.mcpUrl(),
      mcpToken: this.settings.mcpToken,
      thread,
      canvas
    }
  }

  private env(canvas: string): Record<string, string> {
    return {
      SHIPYARD_URL: this.plugin.mcpUrl(),
      SHIPYARD_TOKEN: this.settings.mcpToken,
      SHIPYARD_CANVAS: canvas
    }
  }

  async dispatch(file: TFile, agentOverride?: string) {
    if (this.running.has(file.path)) return
    const m = this.meta(file) ?? (await this.waitForMeta(file))
    if (!m) return void new Notice('Thread metadata missing.')
    const agent = this.agent(agentOverride ?? m.agent)
    const scope = m.canvas || m.about?.split('#')[0] || file.path
    const pre = this.accessFor(scope)
    if (pre.missing.length)
      return void new Notice(
        `Shipyard: folder not found: ${pre.missing.join(', ')}. Fix it in the agent access settings.`,
        10000
      )
    const canvasFile = m.canvas ? this.plugin.index.file(m.canvas) : null
    const parsed = parseThread(await this.app.vault.read(file))
    const latest = [...parsed.messages].reverse().find((x) => x.role === 'you')
    const data: CanvasData = canvasFile
      ? await readCanvas(this.app, canvasFile)
      : { nodes: [], edges: [] }
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter
    const ctxIds: string[] = Array.isArray(fm?.context) ? fm!.context.map(String) : []
    const vaultPath = this.vaultPath()
    const access = this.accessFor(scope)
    const resumed = !!m.session && agent.id === m.agent && !!agent.resumeArgs.trim()
    const contextBlocks = [
      await this.contextBlocks(data, m.node, ctxIds),
      await this.aboutContext(m.about)
    ]
      .filter(Boolean)
      .join('\n\n')
    const parts = {
      agentName: agent.name,
      canvasPath: m.canvas,
      canvasAbs: vaultPath ? `${vaultPath}/${m.canvas}` : m.canvas,
      threadPath: file.path,
      cwd: access.cwd,
      vaultPath,
      mcpAvailable: this.plugin.server?.running ?? false,
      transcript: transcript(parsed.messages, (id) => this.agentName(id)),
      latest: latest?.body ?? '',
      contextBlocks,
      canvasSummary: canvasFile ? summarize(data) : '',
      resumed,
      access: this.accessText(access),
      about: m.about,
      domain: this.plugin.index.projectOf(scope)?.domain
    }
    await this.setStatus(file, 'agent-working', agent.id !== m.agent ? { agent: agent.id } : {})
    const handle = runAgent({
      agent,
      prompt: userPrompt(parts),
      systemPrompt: systemPrompt(canvasGuide(this.settings), parts),
      cwd: access.cwd,
      addDirs: access.dirs,
      permission: access.permission,
      session: resumed ? m.session : undefined,
      timeoutMs: this.settings.timeoutMinutes * 60000,
      extraPath: this.settings.extraPath,
      vars: this.vars(m.canvas, file.path),
      env: { ...this.env(m.canvas), SHIPYARD_THREAD: file.path }
    })
    const run: Running = { handle, repliedViaTool: false, agent }
    this.running.set(file.path, run)
    this.plugin.onThreadsChanged()
    const res = await handle.done
    this.running.delete(file.path)
    const extra: Record<string, unknown> = {}
    if (res.session) extra.session = res.session
    if (res.reply && !run.repliedViaTool)
      await this.app.vault.process(file, (x) =>
        insertMessage(x, formatMessage('agent', agent.name, res.reply, agent.id))
      )
    if (!res.ok && !run.repliedViaTool) {
      const msg = res.cancelled
        ? '⏹ Stopped.'
        : `⚠️ **Run failed:** ${res.error}\n\nFix the problem, then press ✉ (Send) to retry.`
      if (!res.reply || res.cancelled)
        await this.app.vault.process(file, (x) =>
          insertMessage(x, formatMessage('agent', agent.name, msg, agent.id))
        )
      await this.setStatus(file, res.cancelled ? 'waiting-user' : 'error', extra)
      if (!res.cancelled) new Notice(`${agent.name} failed: ${res.error?.slice(0, 200)}`, 8000)
      return
    }
    const cur = this.app.metadataCache.getFileCache(file)?.frontmatter?.status
    await this.setStatus(file, cur === 'resolved' ? 'resolved' : 'waiting-user', extra)
    new Notice(`${agent.name} replied in “${file.basename}”`)
  }

  private async waitForMeta(file: TFile): Promise<ThreadMeta | null> {
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => window.setTimeout(r, 100))
      const m = this.meta(file)
      if (m) return m
    }
    return null
  }
}

export { PERMISSIONS }
