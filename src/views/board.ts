/**
 * The Kanban board. Boards are ordinary Markdown files in the Obsidian
 * Kanban plugin's format; this view reads and writes them directly, so the
 * Kanban plugin, the editor and agents all see the same file.
 */

import { FileView, Menu, Notice, TFile, setIcon, type WorkspaceLeaf } from 'obsidian'
import type ShipyardPlugin from '../main'
import { laneColor, tagColor } from '../model/colors'
import {
  addLane,
  moveLane,
  parseBoard,
  removeLane,
  updateCard,
  updateLane,
  type Board,
  type Card
} from '../model/kanban'
import { parseTask, subtasks } from '../model/task'
import { addTask, blockIdFor, deleteTask, editBoard, moveTask } from '../model/taskOps'
import { TaskModal } from '../modals/TaskModal'
import { dueChip, emptyState, icon, iconButton, menuAt, refChips, tagChip } from './dom'

export const BOARD_VIEW = 'shipyard-board'

interface DragState {
  lane: number
  card: number
}

/** Draws a board into an element. Used by the board view and the project view. */
export class BoardRenderer {
  private drag: DragState | null = null
  filter = ''

  constructor(
    private plugin: ShipyardPlugin,
    private file: TFile
  ) {}

  get app() {
    return this.plugin.app
  }

