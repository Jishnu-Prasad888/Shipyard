/**
 * What the main pane shows, and helpers to move around from anywhere
 * (command palette, breadcrumbs, dashboard links). App owns the state and
 * a back/forward history; components ask it to navigate with events.
 */
import type { KeyboardShortcutAction } from '@shared/types'

export type View =
  /** The overview, optionally narrowed to one workspace (or unassigned projects). */
  | { kind: 'home'; workspace?: string | 'unassigned' }
  | { kind: 'calendar' }
  | { kind: 'project'; projectId: string }
  | { kind: 'board'; boardId: string; projectId?: string | null; taskId?: string }

export const NAVIGATE_EVENT = 'shipyard:navigate'
export const RUN_ACTION_EVENT = 'shipyard:run-action'
export const FOCUS_FILTER_EVENT = 'shipyard:focus-filter'

export const navigate = (view: View): void => {
  window.dispatchEvent(new CustomEvent<View>(NAVIGATE_EVENT, { detail: view }))
}

/** Runs an app action (the same ones keyboard shortcuts run). */
export const runAppAction = (action: KeyboardShortcutAction): void => {
  window.dispatchEvent(
    new CustomEvent<KeyboardShortcutAction>(RUN_ACTION_EVENT, { detail: action })
  )
}

export const sameView = (a: View, b: View): boolean => {
  if (a.kind !== b.kind) return false
  switch (a.kind) {
    case 'home':
      return (a.workspace || 'all') === ((b as typeof a).workspace || 'all')
    case 'calendar':
      return true
    case 'project':
      return a.projectId === (b as typeof a).projectId
    case 'board':
      return a.boardId === (b as typeof a).boardId
  }
}

export interface History {
  entries: View[]
  index: number
}

const MAX_HISTORY = 50

/** Adds a view after the current one, dropping any forward entries. */
export const pushHistory = (history: History, view: View): History => {
  const current = history.entries[history.index]
  if (current && sameView(current, view)) {
    // Same place (a task to open, say): replace so Back doesn't stutter.
    const entries = [...history.entries]
    entries[history.index] = view
    return { entries, index: history.index }
  }
  const entries = [...history.entries.slice(0, history.index + 1), view].slice(-MAX_HISTORY)
  return { entries, index: entries.length - 1 }
}

export const moveHistory = (history: History, step: -1 | 1): History => {
  const index = Math.min(Math.max(history.index + step, 0), history.entries.length - 1)
  return { ...history, index }
}
