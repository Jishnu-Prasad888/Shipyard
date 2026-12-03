/** The Shipyard home: every project, what is due, and which agents are waiting on you. */

import { ItemView, type WorkspaceLeaf } from 'obsidian'
import { moment } from '../model/time'
import type ShipyardPlugin from '../main'
import { domain } from '../domains'
import { cssColor } from '../model/colors'
import { iso, todayIso } from '../model/dates'
import { toggleTask } from '../model/taskOps'
import { GoogleDocModal } from '../modals/GoogleDocModal'
import { NewProjectModal } from '../modals/NewProjectModal'
import { button, emptyState, icon, progressBar, taskRow } from './dom'

export const HOME_VIEW = 'shipyard-home'

export class HomeView extends ItemView {
  private timer = 0

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: ShipyardPlugin
  ) {
    super(leaf)
  }

  getViewType() {
    return HOME_VIEW
  }
  getIcon() {
    return 'ship'
  }
  getDisplayText() {
    return 'Shipyard'
  }

  async onOpen() {
    this.contentEl.addClass('sy-home')
    this.registerEvent(this.app.metadataCache.on('changed', () => this.schedule()))
    this.registerEvent(this.app.vault.on('delete', () => this.schedule()))
    this.registerEvent(this.app.vault.on('rename', () => this.schedule()))
    this.schedule()
  }

  schedule() {
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.render(), 200)
  }

  async render() {
    const root = this.contentEl
    const scroll = root.scrollTop
    root.empty()
    const head = root.createDiv({ cls: 'sy-home-head' })
    const h = head.createDiv()
    h.createDiv({ cls: 'sy-h1', text: 'Shipyard' })
    h.createDiv({ cls: 'sy-muted', text: moment().format('dddd D MMMM') })
    head.createDiv({ cls: 'sy-spacer' })
    button(head, 'Google Doc', () => new GoogleDocModal(this.plugin).open(), { icon: 'file-input' })
    button(head, 'Calendar', () => void this.plugin.openCalendar(), { icon: 'calendar-days' })
    button(head, 'New project', () => new NewProjectModal(this.plugin).open(), {
      icon: 'plus',
      cta: true
    })

    const projects = this.plugin.index.projects()
    if (!projects.length) {
      emptyState(
        root,
        'ship',
        'No projects yet',
        'A project is a folder with a note, a board, a map and diagrams — all plain files in this vault. Pick a kind (software, electrical, mechanical…) and Shipyard sets up the columns, icons and agent advice for it.',
        { label: 'Create your first project', run: () => new NewProjectModal(this.plugin).open() }
      )
      return
    }

    const grid = root.createDiv({ cls: 'sy-project-grid' })
    for (const p of projects) {
      const card = grid.createDiv({ cls: 'sy-project-card' })
      card.style.setProperty('--sy-proj', cssColor(p.color))
      const top = card.createDiv({ cls: 'sy-project-card-top' })
      icon(top, p.icon, 'sy-project-icon')
      const t = top.createDiv()
      t.createDiv({ cls: 'sy-project-card-name', text: p.name })
      t.createDiv({ cls: 'sy-muted', text: domain(p.domain).label })
      const prog = await this.plugin.index.progress(p)
      const stats = card.createDiv({ cls: 'sy-project-card-stats' })
      stats.createSpan({ text: prog.total ? `${prog.done} of ${prog.total} done` : 'No tasks yet' })
      if (p.github) {
        const g = stats.createSpan({ cls: 'sy-muted' })
        icon(g, 'github')
        g.createSpan({ text: p.github.split('/')[1] })
      }
      progressBar(card, prog.done, prog.total, cssColor(p.color))
      card.addEventListener('click', () => void this.plugin.openProject(p.path))
    }

    const cols = root.createDiv({ cls: 'sy-home-cols' })
    const today = todayIso()
    const soon = iso(new Date(Date.now() + 7 * 864e5))
    const tasks = (await this.plugin.index.tasks())
      .filter((t) => !t.checked && !t.laneComplete && t.meta.due && t.meta.due <= soon)
      .sort((a, b) => a.meta.due!.localeCompare(b.meta.due!))
    const dueSec = cols.createDiv({ cls: 'sy-section' })
    const dh = dueSec.createDiv({ cls: 'sy-section-title' })
    icon(dh, 'calendar-clock')
    dh.createSpan({ text: 'Due this week' })
    if (!tasks.length)
      dueSec.createDiv({ cls: 'sy-muted', text: 'Nothing due in the next seven days.' })
    for (const t of tasks) {
      const p = t.project ? this.plugin.index.project(t.project) : undefined
      taskRow(dueSec, t, {
        onToggle: () => void toggleTask(this.app, t),
        onOpen: () => this.plugin.openTask(t),
        domain: p?.domain,
        showWhere: `${t.meta.due! < today ? 'overdue · ' : ''}${p?.name ?? t.path.split('/').pop()}`
      })
    }

    const threads = this.plugin.threads.allThreads().filter((t) => t.status !== 'resolved')
    const thSec = cols.createDiv({ cls: 'sy-section' })
    const th = thSec.createDiv({ cls: 'sy-section-title' })
    icon(th, 'messages-square')
    th.createSpan({ text: 'Agents' })
    if (!threads.length)
      thSec.createDiv({
        cls: 'sy-muted',
        text: 'No open conversations. Ask an agent from a task, a project, a file or a comm: card on a map.'
      })
    for (const t of threads.slice(0, 10)) {
      const row = thSec.createDiv({ cls: `sy-link-row sy-status-${t.status}` })
      icon(
        row,
        t.status === 'agent-working'
          ? 'loader'
          : t.status === 'error'
            ? 'alert-triangle'
            : 'message-circle'
      )
      const a = row.createEl('a', { text: t.title })
      a.addEventListener('click', () => void this.app.workspace.getLeaf('tab').openFile(t.file))
      row.createSpan({
        cls: 'sy-muted',
        text:
          t.status === 'agent-working' ? 'working' : t.status === 'error' ? 'failed' : 'your turn'
      })
    }
    root.scrollTop = scroll
  }
}
