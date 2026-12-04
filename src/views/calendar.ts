/**
 * Calendar of tasks by due date, across the vault or one project. Day
 * numbers open that day's daily note (Obsidian's Daily notes plugin), so the
 * calendar sits on top of the journal the vault already has.
 */

import { ItemView, Notice, TFile, normalizePath, type App, type WorkspaceLeaf } from 'obsidian'
import { moment } from '../model/time'
import type ShipyardPlugin from '../main'
import { cssColor } from '../model/colors'
import { todayIso } from '../model/dates'
import type { Project, TaskItem } from '../model/projects'
import { addTask, projectBoard, setTaskDue, toggleTask } from '../model/taskOps'
import { setDue } from '../model/task'
import { ProjectSuggest } from '../modals/ProjectSuggest'
import { promptText } from '../modals/prompt'
import { button, iconButton, taskRow } from './dom'

export const CALENDAR_VIEW = 'shipyard-calendar'

/** Opens (creating if needed) the daily note for a date, using the core Daily notes settings. */
export async function openDailyNote(app: App, day: string) {
  const dn = (app as any).internalPlugins?.getPluginById?.('daily-notes')
  if (!dn?.enabled)
    return void new Notice('Turn on the core “Daily notes” plugin to open notes from the calendar.')
  const opts = dn.instance?.options ?? {}
  const format = opts.format || 'YYYY-MM-DD'
  const name = moment(day, 'YYYY-MM-DD').format(format)
  const path = normalizePath(`${opts.folder ? opts.folder + '/' : ''}${name}.md`)
  let f = app.vault.getAbstractFileByPath(path)
  if (!(f instanceof TFile)) {
    let content = ''
    if (opts.template) {
      const t = app.metadataCache.getFirstLinkpathDest(opts.template, '')
      if (t)
        content = (await app.vault.read(t))
          .replace(/{{\s*date\s*}}/g, name)
          .replace(/{{\s*title\s*}}/g, name)
    }
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
    if (folder && !app.vault.getAbstractFileByPath(folder))
      await app.vault.createFolder(folder).catch(() => undefined)
    f = await app.vault.create(path, content)
  }
  await app.workspace.getLeaf(false).openFile(f as TFile)
}

export class CalendarRenderer {
  month = moment().startOf('month')
  mode: 'month' | 'agenda' = 'month'

  constructor(
    private plugin: ShipyardPlugin,
    private project?: Project,
    private onChange?: () => void
  ) {}

  get app() {
    return this.plugin.app
  }

  async render(root: HTMLElement) {
    root.empty()
    root.addClass('sy-calendar')
    const tasks = (await this.plugin.index.tasks(this.project)).filter((t) => t.meta.due)
    const byDay = new Map<string, TaskItem[]>()
    for (const t of tasks) {
      const list = byDay.get(t.meta.due!) ?? []
      list.push(t)
      byDay.set(t.meta.due!, list)
    }
    const head = root.createDiv({ cls: 'sy-cal-head' })
    iconButton(head, 'chevron-left', 'Previous month', () => {
      this.month = this.month.clone().subtract(1, 'month')
      void this.render(root)
    })
    head.createDiv({ cls: 'sy-cal-title', text: this.month.format('MMMM YYYY') })
    iconButton(head, 'chevron-right', 'Next month', () => {
      this.month = this.month.clone().add(1, 'month')
      void this.render(root)
    })
    button(head, 'Today', () => {
      this.month = moment().startOf('month')
      void this.render(root)
    })
    head.createDiv({ cls: 'sy-spacer' })
    const seg = head.createDiv({ cls: 'sy-seg' })
    for (const m of ['month', 'agenda'] as const) {
      const b = seg.createEl('button', {
        text: m === 'month' ? 'Month' : 'Agenda',
        cls: this.mode === m ? 'is-active' : ''
      })
      b.addEventListener('click', () => {
        this.mode = m
        void this.render(root)
      })
    }
    if (this.mode === 'agenda') return this.agenda(root, tasks)

    const grid = root.createDiv({ cls: 'sy-cal-grid' })
    const weekStart = (moment.localeData() as any).firstDayOfWeek?.() ?? 1
    for (let i = 0; i < 7; i++)
      grid.createDiv({
        cls: 'sy-cal-dow',
        text: moment()
          .day((i + weekStart) % 7)
          .format('ddd')
      })
    const start = this.month.clone().startOf('month')
    while (start.day() !== weekStart) start.subtract(1, 'day')
    const today = todayIso()
    for (let i = 0; i < 42; i++) {
      const d = start.clone().add(i, 'day')
      const key = d.format('YYYY-MM-DD')
      const cell = grid.createDiv({ cls: 'sy-cal-day' })
      if (d.month() !== this.month.month()) cell.addClass('is-other')
      if (key === today) cell.addClass('is-today')
      if (key < today) cell.addClass('is-past')
      const top = cell.createDiv({ cls: 'sy-cal-day-top' })
      const num = top.createEl('a', {
        cls: 'sy-cal-num',
        text: d.format('D'),
        attr: { 'aria-label': 'Open daily note' }
      })
      num.addEventListener('click', () => void openDailyNote(this.app, key))
      iconButton(top, 'plus', 'Add a task on this day', () => void this.addOn(key), 'sy-cal-add')
      const list = cell.createDiv({ cls: 'sy-cal-tasks' })
      for (const t of byDay.get(key) ?? []) this.chip(list, t)
      cell.addEventListener('dragover', (e) => {
        e.preventDefault()
        cell.addClass('is-drop-target')
      })
      cell.addEventListener('dragleave', () => cell.removeClass('is-drop-target'))
      cell.addEventListener('drop', (e) => {
        e.preventDefault()
        cell.removeClass('is-drop-target')
        void this.dropOn(e, key, tasks)
      })
    }
  }

