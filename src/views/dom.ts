/** Small DOM helpers shared by Shipyard's views. */

import { Menu, setIcon, setTooltip } from 'obsidian'
import { tagIcon } from '../domains'
import { tagColor } from '../model/colors'
import { dueLabel, dueState } from '../model/dates'
import { findRefs, refLabel, refUrl } from '../model/github'
import type { TaskItem } from '../model/projects'

export function iconButton(
  parent: HTMLElement,
  icon: string,
  label: string,
  onClick: (e: MouseEvent) => void,
  cls = ''
): HTMLButtonElement {
  const b = parent.createEl('button', {
    cls: `clickable-icon sy-icon-btn ${cls}`.trim(),
    attr: { 'aria-label': label }
  })
  setIcon(b, icon)
  b.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick(e)
  })
  return b
}

export function button(
  parent: HTMLElement,
  text: string,
  onClick: (e: MouseEvent) => void,
  opts: { icon?: string; cta?: boolean; cls?: string } = {}
) {
  const b = parent.createEl('button', {
    cls: `sy-btn ${opts.cta ? 'mod-cta' : ''} ${opts.cls ?? ''}`.trim()
  })
  if (opts.icon) setIcon(b.createSpan({ cls: 'sy-btn-icon' }), opts.icon)
  b.createSpan({ text })
  b.addEventListener('click', onClick)
  return b
}

export function icon(parent: HTMLElement, name: string, cls = 'sy-i'): HTMLElement {
  const s = parent.createSpan({ cls })
  setIcon(s, name)
  return s
}

export function dueChip(parent: HTMLElement, due: string, done = false) {
  const st = done ? 'done' : dueState(due)
  const c = parent.createSpan({ cls: `sy-chip sy-due sy-due-${st}` })
  icon(c, 'calendar')
  c.createSpan({ text: dueLabel(due) })
  setTooltip(c, due)
  return c
}

export function tagChip(parent: HTMLElement, tag: string, domainId?: string) {
  const c = parent.createSpan({ cls: 'sy-chip sy-tag' })
  c.style.setProperty('--sy-tag', tagColor(tag))
  const ic = tagIcon(tag, domainId)
  if (ic) icon(c, ic)
  c.createSpan({ text: tag })
  return c
}

export function refChips(parent: HTMLElement, text: string, repo?: string | null) {
  for (const r of findRefs(text, repo)) {
    const a = parent.createEl('a', { cls: 'sy-chip sy-ref', href: refUrl(r) })
    icon(a, r.kind === 'commit' ? 'git-commit-horizontal' : 'github')
    a.createSpan({ text: refLabel(r, repo) })
    a.addEventListener('click', (e) => e.stopPropagation())
  }
}

/** One-line task row used in lists (home, calendar agenda, project overview). */
export function taskRow(
  parent: HTMLElement,
  t: TaskItem,
  opts: { onToggle: () => void; onOpen: () => void; domain?: string; showWhere?: string }
) {
  const row = parent.createDiv({ cls: `sy-task-row ${t.checked ? 'is-done' : ''}` })
  const box = row.createEl('input', { type: 'checkbox', cls: 'task-list-item-checkbox' })
  box.checked = t.checked
  box.addEventListener('click', (e) => {
    e.stopPropagation()
    opts.onToggle()
  })
  const body = row.createDiv({ cls: 'sy-task-row-body' })
  body.createSpan({ cls: 'sy-task-row-title', text: t.meta.title || '(untitled)' })
  const meta = body.createSpan({ cls: 'sy-task-row-meta' })
  if (t.meta.due) dueChip(meta, t.meta.due, t.checked)
  for (const tag of t.meta.tags.slice(0, 3)) tagChip(meta, tag, opts.domain)
  if (opts.showWhere) meta.createSpan({ cls: 'sy-muted', text: opts.showWhere })
  row.addEventListener('click', () => opts.onOpen())
  return row
}

export function menuAt(e: MouseEvent, build: (m: Menu) => void) {
  const m = new Menu()
  build(m)
  m.showAtMouseEvent(e)
}

export function emptyState(
  parent: HTMLElement,
  iconName: string,
  title: string,
  text: string,
  action?: { label: string; run: () => void }
) {
  const box = parent.createDiv({ cls: 'sy-empty-state' })
  icon(box, iconName, 'sy-empty-icon')
  box.createDiv({ cls: 'sy-empty-title', text: title })
  box.createDiv({ cls: 'sy-empty-text', text })
  if (action) button(box, action.label, () => action.run(), { cta: true })
  return box
}

export function progressBar(parent: HTMLElement, done: number, total: number, color?: string) {
  const wrap = parent.createDiv({ cls: 'sy-progress' })
  const bar = wrap.createDiv({ cls: 'sy-progress-bar' })
  bar.style.width = total ? `${Math.round((done / total) * 100)}%` : '0%'
  if (color) bar.style.background = color
  wrap.setAttr('aria-label', `${done} of ${total} done`)
  return wrap
}