  render(root: HTMLElement, board: Board) {
    root.empty()
    root.addClass('sy-board')
    const project = this.plugin.index.projectOf(this.file.path)
    if (!board.lanes.length) {
      emptyState(root, 'columns-3', 'No columns yet', 'Add a column to start planning.', {
        label: 'Add column',
        run: () => void editBoard(this.app, this.file, (b) => addLane(b, 'To do'))
      })
      return
    }
    const q = this.filter.trim().toLowerCase()
    board.lanes.forEach((lane, li) => {
      const col = root.createDiv({ cls: `sy-lane ${lane.complete ? 'is-complete' : ''}` })
      col.style.setProperty('--sy-lane', laneColor(li, lane.title, lane.complete))
      const head = col.createDiv({ cls: 'sy-lane-head' })
      head.createSpan({ cls: 'sy-lane-dot' })
      const title = head.createSpan({ cls: 'sy-lane-title', text: lane.title })
      head.createSpan({ cls: 'sy-lane-count', text: String(lane.cards.length) })
      title.addEventListener('dblclick', () => this.renameLane(title, li, lane.title))
      iconButton(head, 'more-horizontal', 'Column options', (e) =>
        menuAt(e, (m) => {
          m.addItem((i) =>
            i
              .setTitle('Rename')
              .setIcon('pencil')
              .onClick(() => this.renameLane(title, li, lane.title))
          )
          m.addItem((i) =>
            i
              .setTitle(lane.complete ? 'Cards here are not done' : 'Cards here are done')
              .setIcon('check-check')
              .onClick(
                () =>
                  void editBoard(this.app, this.file, (b) => {
                    const next = updateLane(b, li, { complete: !lane.complete })
                    next.lanes[li].cards = next.lanes[li].cards.map((c) => ({
                      ...c,
                      checked: !lane.complete
                    }))
                    return next
                  })
              )
          )
          if (li > 0)
            m.addItem((i) =>
              i
                .setTitle('Move left')
                .setIcon('arrow-left')
                .onClick(() => void editBoard(this.app, this.file, (b) => moveLane(b, li, li - 1)))
            )
          if (li < board.lanes.length - 1)
            m.addItem((i) =>
              i
                .setTitle('Move right')
                .setIcon('arrow-right')
                .onClick(() => void editBoard(this.app, this.file, (b) => moveLane(b, li, li + 1)))
            )
          m.addSeparator()
          m.addItem((i) =>
            i
              .setTitle(
                lane.cards.length
                  ? `Delete column and its ${lane.cards.length} cards`
                  : 'Delete column'
              )
              .setIcon('trash-2')
              .setWarning(true)
              .onClick(() => void editBoard(this.app, this.file, (b) => removeLane(b, li)))
          )
        })
      )
      const list = col.createDiv({ cls: 'sy-lane-cards' })
      this.dropZone(list, li, () => lane.cards.length)
      lane.cards.forEach((card, ci) => {
        if (q && !`${card.text}\n${card.body.join('\n')}`.toLowerCase().includes(q)) return
        this.card(list, card, li, ci, project?.domain, project?.github)
      })
      const add = col.createDiv({ cls: 'sy-lane-add' })
      const input = add.createEl('input', { type: 'text', attr: { placeholder: 'Add a card' } })
      input.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter' && input.value.trim()) {
          const text = input.value.trim()
          input.value = ''
          await addTask(this.app, this.file, text, { lane: li })
        }
        if (e.key === 'Escape') input.blur()
      })
    })
    const addCol = root.createDiv({ cls: 'sy-lane sy-lane-new' })
    const b = addCol.createEl('button', { cls: 'sy-btn' })
    setIcon(b.createSpan({ cls: 'sy-btn-icon' }), 'plus')
    b.createSpan({ text: 'Add column' })
    b.addEventListener('click', () => {
      b.remove()
      const input = addCol.createEl('input', { type: 'text', attr: { placeholder: 'Column name' } })
      input.focus()
      const done = () => {
        if (input.value.trim())
          void editBoard(this.app, this.file, (bd) => addLane(bd, input.value.trim()))
        else this.plugin.refreshViews()
      }
      input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur())
      input.addEventListener('blur', done)
    })
  }

  private renameLane(el: HTMLElement, lane: number, current: string) {
    const input = createEl('input', { type: 'text', value: current, cls: 'sy-lane-rename' })
    el.replaceWith(input)
    input.focus()
    input.select()
    input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur())
    input.addEventListener('blur', () => {
      const v = input.value.trim()
      if (v && v !== current)
        void editBoard(this.app, this.file, (b) => updateLane(b, lane, { title: v }))
      else input.replaceWith(el)
    })
  }

  private card(
    list: HTMLElement,
    card: Card,
    li: number,
    ci: number,
    domainId?: string,
    repo?: string
  ) {
    const meta = parseTask(card.text)
    const el = list.createDiv({
      cls: `sy-card ${card.checked ? 'is-done' : ''}`,
      attr: { draggable: 'true' }
    })
    if (meta.tags[0]) el.style.setProperty('--sy-accent', tagColor(meta.tags[0]))
    const top = el.createDiv({ cls: 'sy-card-top' })
    const box = top.createEl('input', { type: 'checkbox', cls: 'task-list-item-checkbox' })
    box.checked = card.checked
    box.addEventListener('click', (e) => e.stopPropagation())
    box.addEventListener(
      'change',
      () =>
        void editBoard(this.app, this.file, (b) =>
          updateCard(b, { lane: li, card: ci }, { checked: box.checked })
        )
    )
    top.createDiv({ cls: 'sy-card-title', text: meta.title || '(untitled)' })
    const chips = el.createDiv({ cls: 'sy-card-meta' })
    if (meta.due) dueChip(chips, meta.due, card.checked)
    for (const t of meta.tags) tagChip(chips, t, domainId)
    const subs = subtasks(card.body)
    if (subs.length) {
      const c = chips.createSpan({
        cls: `sy-chip ${subs.every((s) => s.checked) ? 'is-complete' : ''}`
      })
      icon(c, 'list-checks')
      c.createSpan({ text: `${subs.filter((s) => s.checked).length}/${subs.length}` })
    }
    if (meta.links.length)
      icon(chips.createSpan({ cls: 'sy-chip', attr: { 'aria-label': 'Has a note' } }), 'file-text')
    if (meta.blockId && this.plugin.isOnMap(this.file.path, meta.blockId))
      icon(
        chips.createSpan({ cls: 'sy-chip', attr: { 'aria-label': 'On the project map' } }),
        'layout-dashboard'
      )
    refChips(chips, card.text, repo)
    if (!chips.childElementCount) chips.remove()

    el.addEventListener('click', () => new TaskModal(this.plugin, this.file, li, ci).open())
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      menuAt(e, (m) => this.cardMenu(m, card, li, ci))
    })
    el.addEventListener('dragstart', (e) => {
      this.drag = { lane: li, card: ci }
      el.addClass('is-dragging')
      e.dataTransfer?.setData('text/plain', meta.title)
      e.dataTransfer?.setData(
        'application/x-shipyard-task',
        JSON.stringify({ path: this.file.path, lane: li, card: ci })
      )
    })
    el.addEventListener('dragend', () => {
      el.removeClass('is-dragging')
      this.drag = null
    })
    // Dropping on a card inserts before it.
    el.addEventListener('dragover', (e) => {
      if (!this.drag) return
      e.preventDefault()
      e.stopPropagation()
      const r = el.getBoundingClientRect()
      const after = e.clientY > r.top + r.height / 2
      el.toggleClass('drop-before', !after)
      el.toggleClass('drop-after', after)
    })
    el.addEventListener('dragleave', () => el.removeClass('drop-before', 'drop-after'))
    el.addEventListener('drop', (e) => {
      if (!this.drag) return
      e.preventDefault()
      e.stopPropagation()
      const after = el.hasClass('drop-after')
      el.removeClass('drop-before', 'drop-after')
      const from = this.drag
      this.drag = null
      void moveTask(this.app, this.file, from, li, ci + (after ? 1 : 0))
    })
  }

  private dropZone(list: HTMLElement, li: number, count: () => number) {
    list.addEventListener('dragover', (e) => {
      if (!this.drag) return
      e.preventDefault()
      list.addClass('is-drop-target')
    })
    list.addEventListener('dragleave', (e) => {
      if (!list.contains(e.relatedTarget as Node)) list.removeClass('is-drop-target')
    })
    list.addEventListener('drop', (e) => {
      list.removeClass('is-drop-target')
      if (!this.drag) return
      e.preventDefault()
      const from = this.drag
      this.drag = null
      void moveTask(this.app, this.file, from, li, count())
    })
  }

  private cardMenu(m: Menu, card: Card, li: number, ci: number) {
    const meta = parseTask(card.text)
    m.addItem((i) =>
      i
        .setTitle('Edit')
        .setIcon('pencil')
        .onClick(() => new TaskModal(this.plugin, this.file, li, ci).open())
    )
    m.addItem((i) =>
      i
        .setTitle('Ask an agent')
        .setIcon('bot')
        .onClick(async () =>
          this.plugin.askAboutTask(
            this.file,
            meta.title,
            null,
            await blockIdFor(this.app, this.file, li, ci)
          )
        )
    )
    m.addItem((i) =>
      i
        .setTitle('Put on the project map')
        .setIcon('layout-dashboard')
        .onClick(async () => {
          const id = await blockIdFor(this.app, this.file, li, ci)
          if (id) await this.plugin.putOnMap(this.file, `#^${id}`)
        })
    )
    m.addItem((i) =>
      i
        .setTitle('Copy embed link')
        .setIcon('link')
        .onClick(async () => {
          const id = await blockIdFor(this.app, this.file, li, ci)
          await navigator.clipboard.writeText(`![[${this.file.basename}#^${id}]]`)
          new Notice('Copied. Paste it into a note to show this task there.')
        })
    )
    m.addSeparator()
    m.addItem((i) =>
      i
        .setTitle('Delete')
        .setIcon('trash-2')
        .setWarning(true)
        .onClick(() => void deleteTask(this.app, this.file, { lane: li, card: ci }))
    )
  }
}

