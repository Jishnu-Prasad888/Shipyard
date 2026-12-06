/**
 * Editing one board card: title, column, due date, tags, checklist and
 * notes, plus the links into the rest of Shipyard (its note, the map, an
 * agent). Every change is written to the board file straight away.
 */

import { Modal, Notice, Setting, TFile, normalizePath, setIcon } from 'obsidian'
import type ShipyardPlugin from '../main'
import { parseBoard, updateCard, type Board } from '../model/kanban'
import {
  bodyNotes,
  buildBody,
  notesTooLong,
  parseTask,
  setDue,
  setTags,
  setTitle,
  subtasks,
  appendText
} from '../model/task'
import { blockIdFor, deleteTask, editBoard, moveTask } from '../model/taskOps'
import { iconButton, refChips, tagChip } from '../views/dom'

export class TaskModal extends Modal {
  private board!: Board
  private saving: Promise<unknown> = Promise.resolve()

  constructor(
    private plugin: ShipyardPlugin,
    private file: TFile,
    private lane: number,
    private card: number
  ) {
    super(plugin.app)
  }

  private get c() {
    return this.board.lanes[this.lane]?.cards[this.card]
  }

  async onOpen() {
    this.modalEl.addClass('sy-task-modal')
    this.board = parseBoard(await this.app.vault.read(this.file))
    if (!this.c) {
      new Notice('That card is no longer on the board.')
      return this.close()
    }
    this.render()
  }

  /** Applies a change to the card and saves. */
  private change(fn: (b: Board) => Board, rerender = false) {
    this.board = fn(this.board)
    const at = { lane: this.lane, card: this.card }
    const card = this.board.lanes[at.lane].cards[at.card]
    this.saving = this.saving.then(() =>
      editBoard(this.app, this.file, (b) => updateCard(b, at, { ...card }))
    )
    if (rerender) this.render()
  }

