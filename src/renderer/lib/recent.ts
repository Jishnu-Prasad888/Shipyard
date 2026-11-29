/** Recently opened projects and boards (per device), for the command palette. */
import type { View } from './navigation'

const KEY = 'shipyard:recent-views'
const LIMIT = 8

export type RecentView = Extract<View, { kind: 'project' } | { kind: 'board' }>

export const readRecentViews = (): RecentView[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(parsed)
      ? parsed.filter(
          (view) =>
            (view?.kind === 'project' && typeof view.projectId === 'string') ||
            (view?.kind === 'board' && typeof view.boardId === 'string')
        )
      : []
  } catch {
    return []
  }
}

export const recordRecentView = (view: View): void => {
  if (view.kind !== 'project' && view.kind !== 'board') return
  const entry: RecentView =
    view.kind === 'project'
      ? { kind: 'project', projectId: view.projectId }
      : { kind: 'board', boardId: view.boardId }
  const key = (candidate: RecentView): string =>
    candidate.kind === 'project' ? `p:${candidate.projectId}` : `b:${candidate.boardId}`
  const next = [entry, ...readRecentViews().filter((item) => key(item) !== key(entry))].slice(
    0,
    LIMIT
  )
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Storage can be unavailable; recents just aren't kept.
  }
}
