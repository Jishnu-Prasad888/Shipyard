/**
 * Boards are Markdown files in the Obsidian Kanban plugin's format, so the
 * same file opens as a board in Obsidian:
 *
 *   ---
 *   kanban-plugin: board
 *   ---
 *
 *   ## To do
 *
 *   - [ ] Fix login bug #bug @{2026-12-10}
 *   	- [ ] Reproduce on Safari
 *   	Short notes stay indented under the card.
 *
 *   ## Done
 *
 *   **Complete**
 *   - [x] Write spec
 *
 * Every column and card is in this one file. A card only gets its own note
 * when its notes grow long (it then links to it with [[Note name]]).
 * Lines this parser does not understand are kept and written back as-is.
 */

import { parseFrontmatter } from './frontmatter'

export interface Card {
  checked: boolean
  /** The card's first line, after `- [ ] `. Holds title, tags, date, links. */
  text: string
  /** Indented lines under the card (subtasks, short notes), de-indented. */
  body: string[]
}

export interface Lane {
  title: string
  /** Kanban plugin "mark cards in this list as complete". */
  complete: boolean
  cards: Card[]
  /** Other lines inside the lane (kept so nothing is lost). */
  extra: string[]
}

export interface Board {
  /** The front matter block exactly as written (including the --- lines). */
  frontmatter: string
  /** Lines before the first column heading. */
  preamble: string[]
  lanes: Lane[]
  /** Everything from the `***` archive divider on, kept verbatim. */
  archive: string
  /** The `%% kanban:settings` block, kept verbatim. */
  settings: string
}

export const KANBAN_KEY = 'kanban-plugin'

export function isBoardText(text: string): boolean {
  if (!text.startsWith('---')) return false
  return KANBAN_KEY in parseFrontmatter(text).data
}

const CARD_RE = /^[-*+] \[([ xX])\] ?(.*)$/
const LANE_RE = /^## +(.*?)\s*$/
const COMPLETE_RE = /^\*\*Complete\*\*\s*$/

function dedent(line: string): string {
  if (line.startsWith('\t')) return line.slice(1)
  const m = /^ {1,4}/.exec(line)
  return m ? line.slice(m[0].length) : line
}

export function parseBoard(text: string): Board {
  const src = text.replace(/\r\n/g, '\n')
  let frontmatter = ''
  let rest = src
  const fm = /^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/.exec(src)
  if (fm) {
    frontmatter = fm[0].replace(/\n$/, '')
    rest = src.slice(fm[0].length)
  }

  let settings = ''
  const settingsAt = rest.search(/^%% kanban:settings/m)
  if (settingsAt >= 0) {
    settings = rest.slice(settingsAt).trimEnd()
    rest = rest.slice(0, settingsAt)
  }

  let archive = ''
  const archiveAt = rest.search(/^\*\*\*\s*$/m)
  if (archiveAt >= 0) {
    archive = rest.slice(archiveAt).trimEnd()
    rest = rest.slice(0, archiveAt)
  }

  const board: Board = { frontmatter, preamble: [], lanes: [], archive, settings }
  let lane: Lane | null = null
  let card: Card | null = null
  let blanks = 0

  for (const line of rest.split('\n')) {
    const laneMatch = LANE_RE.exec(line)
    if (laneMatch) {
      lane = { title: laneMatch[1], complete: false, cards: [], extra: [] }
      board.lanes.push(lane)
      card = null
      blanks = 0
      continue
    }
    if (!lane) {
      if (line.trim()) board.preamble.push(line)
      continue
    }
    if (COMPLETE_RE.test(line)) {
      lane.complete = true
      continue
    }
    const cardMatch = CARD_RE.exec(line)
    if (cardMatch) {
      card = { checked: cardMatch[1] !== ' ', text: cardMatch[2].trimEnd(), body: [] }
      lane.cards.push(card)
      blanks = 0
      continue
    }
    if (!line.trim()) {
      // Blank lines between cards are layout; inside a card's body they
      // are kept when more indented lines follow.
      blanks += 1
      continue
    }
    if (card && /^(\t| {2,})/.test(line)) {
      for (; blanks > 0; blanks--) card.body.push('')
      card.body.push(dedent(line).trimEnd())
      continue
    }
    blanks = 0
    card = null
    lane.extra.push(line)
  }
  return board
}

