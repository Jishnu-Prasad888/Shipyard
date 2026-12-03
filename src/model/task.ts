/**
 * What a task line says. Works on board cards (`- [ ] …` in a Kanban file)
 * and on checklist lines in any note.
 *
 *   Fix login #bug @{2026-12-10} @@{14:00} [[Login notes]] owner/repo#12 ^k3x9
 *
 * Dates: `@{YYYY-MM-DD}` (Kanban plugin), `📅 YYYY-MM-DD` (Tasks plugin)
 * and `due:: YYYY-MM-DD` (Dataview) are all read; `@{…}` is written.
 */

import { wikiLinks, type WikiLink } from './links'

export interface TaskMeta {
  /** Text with dates, tags and the block id removed. */
  title: string
  tags: string[]
  /** YYYY-MM-DD */
  due?: string
  /** HH:mm */
  time?: string
  links: WikiLink[]
  blockId?: string
}

const DATE_RES = [
  /(?<!@)@\{(\d{4}-\d{2}-\d{2})\}/,
  /📅\s*(\d{4}-\d{2}-\d{2})/u,
  /\[?due::\s*(\d{4}-\d{2}-\d{2})\]?/
]
const TIME_RE = /@@\{(\d{1,2}:\d{2})\}/
const TAG_RE = /(^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu
const BLOCK_RE = /\s\^([A-Za-z0-9-]+)\s*$/

export function parseTask(text: string): TaskMeta {
  let rest = ` ${text} `
  let due: string | undefined
  for (const re of DATE_RES) {
    const m = re.exec(rest)
    if (m) {
      due ??= m[1]
      rest = rest.replace(re, ' ')
    }
  }
  let time: string | undefined
  const tm = TIME_RE.exec(rest)
  if (tm) {
    time = tm[1].padStart(5, '0')
    rest = rest.replace(TIME_RE, ' ')
  }
  let blockId: string | undefined
  const bm = BLOCK_RE.exec(rest)
  if (bm) {
    blockId = bm[1]
    rest = rest.replace(BLOCK_RE, ' ')
  }
  const tags: string[] = []
  rest = rest.replace(TAG_RE, (_all, pre: string, tag: string) => {
    tags.push(tag)
    return pre
  })
  const links = wikiLinks(rest)
  // Links at the end point to the task's own note; they are not part of its title.
  const trimmed = rest.replace(/(\s*\[\[[^\]]+\]\])+\s*$/, ' ')
  if (trimmed.trim()) rest = trimmed
  const title = rest
    .replace(/\[\[([^\]|#]*)(?:#[^\]|]*)?\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]|#]*)(?:#[^\]|]*)?\]\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return { title, tags, due, time, links, blockId }
}

/** Sets or clears the due date, writing it in Kanban plugin form. */
export function setDue(text: string, due: string | null): string {
  let out = text
  for (const re of DATE_RES) out = out.replace(new RegExp(re.source, 'gu'), '')
  out = out.replace(/\s+/g, ' ').trim()
  if (!due) return out
  const block = BLOCK_RE.exec(` ${out}`)
  if (block) {
    const head = out.slice(0, out.length - block[0].length + 1).trimEnd()
    return `${head} @{${due}} ^${block[1]}`
  }
  return `${out} @{${due}}`
}

export function setTitle(text: string, title: string): string {
  const meta = parseTask(text)
  const parts = [title.trim()]
  for (const t of meta.tags) parts.push(`#${t}`)
  if (meta.due) parts.push(`@{${meta.due}}`)
  if (meta.time) parts.push(`@@{${meta.time}}`)
  // Keep links that the new title does not already contain.
  for (const l of meta.links) {
    const raw = `[[${l.target}${l.subpath ? '#' + l.subpath : ''}${l.alias ? '|' + l.alias : ''}]]`
    if (!title.includes(raw) && !title.includes(l.alias ?? l.target)) parts.push(raw)
  }
  if (meta.blockId) parts.push(`^${meta.blockId}`)
  return parts.filter(Boolean).join(' ')
}

export function setTags(text: string, tags: string[]): string {
  const without = text.replace(TAG_RE, '$1').replace(/\s+/g, ' ').trim()
  const block = BLOCK_RE.exec(` ${without}`)
  const tagText = tags.map((t) => `#${t.replace(/^#/, '').replace(/\s+/g, '-')}`).join(' ')
  if (!tagText) return without
  if (block) {
    const head = without.slice(0, without.length - block[0].length + 1).trimEnd()
    return `${head} ${tagText} ^${block[1]}`
  }
  return `${without} ${tagText}`
}

export function randomBlockId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => chars[b % chars.length]).join('')
}

/** Returns the text with a block id (adding one if needed) and the id. */
export function ensureBlockId(text: string): { text: string; id: string } {
  const meta = parseTask(text)
  if (meta.blockId) return { text, id: meta.blockId }
  const id = randomBlockId()
  return { text: `${text.trimEnd()} ^${id}`, id }
}

export interface Subtask {
  checked: boolean
  text: string
  /** Index into the card body. */
  line: number
}

const SUB_RE = /^[-*+] \[([ xX])\] (.*)$/

export function subtasks(body: string[]): Subtask[] {
  const out: Subtask[] = []
  body.forEach((line, i) => {
    const m = SUB_RE.exec(line)
    if (m) out.push({ checked: m[1] !== ' ', text: m[2], line: i })
  })
  return out
}

/** Card body lines that are notes rather than subtasks. */
export function bodyNotes(body: string[]): string {
  return body
    .filter((l) => !SUB_RE.test(l))
    .join('\n')
    .trim()
}

export function toggleSubtask(body: string[], line: number): string[] {
  const next = [...body]
  const m = SUB_RE.exec(next[line] ?? '')
  if (m) next[line] = `- [${m[1] === ' ' ? 'x' : ' '}] ${m[2]}`
  return next
}

/** Rebuilds a card body from subtasks and notes. */
export function buildBody(subs: { checked: boolean; text: string }[], notes: string): string[] {
  const lines = subs
    .filter((s) => s.text.trim())
    .map((s) => `- [${s.checked ? 'x' : ' '}] ${s.text.trim()}`)
  const n = notes.trim()
  if (n) {
    if (lines.length) lines.push('')
    lines.push(...n.split('\n'))
  }
  return lines
}

/** Notes longer than this move into a note of their own. */
export const INLINE_NOTE_LIMIT = { lines: 8, chars: 600 }

export function notesTooLong(notes: string): boolean {
  const t = notes.trim()
  return t.split('\n').length > INLINE_NOTE_LIMIT.lines || t.length > INLINE_NOTE_LIMIT.chars
}

/** Adds words to a task line, keeping a trailing block id last. */
export function appendText(text: string, piece: string): string {
  const block = BLOCK_RE.exec(` ${text}`)
  if (block) {
    const head = text.slice(0, text.length - block[0].length + 1).trimEnd()
    return `${head} ${piece} ^${block[1]}`
  }
  return `${text.trimEnd()} ${piece}`
}
