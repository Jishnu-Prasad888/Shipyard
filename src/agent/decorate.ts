/**
 * Badges on canvas cards: agent and thread status on conversation cards,
 * kind icons on semantic cards, and Shipyard chips on cards that embed a
 * board task, a project note or a diagram.
 */

import { Menu, Platform, TFile, setIcon } from 'obsidian'
import type ShipyardPlugin from '../main'
import { domain, tagIcon } from '../domains'
import { detectKind, edgeKindForLabel, parseComm } from '../model/canvas'
import { dueLabel, dueState } from '../model/dates'
import { parseBoard } from '../model/kanban'
import { parseTask } from '../model/task'
import { findCard, toggleTask } from '../model/taskOps'
import { parseCardChat } from './cardChat'
import { renderIcon } from './icons'
import { canvasLeaves } from './liveCanvas'

export const HIDDEN = 'sy-hidden'
export const SEND_KEY = Platform.isMacOS ? '⌘↵' : 'Ctrl+↵'
export const SEND_KEY_LONG = Platform.isMacOS ? 'Cmd+Enter' : 'Ctrl+Enter'

const STATUS_LABEL: Record<string, string> = {
  'agent-working': 'thinking…',
  'waiting-user': 'your turn',
  resolved: 'resolved',
  error: 'failed — retry'
}

export const KIND_ICONS: Record<string, string> = {
  decision: 'gavel',
  plan: 'map',
  todo: 'circle',
  doing: 'loader',
  done: 'check-circle-2',
  question: 'help-circle',
  idea: 'lightbulb',
  risk: 'alert-triangle',
  spec: 'file-text',
  test: 'flask-conical',
  component: 'box',
  note: 'sticky-note'
}

interface Spec {
  kind: string
  agent?: string
  status?: string
  file?: string
  working?: boolean
  canvas?: string
  node?: string
  commState?: string
  links?: number
  replies?: number
  // task chips
  task?: {
    title: string
    checked: boolean
    lane: string
    due?: string
    tags: string[]
    project?: string
    key: string
  }
  project?: { name: string; icon: string; domain: string }
}

export class Decorator {
  /** Board text by path+mtime, so task chips don't re-read files every second. */
  private boards = new Map<string, { mtime: number; text: string }>()

  constructor(private plugin: ShipyardPlugin) {}

  refreshAll(force = false) {
    for (const leaf of canvasLeaves(this.plugin.app)) {
      const view = leaf.view as any
      if (view?.canvas) {
        try {
          this.decorateCanvas(view.canvas, view.file, force)
        } catch (e) {
          console.warn('[shipyard] decorate failed', e)
        }
      }
    }
  }

  private boardText(f: TFile): string | null {
    const hit = this.boards.get(f.path)
    if (hit && hit.mtime === f.stat.mtime) return hit.text
    // Read asynchronously; the next tick of refreshAll picks it up.
    void this.plugin.app.vault.cachedRead(f).then((text) => {
      this.boards.set(f.path, { mtime: f.stat.mtime, text })
    })
    return hit?.text ?? null
  }

