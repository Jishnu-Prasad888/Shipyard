import { describe, expect, it } from 'vitest'
import { History, moveHistory, pushHistory, sameView } from './navigation'

const start: History = { entries: [{ kind: 'home' }], index: 0 }

describe('navigation history', () => {
  it('pushes new views and moves back and forward', () => {
    let history = pushHistory(start, { kind: 'project', projectId: 'p1' })
    history = pushHistory(history, { kind: 'board', boardId: 'b1' })
    expect(history.index).toBe(2)
    history = moveHistory(history, -1)
    expect(history.entries[history.index]).toEqual({ kind: 'project', projectId: 'p1' })
    history = moveHistory(history, 1)
    expect(history.entries[history.index]).toEqual({ kind: 'board', boardId: 'b1' })
    expect(moveHistory(history, 1).index).toBe(2)
    expect(moveHistory(start, -1).index).toBe(0)
  })

  it('drops forward entries when navigating somewhere new', () => {
    let history = pushHistory(start, { kind: 'calendar' })
    history = moveHistory(history, -1)
    history = pushHistory(history, { kind: 'project', projectId: 'p2' })
    expect(history.entries).toEqual([{ kind: 'home' }, { kind: 'project', projectId: 'p2' }])
  })

  it('replaces instead of stacking the same place twice', () => {
    const history = pushHistory(pushHistory(start, { kind: 'board', boardId: 'b1' }), {
      kind: 'board',
      boardId: 'b1',
      taskId: 't1'
    })
    expect(history.entries).toHaveLength(2)
    expect(history.entries[1]).toEqual({ kind: 'board', boardId: 'b1', taskId: 't1' })
  })

  it('treats the overview filters as different places', () => {
    expect(sameView({ kind: 'home' }, { kind: 'home', workspace: 'all' })).toBe(true)
    expect(sameView({ kind: 'home' }, { kind: 'home', workspace: 'w1' })).toBe(false)
  })
})