  private chip(list: HTMLElement, t: TaskItem) {
    const project = t.project ? this.plugin.index.project(t.project) : undefined
    const c = list.createDiv({
      cls: `sy-cal-task ${t.checked || t.laneComplete ? 'is-done' : ''}`,
      attr: { draggable: 'true' }
    })
    c.style.setProperty('--sy-proj', cssColor(project?.color))
    c.createSpan({ text: t.meta.title })
    c.setAttr(
      'aria-label',
      `${t.meta.title}${project ? ` — ${project.name}` : ''}${t.laneTitle ? ` · ${t.laneTitle}` : ''}`
    )
    c.addEventListener('dragstart', (e) =>
      e.dataTransfer?.setData('application/x-shipyard-key', t.key)
    )
    c.addEventListener('click', () => this.plugin.openTask(t))
  }

  private async dropOn(e: DragEvent, day: string, tasks: TaskItem[]) {
    const key = e.dataTransfer?.getData('application/x-shipyard-key')
    const fromBoard = e.dataTransfer?.getData('application/x-shipyard-task')
    let task: TaskItem | undefined
    if (key) task = tasks.find((t) => t.key === key)
    else if (fromBoard) {
      const { path, lane, card } = JSON.parse(fromBoard)
      const f = this.plugin.index.file(path)
      if (f)
        task = (await this.plugin.index.tasksIn(f)).find((t) => t.lane === lane && t.card === card)
    }
    if (!task) return
    await setTaskDue(this.app, task, day)
    this.onChange?.()
  }

  private async addOn(day: string) {
    const go = async (p: Project) => {
      const input = await promptText(
        this.app,
        `New task on ${moment(day).format('D MMM')} in ${p.name}`,
        { placeholder: 'What needs doing?' }
      )
      if (!input?.trim()) return
      const board = await projectBoard(this.app, p, this.plugin.index.boards(p))
      await addTask(this.app, board, setDue(input.trim(), day))
      this.onChange?.()
    }
    if (this.project) return go(this.project)
    new ProjectSuggest(this.plugin, (p) => void go(p)).open()
  }

  private agenda(root: HTMLElement, tasks: TaskItem[]) {
    const today = todayIso()
    const open = tasks
      .filter((t) => !t.checked && !t.laneComplete)
      .sort((a, b) => a.meta.due!.localeCompare(b.meta.due!))
    const list = root.createDiv({ cls: 'sy-agenda' })
    if (!open.length)
      return void list.createDiv({
        cls: 'sy-muted',
        text: 'Nothing scheduled. Give tasks a due date to see them here.'
      })
    let current = ''
    for (const t of open) {
      const day = t.meta.due! < today ? 'Overdue' : t.meta.due!
      if (day !== current) {
        current = day
        list.createDiv({
          cls: `sy-agenda-day ${day === 'Overdue' ? 'is-overdue' : ''}`,
          text: day === 'Overdue' ? 'Overdue' : moment(day).format('dddd D MMMM')
        })
      }
      const project = t.project ? this.plugin.index.project(t.project) : undefined
      taskRow(list, t, {
        onToggle: () => void toggleTask(this.app, t).then(() => this.onChange?.()),
        onOpen: () => this.plugin.openTask(t),
        domain: project?.domain,
        showWhere: this.project ? t.laneTitle : project?.name
      })
    }
  }
}

export class CalendarView extends ItemView {
  private renderer: CalendarRenderer
  private projectPath?: string
  private timer = 0

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: ShipyardPlugin
  ) {
    super(leaf)
    this.renderer = new CalendarRenderer(plugin, undefined, () => this.schedule())
  }

  getViewType() {
    return CALENDAR_VIEW
  }
  getIcon() {
    return 'calendar-days'
  }
  getDisplayText() {
    const p = this.projectPath ? this.plugin.index.project(this.projectPath) : undefined
    return p ? `${p.name} calendar` : 'Calendar'
  }

  async setState(state: any, result: any) {
    this.projectPath = state?.project || undefined
    this.renderer = new CalendarRenderer(
      this.plugin,
      this.projectPath ? this.plugin.index.project(this.projectPath) : undefined,
      () => this.schedule()
    )
    await super.setState(state, result)
    this.schedule()
  }
  getState() {
    return { project: this.projectPath ?? '' }
  }

  async onOpen() {
    this.registerEvent(this.app.metadataCache.on('changed', () => this.schedule()))
    this.schedule()
  }

  schedule() {
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.renderer.render(this.contentEl), 150)
  }
}