/** A board file opened as a board. */
export class BoardView extends FileView {
  private renderer: BoardRenderer | null = null
  private boardEl!: HTMLElement
  private searchEl!: HTMLInputElement
  private timer = 0

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: ShipyardPlugin
  ) {
    super(leaf)
    this.navigation = true
  }

  getViewType() {
    return BOARD_VIEW
  }
  getIcon() {
    return 'square-kanban'
  }
  getDisplayText() {
    return this.file?.basename ?? 'Board'
  }
  canAcceptExtension(ext: string) {
    return ext === 'md'
  }

  async onOpen() {
    this.contentEl.addClass('sy-board-view')
    const bar = this.contentEl.createDiv({ cls: 'sy-toolbar' })
    this.searchEl = bar.createEl('input', {
      type: 'search',
      cls: 'sy-search',
      attr: { placeholder: 'Filter cards' }
    })
    this.searchEl.addEventListener('input', () => {
      if (this.renderer) this.renderer.filter = this.searchEl.value
      void this.draw()
    })
    bar.createDiv({ cls: 'sy-spacer' })
    this.boardEl = this.contentEl.createDiv({ cls: 'sy-board-wrap' })
    this.addAction(
      'file-text',
      'Edit as Markdown',
      () => void this.plugin.openAsMarkdown(this.leaf, this.file)
    )
    this.addAction(
      'calendar',
      'Calendar',
      () =>
        void this.plugin.openCalendar(
          this.file ? this.plugin.index.projectOf(this.file.path)?.path : undefined
        )
    )
    this.addAction('layout-dashboard', 'Project map', () => {
      const p = this.file ? this.plugin.index.projectOf(this.file.path) : undefined
      if (p) void this.plugin.openMap(p)
      else new Notice('This board is not in a project folder.')
    })
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f === this.file) this.schedule()
      })
    )
  }

  private schedule() {
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.draw(), 60)
  }

  async onLoadFile(file: TFile) {
    this.renderer = new BoardRenderer(this.plugin, file)
    this.renderer.filter = this.searchEl?.value ?? ''
    await this.draw()
  }

  async onUnloadFile() {
    this.renderer = null
    this.boardEl?.empty()
  }

  async draw() {
    if (!this.file || !this.renderer) return
    const scroll = this.boardEl.scrollLeft
    const board = parseBoard(await this.app.vault.cachedRead(this.file))
    this.renderer.render(this.boardEl, board)
    this.boardEl.scrollLeft = scroll
  }
}
