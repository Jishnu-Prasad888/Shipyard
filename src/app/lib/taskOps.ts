/** Changes to tasks, written straight back to their board or note file. */

import { reportError } from '@/store/ui'
import { useVault } from '@/store/vault'
import {
  addCard,
  newBoard,
  parseBoard,
  serializeBoard,
  updateCard,
  type Board,
  type Card
} from './kanban'
import { joinPath } from './links'
import { ensureBlockId, parseTask, setDue } from './task'
import type { TaskItem } from './vaultIndex'

const vault = () => useVault.getState()

export async function editBoard(path: string, change: (b: Board) => Board): Promise<Board | null> {
  try {
    const text = await vault().read(path)
    const next = change(parseBoard(text))
    await vault().write(path, serializeBoard(next))
    return next
  } catch (e) {
    reportError(e, 'Could not save the board')
    return null
  }
}

export function getCard(path: string, lane: number, card: number): Card | null {
  const text = vault().contents.get(path)
  if (text === undefined) return null
  return parseBoard(text).lanes[lane]?.cards[card] ?? null
}

/** Edits one checklist line in an ordinary note. */
async function editLine(path: string, line: number, change: (l: string) => string) {
  try {
    const text = await vault().read(path)
    const lines = text.split('\n')
    if (lines[line] === undefined) return
    lines[line] = change(lines[line])
    await vault().write(path, lines.join('\n'))
  } catch (e) {
    reportError(e, 'Could not save the note')
  }
}

export async function toggleTask(t: TaskItem) {
  if (t.source === 'board' && t.lane !== undefined && t.card !== undefined) {
    await editBoard(t.path, (b) =>
      updateCard(b, { lane: t.lane!, card: t.card! }, { checked: !t.checked })
    )
  } else if (t.line !== undefined) {
    await editLine(t.path, t.line, (l) =>
      l.replace(/\[([ xX])\]/, (_m, c: string) => (c === ' ' ? '[x]' : '[ ]'))
    )
  }
}

export async function setTaskDue(t: TaskItem, due: string | null) {
  if (t.source === 'board' && t.lane !== undefined && t.card !== undefined) {
    await editBoard(t.path, (b) =>
      updateCard(
        b,
        { lane: t.lane!, card: t.card! },
        { text: setDue(b.lanes[t.lane!].cards[t.card!].text, due) }
      )
    )
  } else if (t.line !== undefined) {
    await editLine(t.path, t.line, (l) => {
      const m = /^(\s*[-*+] \[[ xX]\] )(.*)$/.exec(l)
      return m ? m[1] + setDue(m[2], due) : l
    })
  }
}

/** Makes sure a board card has a block id, so a canvas can point at it. */
export async function blockIdFor(path: string, lane: number, card: number): Promise<string | null> {
  const existing = getCard(path, lane, card)
  if (!existing) return null
  const meta = parseTask(existing.text)
  if (meta.blockId) return meta.blockId
  let id: string | null = null
  await editBoard(path, (b) => {
    const c = b.lanes[lane]?.cards[card]
    if (!c) return b
    const r = ensureBlockId(c.text)
    id = r.id
    return updateCard(b, { lane, card }, { text: r.text })
  })
  return id
}

/** The board new tasks of a project go to, created when there is none. */
export async function projectBoard(
  projectPath: string | undefined,
  nearPath: string
): Promise<string> {
  const index = vault().index
  const project = projectPath
    ? index.projects.find((p) => p.path === projectPath)
    : index.projectOf(nearPath)
  if (project?.boards.length) return project.boards[0]
  const folder =
    project?.folder ?? (nearPath.includes('/') ? nearPath.slice(0, nearPath.lastIndexOf('/')) : '')
  if (!project) {
    const any = [...index.boards.keys()].find((p) => p.startsWith(folder ? folder + '/' : ''))
    if (any) return any
  }
  const path = joinPath(folder, 'Board.md')
  if (!vault().exists(path)) await vault().write(path, serializeBoard(newBoard()))
  return path
}

/** Adds a card to the first column of a board and returns where it went. */
export async function addTask(boardPath: string, text: string, withBlockId = false) {
  let added: { lane: number; card: number; id?: string } | null = null
  await editBoard(boardPath, (b) => {
    if (!b.lanes.length) b = { ...b, lanes: newBoard().lanes }
    let line = text.trim()
    let id: string | undefined
    if (withBlockId) {
      const r = ensureBlockId(line)
      line = r.text
      id = r.id
    }
    const next = addCard(b, 0, line)
    added = { lane: 0, card: next.lanes[0].cards.length - 1, id }
    return next
  })
  return added as { lane: number; card: number; id?: string } | null
}

/** Finds the task a canvas node or link points to (`Board.md#^id`). */
export function taskByBlock(tasks: TaskItem[], boardPath: string, blockId: string) {
  return tasks.find((t) => t.path === boardPath && t.meta.blockId === blockId)
}