  private render() {
    const { contentEl } = this
    contentEl.empty()
    const card = this.c
    const meta = parseTask(card.text)
    const project = this.plugin.index.projectOf(this.file.path)

    // Title row with checkbox.
    const head = contentEl.createDiv({ cls: 'sy-task-head' })
    const box = head.createEl('input', { type: 'checkbox', cls: 'task-list-item-checkbox' })
    box.checked = card.checked
    box.addEventListener('change', () =>
      this.change((b) =>
        updateCard(b, { lane: this.lane, card: this.card }, { checked: box.checked })
      )
    )
    const title = head.createEl('textarea', {
      cls: 'sy-task-title',
      attr: { rows: '1', placeholder: 'Task title' }
    })
    title.value = meta.title
    const fit = () => {
      title.style.height = 'auto'
      title.style.height = `${title.scrollHeight}px`
    }
    window.setTimeout(fit, 0)
    title.addEventListener('input', fit)
    title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        title.blur()
      }
    })
    title.addEventListener('blur', () => {
      const v = title.value.trim()
      if (v && v !== meta.title)
        this.change((b) =>
          updateCard(b, { lane: this.lane, card: this.card }, { text: setTitle(this.c.text, v) })
        )
    })

    const where = contentEl.createDiv({ cls: 'sy-task-where' })
    where.createSpan({ text: `${project ? project.name + ' · ' : ''}${this.file.basename}` })
    refChips(where, card.text + '\n' + card.body.join('\n'), project?.github)

    // Column, due date, tags.
    new Setting(contentEl).setName('Column').addDropdown((d) => {
      this.board.lanes.forEach((l, i) => d.addOption(String(i), l.title))
      d.setValue(String(this.lane)).onChange(async (v) => {
        const to = Number(v)
        await this.saving
        const next = await moveTask(this.app, this.file, { lane: this.lane, card: this.card }, to)
        if (next) {
          this.board = next
          this.lane = to
          this.card = next.lanes[to].cards.length - 1
          this.render()
        }
      })
    })
    new Setting(contentEl)
      .setName('Due')
      .addText((t) => {
        t.inputEl.type = 'date'
        t.setValue(meta.due ?? '').onChange((v) =>
          this.change((b) =>
            updateCard(
              b,
              { lane: this.lane, card: this.card },
              { text: setDue(this.c.text, v || null) }
            )
          )
        )
      })
      .addExtraButton((b) =>
        b
          .setIcon('x')
          .setTooltip('Clear date')
          .onClick(() =>
            this.change(
              (bd) =>
                updateCard(
                  bd,
                  { lane: this.lane, card: this.card },
                  { text: setDue(this.c.text, null) }
                ),
              true
            )
          )
      )
    const tags = new Setting(contentEl).setName('Tags').setDesc('Separated by spaces or commas.')
    const chips = tags.descEl.createDiv({ cls: 'sy-chips' })
    for (const tag of meta.tags) tagChip(chips, tag, project?.domain)
    tags.addText((t) =>
      t
        .setPlaceholder('bug urgent')
        .setValue(meta.tags.join(' '))
        .onChange((v) => {
          const list = v
            .split(/[\s,]+/)
            .map((x) => x.replace(/^#/, ''))
            .filter(Boolean)
          this.change((b) =>
            updateCard(
              b,
              { lane: this.lane, card: this.card },
              { text: setTags(this.c.text, list) }
            )
          )
        })
    )

    // Checklist.
    const subs = subtasks(card.body)
    const list = contentEl.createDiv({ cls: 'sy-checklist' })
    list.createDiv({
      cls: 'sy-section-title',
      text: `Checklist${subs.length ? ` (${subs.filter((s) => s.checked).length}/${subs.length})` : ''}`
    })
    const saveSubs = (items: { checked: boolean; text: string }[], rerender = true) =>
      this.change(
        (b) =>
          updateCard(
            b,
            { lane: this.lane, card: this.card },
            { body: buildBody(items, bodyNotes(this.c.body)) }
          ),
        rerender
      )
    subs.forEach((s, i) => {
      const row = list.createDiv({ cls: 'sy-check-row' })
      const cb = row.createEl('input', { type: 'checkbox', cls: 'task-list-item-checkbox' })
      cb.checked = s.checked
      cb.addEventListener('change', () =>
        saveSubs(
          subs.map((x, j) => (j === i ? { ...x, checked: cb.checked } : x)),
          false
        )
      )
      const input = row.createEl('input', { type: 'text', value: s.text })
      input.addEventListener('change', () =>
        saveSubs(
          subs.map((x, j) => (j === i ? { ...x, text: input.value } : x)),
          false
        )
      )
      iconButton(row, 'x', 'Remove', () => saveSubs(subs.filter((_, j) => j !== i)))
    })
    const add = list.createEl('input', {
      type: 'text',
      cls: 'sy-check-add',
      attr: { placeholder: 'Add an item and press Enter' }
    })
    add.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && add.value.trim())
        saveSubs([...subs, { checked: false, text: add.value.trim() }])
    })

    // Notes (short ones stay in the card; long ones move to a note).
    const notesWrap = contentEl.createDiv({ cls: 'sy-task-notes' })
    notesWrap.createDiv({ cls: 'sy-section-title', text: 'Notes' })
    const notes = notesWrap.createEl('textarea', {
      attr: {
        rows: '4',
        placeholder: 'Short notes stay with the card. Longer ones get their own note.'
      }
    })
    notes.value = bodyNotes(card.body)
    notes.addEventListener('change', async () => {
      if (notesTooLong(notes.value) && !meta.links.length) {
        await this.moveNotesToNote(notes.value)
        return
      }
      this.change((b) =>
        updateCard(
          b,
          { lane: this.lane, card: this.card },
          { body: buildBody(subtasks(this.c.body), notes.value) }
        )
      )
    })

    const own = meta.links
      .map((l) => this.app.metadataCache.getFirstLinkpathDest(l.target, this.file.path))
      .find(Boolean)

    // Actions.
    const actions = contentEl.createDiv({ cls: 'sy-task-actions' })
    const act = (icon: string, text: string, fn: () => void, cls = '') => {
      const b = actions.createEl('button', { cls: `sy-btn ${cls}` })
      setIcon(b.createSpan({ cls: 'sy-btn-icon' }), icon)
      b.createSpan({ text })
      b.addEventListener('click', fn)
    }
    act(
      own ? 'file-text' : 'file-plus',
      own ? 'Open note' : 'Make a note',
      () => void (own ? this.openNote(own) : this.makeNote())
    )
    act('bot', 'Ask agent', () => void this.askAgent())
    act('layout-dashboard', 'Put on map', () => void this.putOnMap())
    act('link', 'Copy link', () => void this.copyLink())
    act('trash-2', 'Delete', () => void this.remove(), 'mod-warning')
  }

  private async blockId(): Promise<string | null> {
    await this.saving
    const id = await blockIdFor(this.app, this.file, this.lane, this.card)
    this.board = parseBoard(await this.app.vault.read(this.file))
    return id
  }

  private async openNote(f: TFile) {
    this.close()
    await this.app.workspace.getLeaf('tab').openFile(f)
  }

  private noteFolder(): string {
    const project = this.plugin.index.projectOf(this.file.path)
    return project?.folder ? `${project.folder}/Notes` : (this.file.parent?.path ?? '')
  }

  private async makeNote(content = '') {
    await this.saving
    const meta = parseTask(this.c.text)
    const folder = this.noteFolder()
    if (folder) await this.plugin.threads.ensureFolder(folder)
    const base =
      meta.title
        .replace(/[\\/:*?"<>|#^[\]]/g, '')
        .slice(0, 80)
        .trim() || 'Task'
    let path = normalizePath(`${folder}/${base}.md`)
    for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++)
      path = normalizePath(`${folder}/${base} ${i}.md`)
    const id = await this.blockId()
    const back = id
      ? `[[${this.file.basename}#^${id}|${this.file.basename}]]`
      : `[[${this.file.basename}]]`
    const f = await this.app.vault.create(
      path,
      `---\ntask: "${back.replace(/"/g, '\\"')}"\n---\n# ${meta.title}\n\n${content}\n`
    )
    this.change((b) =>
      updateCard(
        b,
        { lane: this.lane, card: this.card },
        { text: appendText(this.c.text, `[[${f.basename}]]`) }
      )
    )
    await this.saving
    await this.openNote(f)
  }

  private async moveNotesToNote(text: string) {
    this.change((b) =>
      updateCard(
        b,
        { lane: this.lane, card: this.card },
        { body: buildBody(subtasks(this.c.body), '') }
      )
    )
    new Notice('These notes are long, so they now live in a note of their own.')
    await this.makeNote(text)
  }

  private async askAgent() {
    this.close()
    this.plugin.askAboutTask(this.file, parseTask(this.c.text).title, null, await this.blockId())
  }

  private async putOnMap() {
    const id = await this.blockId()
    if (!id) return
    await this.plugin.putOnMap(this.file, `#^${id}`)
  }

  private async copyLink() {
    const id = await this.blockId()
    await navigator.clipboard.writeText(`![[${this.file.basename}#^${id}]]`)
    new Notice('Link copied. Paste it into any note to show this task there.')
  }

  private async remove() {
    await this.saving
    await deleteTask(this.app, this.file, { lane: this.lane, card: this.card })
    this.close()
  }
}
