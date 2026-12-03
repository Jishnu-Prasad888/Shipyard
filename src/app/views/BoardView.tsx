import { useMemo, useRef, useState } from 'react'
import { CheckCircle2, MoreHorizontal, Plus, Search, Trash2, Pencil, Circle } from 'lucide-react'
import { ask, confirm, showMenu } from '@/components/overlays'
import { TaskChips } from '@/components/TaskChips'
import {
  addCard,
  addLane,
  moveCard,
  moveLane,
  parseBoard,
  removeLane,
  updateCard,
  updateLane
} from '@/lib/kanban'
import { laneColor } from '@/lib/colors'
import { editBoard } from '@/lib/taskOps'
import { useUi } from '@/store/ui'
import { useVault } from '@/store/vault'
import { DRAG_TASK } from './canvas/CanvasView'

const DRAG_LANE = 'application/x-shipyard-lane'

export function BoardView({ path }: { path: string }) {
  const text = useVault((s) => s.contents.get(path))
  const tasks = useVault((s) => s.index.tasks)
  const board = useMemo(() => (text === undefined ? null : parseBoard(text)), [text])
  const [filter, setFilter] = useState('')
  const [drop, setDrop] = useState<{ lane: number; index: number } | null>(null)
  const [laneDrop, setLaneDrop] = useState<number | null>(null)
  const [adding, setAdding] = useState<number | null>(null)
  const dragging = useRef<{ lane: number; card: number } | null>(null)
  const openTask = useUi((s) => s.openTask)

  const byPos = useMemo(() => {
    const m = new Map<string, (typeof tasks)[number]>()
    for (const t of tasks) if (t.path === path) m.set(`${t.lane}:${t.card}`, t)
    return m
  }, [tasks, path])

  if (!board)
    return (
      <div className="empty">
        <h3>This board is missing</h3>
      </div>
    )

  const q = filter.trim().toLowerCase()
  const visible = (lane: number, card: number) => {
    if (!q) return true
    const t = byPos.get(`${lane}:${card}`)
    if (!t) return true
    return (
      t.text.toLowerCase().includes(q) ||
      t.meta.tags.some((x) => ('#' + x).toLowerCase().includes(q))
    )
  }

  const dropIndex = (e: React.DragEvent, laneEl: HTMLElement) => {
    const cards = [...laneEl.querySelectorAll<HTMLElement>('[data-card]')]
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect()
      if (e.clientY < r.top + r.height / 2) return Number(cards[i].dataset.card)
    }
    return cards.length ? Number(cards[cards.length - 1].dataset.card) + 1 : 0
  }

  const laneMenu = (e: React.MouseEvent, li: number) => {
    const lane = board.lanes[li]
    showMenu(e, [
      { label: 'Add card', icon: <Plus size={14} />, run: () => setAdding(li) },
      {
        label: 'Rename',
        icon: <Pencil size={14} />,
        run: async () => {
          const title = await ask({
            title: 'Rename column',
            value: lane.title,
            confirmLabel: 'Rename'
          })
          if (title) editBoard(path, (b) => updateLane(b, li, { title }))
        }
      },
      {
        label: lane.complete ? 'Stop marking cards done' : 'Mark cards here as done',
        icon: lane.complete ? <Circle size={14} /> : <CheckCircle2 size={14} />,
        run: () => editBoard(path, (b) => updateLane(b, li, { complete: !lane.complete }))
      },
      {
        label: 'Delete column',
        icon: <Trash2 size={14} />,
        danger: true,
        divider: true,
        run: async () => {
          if (
            lane.cards.length &&
            !(await confirm({
              title: `Delete “${lane.title}”?`,
              body: `Its ${lane.cards.length} card${lane.cards.length === 1 ? '' : 's'} will be deleted too.`,
              confirmLabel: 'Delete column',
              danger: true
            }))
          )
            return
          editBoard(path, (b) => removeLane(b, li))
        }
      }
    ])
  }

  return (
    <div className="board-wrap">
      <div className="board-bar">
        <label className="board-filter">
          <Search size={14} />
          <input
            placeholder="Filter cards or #tags"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <span className="muted">
          {board.lanes.reduce((n, l) => n + l.cards.length, 0)} cards in {board.lanes.length}{' '}
          columns
        </span>
      </div>
      <div
        className="board"
        onDragEnd={() => {
          setDrop(null)
          setLaneDrop(null)
        }}
      >
        {board.lanes.map((lane, li) => (
          <section
            key={li}
            className={`lane${laneDrop === li ? ' lane-drop' : ''}`}
            style={{ ['--lane' as string]: laneColor(li, lane.title, lane.complete) }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(DRAG_LANE)) {
                e.preventDefault()
                setLaneDrop(li)
                return
              }
              if (!e.dataTransfer.types.includes(DRAG_TASK)) return
              e.preventDefault()
              const idx = dropIndex(e, e.currentTarget)
              if (drop?.lane !== li || drop.index !== idx) setDrop({ lane: li, index: idx })
            }}
            onDrop={(e) => {
              e.preventDefault()
              const laneFrom = e.dataTransfer.getData(DRAG_LANE)
              if (laneFrom) {
                editBoard(path, (b) => moveLane(b, Number(laneFrom), li))
                setLaneDrop(null)
                return
              }
              const raw = e.dataTransfer.getData(DRAG_TASK)
              setDrop(null)
              if (!raw) return
              const from = JSON.parse(raw) as { path: string; lane: number; card: number }
              const idx = dropIndex(e, e.currentTarget)
              if (from.path === path) {
                editBoard(path, (b) => moveCard(b, from, { lane: li, index: idx }))
              } else {
                // Moved from another board: cut there, paste here.
                const fromText = useVault.getState().contents.get(from.path)
                const card = fromText
                  ? parseBoard(fromText).lanes[from.lane]?.cards[from.card]
                  : null
                if (!card) return
                editBoard(from.path, (b) => ({
                  ...b,
                  lanes: b.lanes.map((l, i) =>
                    i === from.lane ? { ...l, cards: l.cards.filter((_, j) => j !== from.card) } : l
                  )
                })).then(() =>
                  editBoard(path, (b) => {
                    const next = addCard(b, li, card.text)
                    const cards = next.lanes[li].cards
                    const moved = cards.pop()!
                    moved.body = card.body
                    moved.checked = lane.complete || card.checked
                    cards.splice(Math.min(idx, cards.length), 0, moved)
                    return next
                  })
                )
              }
            }}
          >
            <header
              className="lane-head"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_LANE, String(li))
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDoubleClick={async () => {
                const title = await ask({
                  title: 'Rename column',
                  value: lane.title,
                  confirmLabel: 'Rename'
                })
                if (title) editBoard(path, (b) => updateLane(b, li, { title }))
              }}
              onContextMenu={(e) => laneMenu(e, li)}
            >
              <h3>
                {lane.title}
                {lane.complete && (
                  <CheckCircle2
                    size={13}
                    className="lane-done"
                    aria-label="Cards here count as done"
                  />
                )}
              </h3>
              <span className="lane-count">{lane.cards.length}</span>
              <button
                className="icon-btn"
                aria-label="Column options"
                onClick={(e) => laneMenu(e, li)}
              >
                <MoreHorizontal size={15} />
              </button>
            </header>
            <div className="lane-cards">
              {lane.cards.map((card, ci) => {
                if (!visible(li, ci)) return null
                const t = byPos.get(`${li}:${ci}`)
                const done = card.checked || lane.complete
                return (
                  <div key={ci}>
                    {drop?.lane === li && drop.index === ci && <div className="drop-line" />}
                    <article
                      className={`card${done ? ' done' : ''}`}
                      data-card={ci}
                      draggable
                      tabIndex={0}
                      onDragStart={(e) => {
                        dragging.current = { lane: li, card: ci }
                        e.dataTransfer.setData(
                          DRAG_TASK,
                          JSON.stringify({ path, lane: li, card: ci })
                        )
                        e.dataTransfer.effectAllowed = 'copyMove'
                      }}
                      onClick={() => openTask({ path, lane: li, card: ci })}
                      onKeyDown={(e) => e.key === 'Enter' && openTask({ path, lane: li, card: ci })}
                    >
                      <div className="card-head">
                        <input
                          type="checkbox"
                          checked={card.checked}
                          aria-label="Done"
                          onClick={(e) => e.stopPropagation()}
                          onChange={() =>
                            editBoard(path, (b) =>
                              updateCard(b, { lane: li, card: ci }, { checked: !card.checked })
                            )
                          }
                        />
                        <span className="card-title">
                          {t?.meta.title || card.text || 'Untitled'}
                        </span>
                      </div>
                      {t && <TaskChips task={t} />}
                    </article>
                  </div>
                )
              })}
              {drop?.lane === li && drop.index >= lane.cards.length && (
                <div className="drop-line" />
              )}
            </div>
            {adding === li ? (
              <form
                className="add-card"
                onSubmit={(e) => {
                  e.preventDefault()
                  const input = e.currentTarget.elements.namedItem('t') as HTMLInputElement
                  const value = input.value.trim()
                  if (value) editBoard(path, (b) => addCard(b, li, value))
                  input.value = ''
                }}
              >
                <input
                  name="t"
                  autoFocus
                  className="input"
                  placeholder="Card title, #tag, @{2026-01-31}"
                  onBlur={(e) => {
                    const v = e.target.value.trim()
                    if (v) editBoard(path, (b) => addCard(b, li, v))
                    setAdding(null)
                  }}
                  onKeyDown={(e) => e.key === 'Escape' && setAdding(null)}
                />
              </form>
            ) : (
              <button className="add-card-btn" onClick={() => setAdding(li)}>
                <Plus size={14} /> Add a card
              </button>
            )}
          </section>
        ))}
        <button
          className="add-lane"
          onClick={async () => {
            const title = await ask({
              title: 'New column',
              label: 'Column name',
              confirmLabel: 'Add column'
            })
            if (title) editBoard(path, (b) => addLane(b, title))
          }}
        >
          <Plus size={15} /> Add column
        </button>
      </div>
    </div>
  )
}