  decorateCanvas(canvas: any, file: TFile | null, force: boolean) {
    const enabled = this.plugin.settings.decorate
    const activeNodes = new Set<string>()
    const hiddenNodes = new Set<string>()
    const nodes = canvas.nodes
    if (!nodes) return
    for (const node of nodes.values()) {
      const el: HTMLElement | undefined = node.nodeEl
      if (!el) continue
      const data = node.getData?.() ?? {}
      const spec = enabled ? this.specFor(data, canvas, node, file) : null
      if (spec?.kind === 'comm' && file) {
        spec.canvas = file.path
        spec.node = data.id
        if (spec.commState === 'sending' && this.plugin.settings.sendMode === 'connect')
          this.plugin.threads.scheduleScan(file, 800)
      }
      if (spec?.working) activeNodes.add(data.id)
      const hide = this.plugin.settings.hideThreads
      const isConversation =
        spec?.kind === 'thread' || (spec?.kind === 'comm' && (spec.replies ?? 0) > 0)
      const hidden =
        isConversation &&
        !spec?.working &&
        (hide === 'all' || (hide === 'resolved' && spec?.status === 'resolved'))
      el.classList.toggle(HIDDEN, !!hidden)
      if (hidden) hiddenNodes.add(data.id)
      const sig = spec ? JSON.stringify(spec) : ''
      if (!force && el.dataset.sySig === sig) continue
      el.dataset.sySig = sig
      this.clear(el)
      if (spec) this.apply(el, spec, file)
    }
    const edges = canvas.edges
    if (!edges) return
    for (const edge of edges.values()) {
      const g: HTMLElement | undefined = edge.lineGroupEl
      if (!g) continue
      const data = edge.getData?.() ?? {}
      const from = data.fromNode ?? edge.from?.node?.id
      const to = data.toNode ?? edge.to?.node?.id
      const style = enabled ? edgeKindForLabel(data.label)?.style : undefined
      g.classList.toggle('sy-edge-dashed', style === 'dashed')
      g.classList.toggle('sy-edge-dotted', style === 'dotted')
      g.classList.toggle(
        'sy-edge-active',
        enabled && (activeNodes.has(from) || activeNodes.has(to))
      )
      const hideEdge = hiddenNodes.has(from) || hiddenNodes.has(to)
      for (const x of [g, edge.lineEndGroupEl, edge.labelElement?.wrapperEl])
        x?.classList?.toggle(HIDDEN, hideEdge)
    }
  }

  private specFor(data: any, canvas: any, node: any, file: TFile | null): Spec | null {
    const t = this.plugin.threads
    const app = this.plugin.app
    if (data.type === 'file' && data.file) {
      const f = app.vault.getAbstractFileByPath(data.file)
      if (!(f instanceof TFile)) return null
      const m = t.meta(f)
      if (m)
        return {
          kind: 'thread',
          agent: m.agent,
          status: m.status,
          file: f.path,
          working: m.status === 'agent-working'
        }
      const fm = app.metadataCache.getFileCache(f)?.frontmatter
      if (fm?.shipyard === 'decision' || fm?.['agent-canvas'] === 'decision')
        return { kind: 'decision', file: f.path }
      if (fm?.shipyard === 'project') {
        const p = this.plugin.index.project(f.path)
        if (p)
          return {
            kind: 'project',
            project: { name: p.name, icon: p.icon, domain: domain(p.domain).label }
          }
      }
      if (f.path.endsWith('.excalidraw.md') || f.extension === 'excalidraw')
        return { kind: 'diagram', file: f.path }
      if (
        fm &&
        'kanban-plugin' in fm &&
        typeof data.subpath === 'string' &&
        data.subpath.startsWith('#^')
      ) {
        const text = this.boardText(f)
        if (!text) return null
        const board = parseBoard(text)
        const at = findCard(board, data.subpath.slice(1))
        if (!at) return null
        const card = board.lanes[at.lane].cards[at.card]
        const meta = parseTask(card.text)
        return {
          kind: 'task',
          file: f.path,
          task: {
            title: meta.title,
            checked: card.checked || !!board.lanes[at.lane].complete,
            lane: board.lanes[at.lane].title,
            due: meta.due ?? undefined,
            tags: meta.tags,
            project: this.plugin.index.projectOf(f.path)?.domain,
            key: `${at.lane}:${at.card}`
          }
        }
      }
      return null
    }
    if (data.type === 'text') {
      const comm = parseComm(data.text)
      if (comm) {
        let links = 0
        for (const e of canvas.edges?.values?.() ?? []) {
          const d = e.getData?.() ?? {}
          if (d.fromNode === data.id || d.toNode === data.id) links++
        }
        const auto = this.plugin.settings.sendMode === 'connect' && links > 0
        if (this.plugin.settings.chatMode === 'card') {
          const chat = parseCardChat(data.text ?? '', t.lineMatcher())
          const st = file ? t.cardState(file.path, data.id) : null
          const working = st?.status === 'agent-working'
          const replies = chat?.replies ?? 0
          const pending = !!chat?.pending && !working
          const state = working
            ? 'working'
            : !chat?.pending && replies === 0
              ? 'empty'
              : pending
                ? 'draft'
                : st?.status === 'resolved'
                  ? 'resolved'
                  : st?.status === 'error'
                    ? 'error'
                    : 'your-turn'
          return {
            kind: 'comm',
            agent: t.agent(chat?.agent ?? st?.agent).id,
            commState: state,
            links,
            replies,
            status: st?.status,
            working
          }
        }
        const state = !comm.body
          ? 'empty'
          : t.isSending(data.id) || (auto && !node.isEditing)
            ? 'sending'
            : 'draft'
        return { kind: 'comm', agent: t.agent(comm.agent).id, commState: state, links }
      }
      const kd = detectKind(data.text)
      if (kd) return { kind: kd.kind }
    }
    return null
  }

