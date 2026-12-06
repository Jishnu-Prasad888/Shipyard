/** Changes to boards and tasks, written straight back to the Markdown files. */

import { Notice, TFile, normalizePath, type App } from 'obsidian'
import { domain } from '../domains'
import {
  addCard,
  moveCard,
  newBoard,
  parseBoard,
  removeCard,
  serializeBoard,
  updateCard,
  type Board
} from './kanban'
import type { Project, TaskItem } from './projects'
import { appendText, ensureBlockId, parseTask, setDue } from './task'

export async function editBoard(
  app: App,
  file: TFile,
  change: (b: Board) => Board
): Promise<Board | null> {
  let next: Board | null = null
  try {
    await app.vault.process(file, (text) => {
      next = change(parseBoard(text))
      return serializeBoard(next)
    })
  } catch (e) {
    new Notice(`Shipyard: could not save ${file.basename}: ${(e as Error).message}`)
  }
  return next
}

async function editLine(app: App, file: TFile, line: number, change: (l: string) => string) {
  await app.vault.process(file, (text) => {
    const lines = text.split('\n')
    if (lines[line] !== undefined) lines[line] = change(lines[line])
    return lines.join('\n')
  })
}

const fileOf = (app: App, path: string) => {
  const f = app.vault.getAbstractFileByPath(path)
  if (!(f instanceof TFile)) throw new Error(`${path} not found`)
  return f
}

export async function toggleTask(app: App, t: TaskItem, checked = !t.checked) {
  const file = fileOf(app, t.path)
  if (t.source === 'board')
    await editBoard(app, file, (b) => updateCard(b, { lane: t.lane!, card: t.card! }, { checked }))
  else if (t.line !== undefined)
    await editLine(app, file, t.line, (l) => l.replace(/\[(.)\]/, checked ? '[x]' : '[ ]'))
}

export async function setTaskDue(app: App, t: TaskItem, due: string | null) {
  const file = fileOf(app, t.path)
  if (t.source === 'board')
    await editBoard(app, file, (b) =>
      updateCard(
        b,
        { lane: t.lane!, card: t.card! },
        { text: setDue(b.lanes[t.lane!].cards[t.card!].text, due) }
      )
    )
  else if (t.line !== undefined)
    await editLine(app, file, t.line, (l) => {
      const m = /^(\s*[-*+] \[.\] )(.*)$/.exec(l)
      return m ? m[1] + setDue(m[2], due) : l
    })
}

/** Makes sure a board card has a block id, so canvases and links can point at it. */
export async function blockIdFor(
  app: App,
  file: TFile,
  lane: number,
  card: number
): Promise<string | null> {
  const board = parseBoard(await app.vault.read(file))
  const c = board.lanes[lane]?.cards[card]
  if (!c) return null
  const existing = parseTask(c.text).blockId
  if (existing) return existing
  const r = ensureBlockId(c.text)
  await editBoard(app, file, (b) => updateCard(b, { lane, card }, { text: r.text }))
  return r.id
}

/** The project's first board, created with the domain's columns when there is none. */
export async function projectBoard(
  app: App,
  project: Project | undefined,
  boards: TFile[]
): Promise<TFile> {
  if (boards.length) return boards[0]
  const folder = project?.folder ?? ''
  const path = normalizePath(folder ? `${folder}/Board.md` : 'Board.md')
  const existing = app.vault.getAbstractFileByPath(path)
  if (existing instanceof TFile) return existing
  return app.vault.create(path, serializeBoard(newBoard(domain(project?.domain).lanes)))
}

/** Adds a card to a column (by index or title; the first by default). */
export async function addTask(
  app: App,
  file: TFile,
  text: string,
  opts: { lane?: number | string; withBlockId?: boolean } = {}
): Promise<{ lane: number; card: number; id?: string } | null> {
  let added: { lane: number; card: number; id?: string } | null = null
  await editBoard(app, file, (b) => {
    if (!b.lanes.length) b = { ...b, lanes: newBoard().lanes }
    let lane = 0
    if (typeof opts.lane === 'number') lane = Math.max(0, Math.min(opts.lane, b.lanes.length - 1))
    else if (typeof opts.lane === 'string') {
      const i = b.lanes.findIndex((l) => l.title.toLowerCase() === String(opts.lane).toLowerCase())
      if (i >= 0) lane = i
    }
    let line = text.trim()
    let id: string | undefined
    if (opts.withBlockId) {
      const r = ensureBlockId(line)
      line = r.text
      id = r.id
    }
    const next = addCard(b, lane, line)
    added = { lane, card: next.lanes[lane].cards.length - 1, id }
    return next
  })
  return added
}

export async function moveTask(
  app: App,
  file: TFile,
  from: { lane: number; card: number },
  toLane: number,
  index?: number
) {
  return editBoard(app, file, (b) =>
    moveCard(b, from, { lane: toLane, index: index ?? b.lanes[toLane]?.cards.length ?? 0 })
  )
}

export async function deleteTask(app: App, file: TFile, at: { lane: number; card: number }) {
  return editBoard(app, file, (b) => removeCard(b, at))
}

/** Finds a card by block id (`^id`) or by title on a board. */
export function findCard(board: Board, ref: string): { lane: number; card: number } | null {
  const id = ref.replace(/^#?\^/, '')
  for (let l = 0; l < board.lanes.length; l++)
    for (let c = 0; c < board.lanes[l].cards.length; c++) {
      const meta = parseTask(board.lanes[l].cards[c].text)
      if (meta.blockId === id) return { lane: l, card: c }
    }
  const want = ref.trim().toLowerCase()
  for (let l = 0; l < board.lanes.length; l++)
    for (let c = 0; c < board.lanes[l].cards.length; c++)
      if (parseTask(board.lanes[l].cards[c].text).title.toLowerCase() === want)
        return { lane: l, card: c }
  return null
}

export { appendText }