export function serializeCard(card: Card): string {
  const lines = [`- [${card.checked ? 'x' : ' '}] ${card.text}`.trimEnd()]
  for (const b of card.body) lines.push(b ? `\t${b}` : '\t')
  // Trailing empty body lines would read back as nothing; drop them.
  while (lines.length > 1 && lines[lines.length - 1] === '\t') lines.pop()
  return lines.join('\n')
}

export function serializeBoard(board: Board): string {
  const parts: string[] = []
  parts.push(board.frontmatter || `---\n\n${KANBAN_KEY}: board\n\n---`)
  if (board.preamble.length) parts.push(board.preamble.join('\n'))
  for (const lane of board.lanes) {
    const lines: string[] = [`## ${lane.title}`, '']
    if (lane.complete) lines.push('**Complete**')
    for (const card of lane.cards) lines.push(serializeCard(card))
    if (lane.extra.length) {
      if (lane.cards.length) lines.push('')
      lines.push(...lane.extra)
    }
    parts.push(lines.join('\n').trimEnd())
  }
  if (board.archive) parts.push(board.archive)
  let out = parts.join('\n\n') + '\n'
  if (board.settings) out += `\n\n\n${board.settings}\n`
  return out
}

export function newBoard(lanes: string[] = ['To do', 'Doing', 'Done']): Board {
  return {
    frontmatter: `---\n\n${KANBAN_KEY}: board\n\n---`,
    preamble: [],
    lanes: lanes.map((title, i) => ({
      title,
      complete: i === lanes.length - 1 && lanes.length > 1,
      cards: [],
      extra: []
    })),
    archive: '',
    settings: '%% kanban:settings\n```\n{"kanban-plugin":"board"}\n```\n%%'
  }
}

// ── Editing helpers (return new boards; the input is not changed) ──

const clone = (b: Board): Board => ({
  ...b,
  lanes: b.lanes.map((l) => ({ ...l, cards: l.cards.map((c) => ({ ...c, body: [...c.body] })) }))
})

export function moveCard(
  board: Board,
  from: { lane: number; card: number },
  to: { lane: number; index: number }
): Board {
  const next = clone(board)
  const [card] = next.lanes[from.lane].cards.splice(from.card, 1)
  if (!card) return board
  let index = to.index
  if (from.lane === to.lane && from.card < index) index -= 1
  const target = next.lanes[to.lane]
  index = Math.max(0, Math.min(index, target.cards.length))
  // Moving into or out of a "complete" lane ticks or unticks the card.
  if (target.complete) card.checked = true
  else if (next.lanes[from.lane].complete) card.checked = false
  target.cards.splice(index, 0, card)
  return next
}

export function updateCard(
  board: Board,
  at: { lane: number; card: number },
  patch: Partial<Card>
): Board {
  const next = clone(board)
  const card = next.lanes[at.lane]?.cards[at.card]
  if (!card) return board
  Object.assign(card, patch)
  return next
}

export function addCard(board: Board, lane: number, text: string, atTop = false): Board {
  const next = clone(board)
  const target = next.lanes[lane]
  if (!target) return board
  const card: Card = { checked: target.complete, text: text.trim(), body: [] }
  if (atTop) target.cards.unshift(card)
  else target.cards.push(card)
  return next
}

export function removeCard(board: Board, at: { lane: number; card: number }): Board {
  const next = clone(board)
  next.lanes[at.lane]?.cards.splice(at.card, 1)
  return next
}

export function addLane(board: Board, title: string): Board {
  const next = clone(board)
  next.lanes.push({ title: title.trim() || 'Untitled', complete: false, cards: [], extra: [] })
  return next
}

export function updateLane(board: Board, lane: number, patch: Partial<Lane>): Board {
  const next = clone(board)
  if (!next.lanes[lane]) return board
  Object.assign(next.lanes[lane], patch)
  return next
}

export function removeLane(board: Board, lane: number): Board {
  const next = clone(board)
  next.lanes.splice(lane, 1)
  return next
}

export function moveLane(board: Board, from: number, to: number): Board {
  const next = clone(board)
  const [lane] = next.lanes.splice(from, 1)
  if (!lane) return board
  next.lanes.splice(Math.max(0, Math.min(to, next.lanes.length)), 0, lane)
  return next
}