  private clear(el: HTMLElement) {
    el.querySelectorAll(':scope > .sy-badge').forEach((b) => b.remove())
    for (const c of Array.from(el.classList))
      if (c.startsWith('sy-') && c !== HIDDEN) el.classList.remove(c)
  }

  private badgeButton(badge: HTMLElement, icon: string, title: string, fn: () => void, cls = '') {
    const b = badge.createEl('button', {
      cls: `sy-btn clickable-icon ${cls}`,
      attr: { 'aria-label': title }
    })
    setIcon(b, icon)
    b.addEventListener('click', (e) => {
      e.stopPropagation()
      fn()
    })
    return b
  }

  private apply(el: HTMLElement, spec: Spec, canvasFile: TFile | null) {
    const t = this.plugin.threads
    const app = this.plugin.app
    el.classList.add('sy-node', `sy-kind-${spec.kind}`)
    const badge = el.createDiv({ cls: 'sy-badge' })
    badge.addEventListener('pointerdown', (e) => e.stopPropagation())
    badge.addEventListener('dblclick', (e) => e.stopPropagation())

    if (spec.kind === 'task' && spec.task) {
      const task = spec.task
      el.classList.toggle('sy-task-done', task.checked)
      badge.addClass('sy-badge-task', 'sy-badge-file')
      const check = this.badgeButton(
        badge,
        task.checked ? 'check-circle-2' : 'circle',
        task.checked ? 'Mark not done' : 'Mark done',
        async () => {
          const f = this.plugin.index.file(spec.file!)
          if (!f) return
          const [lane, card] = task.key.split(':').map(Number)
          const items = await this.plugin.index.tasksIn(f)
          const item = items.find((i) => i.lane === lane && i.card === card)
          if (item) await toggleTask(app, item)
          this.boards.delete(f.path)
        }
      )
      check.addClass('sy-check')
      badge.createSpan({ cls: 'sy-pill sy-pill-lane', text: task.lane })
      if (task.due && !task.checked) {
        const st = dueState(task.due)
        badge.createSpan({ cls: `sy-pill sy-due sy-due-${st}`, text: dueLabel(task.due) })
      }
      for (const tag of task.tags.slice(0, 3)) {
        const icon = tagIcon(tag, task.project)
        const chip = badge.createSpan({ cls: 'sy-pill sy-tag' })
        if (icon) setIcon(chip.createSpan({ cls: 'sy-tag-icon' }), icon)
        chip.createSpan({ text: `#${tag}` })
      }
      this.badgeButton(badge, 'bot', 'Ask an agent about this task', () => {
        const f = this.plugin.index.file(spec.file!)
        if (f) this.plugin.askAboutTask(f, task.title, canvasFile)
      })
      return
    }

    if (spec.kind === 'project' && spec.project) {
      badge.addClass('sy-badge-kind', 'sy-badge-file')
      setIcon(badge.createSpan({ cls: 'sy-kind-icon' }), spec.project.icon)
      badge.createSpan({ text: spec.project.domain })
      return
    }

    if (spec.kind === 'diagram') {
      badge.addClass('sy-badge-kind', 'sy-badge-file')
      setIcon(badge.createSpan({ cls: 'sy-kind-icon' }), 'pen-tool')
      badge.createSpan({ text: 'diagram' })
      this.badgeButton(badge, 'external-link', 'Open diagram', () => {
        const f = this.plugin.index.file(spec.file!)
        if (f) void app.workspace.getLeaf('tab').openFile(f)
      })
      return
    }

    if (spec.kind === 'thread' || spec.kind === 'comm') {
      const agent = t.agent(spec.agent)
      badge.addClass('sy-badge-agent')
      renderIcon(badge.createSpan({ cls: 'sy-logo' }), agent.icon)
      badge.createSpan({ cls: 'sy-agent-name', text: agent.name })
      if (spec.kind === 'comm') {
        const n = spec.links ?? 0
        const st = spec.commState ?? 'empty'
        badge.addClass('sy-badge-bottom')
        if (st === 'working') el.classList.add('sy-status-agent-working')
        if (st === 'resolved') el.classList.add('sy-status-resolved')
        const ctx = n ? `${n} linked` : 'no context'
        const text: Record<string, string> = {
          empty: 'write your comment',
          draft: (spec.replies ?? 0) > 0 ? `${SEND_KEY} to send` : `${ctx} · ${SEND_KEY} to send`,
          sending: 'sending…',
          working: 'thinking…',
          'your-turn': 'your turn — write on a new line',
          resolved: 'resolved',
          error: 'failed — ✉ to retry'
        }
        const pill = badge.createSpan({ cls: `sy-pill sy-pill-comm-${st}` })
        if (st === 'working') setIcon(pill.createSpan({ cls: 'sy-spin' }), 'loader-2')
        pill.createSpan({ text: text[st] })
        if (st === 'working')
          this.badgeButton(
            badge,
            'square',
            'Stop',
            () => canvasFile && t.stopCard(canvasFile.path, spec.node!)
          )
        if (st === 'draft' || st === 'error') {
          const b = this.badgeButton(
            badge,
            'send',
            n
              ? `Send to ${agent.name} with ${n} linked card${n > 1 ? 's' : ''} as context (${SEND_KEY_LONG})`
              : `Send to ${agent.name} (${SEND_KEY_LONG})`,
            () => {
              if (canvasFile) t.sendCommNow(canvasFile, spec.node!)
              pill.setText('sending…')
            },
            'sy-send'
          )
          b.toggleClass('is-retry', st === 'error')
        }
        if ((spec.replies ?? 0) > 0 && canvasFile) {
          if (st === 'resolved')
            this.badgeButton(
              badge,
              'rotate-ccw',
              'Reopen',
              () => void t.reopenCard(canvasFile.path, spec.node!)
            )
          else if (st !== 'working')
            this.badgeButton(
              badge,
              'check',
              'Resolve',
              () => void t.resolveCard(canvasFile.path, spec.node!)
            )
        }
        // Pick another agent for this card.
        this.badgeButton(badge, 'chevron-down', 'Choose agent', () => {
          const menu = new Menu()
          for (const a of this.plugin.settings.agents.filter((x) => x.enabled))
            menu.addItem((i) =>
              i
                .setTitle(a.name)
                .setChecked(a.id === agent.id)
                .onClick(
                  () => canvasFile && void this.plugin.setCardAgent(canvasFile, spec.node!, a.id)
                )
            )
          const r = badge.getBoundingClientRect()
          menu.showAtPosition({ x: r.left, y: r.bottom })
        })
        return
      }
      el.classList.add(`sy-status-${spec.status}`)
      badge.createSpan({
        cls: `sy-pill sy-pill-${spec.status}`,
        text: STATUS_LABEL[spec.status ?? ''] ?? spec.status ?? ''
      })
      const file = this.plugin.index.file(spec.file!)
      if (!file) return
      if (spec.status === 'agent-working')
        this.badgeButton(badge, 'square', 'Stop agent', () => t.stop(file))
      else {
        this.badgeButton(
          badge,
          'send',
          'Send reply (text written at the bottom of the note)',
          () => void t.sendReply(file)
        )
        if (spec.status !== 'resolved')
          this.badgeButton(badge, 'check', 'Resolve thread', () => void t.resolve(file))
      }
      this.badgeButton(
        badge,
        'external-link',
        'Open thread in a tab',
        () => void app.workspace.getLeaf('tab').openFile(file)
      )
      return
    }

    badge.addClass('sy-badge-kind')
    if (spec.file) badge.addClass('sy-badge-file')
    setIcon(badge.createSpan({ cls: 'sy-kind-icon' }), KIND_ICONS[spec.kind] ?? 'tag')
    badge.createSpan({ text: spec.kind })
  }
}
