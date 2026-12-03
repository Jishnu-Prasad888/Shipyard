import { useMemo, useState } from 'react'
import {
  addDays,
  addMonths,
  addWeeks,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  parseISO,
  startOfMonth,
  startOfWeek
} from 'date-fns'
import { ChevronLeft, ChevronRight, FileText, Plus } from 'lucide-react'
import { ask } from '@/components/overlays'
import { openPath } from '@/lib/actions'
import { resolveColor } from '@/lib/canvas'
import { iso, todayIso } from '@/lib/dates'
import { stem } from '@/lib/links'
import { setDue } from '@/lib/task'
import { addTask, projectBoard, setTaskDue, toggleTask } from '@/lib/taskOps'
import type { TaskItem } from '@/lib/vaultIndex'
import { useUi } from '@/store/ui'
import { useVault } from '@/store/vault'

const DRAG_KEY = 'application/x-shipyard-taskkey'

type Mode = 'month' | 'week'

export function CalendarView({ projectPath }: { projectPath?: string }) {
  const index = useVault((s) => s.index)
  const [mode, setMode] = useState<Mode>(
    () => (localStorage.getItem('shipyard.calMode') as Mode) ?? 'month'
  )
  const [cursor, setCursor] = useState(() => new Date())
  const [over, setOver] = useState<string | null>(null)
  const today = todayIso()

  const tasks = useMemo(
    () => index.tasks.filter((t) => !projectPath || t.project === projectPath),
    [index.tasks, projectPath]
  )
  const byDay = useMemo(() => {
    const m = new Map<string, TaskItem[]>()
    for (const t of tasks) {
      if (!t.meta.due) continue
      if (!m.has(t.meta.due)) m.set(t.meta.due, [])
      m.get(t.meta.due)!.push(t)
    }
    return m
  }, [tasks])
  const notesByDay = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const n of index.notes.values()) {
      if (!n.date || index.boards.has(n.path)) continue
      if (projectPath && index.projectOf(n.path)?.path !== projectPath) continue
      if (!m.has(n.date)) m.set(n.date, [])
      m.get(n.date)!.push(n.path)
    }
    return m
  }, [index, projectPath])
  const unscheduled = tasks.filter(
    (t) => t.source === 'board' && !t.meta.due && !t.checked && !t.laneComplete
  )

  const days = useMemo(() => {
    const start =
      mode === 'month'
        ? startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 })
        : startOfWeek(cursor, { weekStartsOn: 1 })
    const end =
      mode === 'month'
        ? endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 })
        : endOfWeek(cursor, { weekStartsOn: 1 })
    const out: Date[] = []
    for (let d = start; d <= end; d = addDays(d, 1)) out.push(d)
    return out
  }, [cursor, mode])

  const step = (dir: 1 | -1) =>
    setCursor((c) => (mode === 'month' ? addMonths(c, dir) : addWeeks(c, dir)))
  const findTask = (key: string) => index.tasks.find((t) => t.key === key)

  const addOn = async (day: string) => {
    const title = await ask({
      title: `New task on ${format(parseISO(day), 'd MMMM')}`,
      label: 'Task',
      confirmLabel: 'Add task'
    })
    if (!title) return
    const board = await projectBoard(projectPath, projectPath ?? '')
    await addTask(board, setDue(title, day))
  }

  const openItem = (t: TaskItem) => {
    if (t.source === 'board')
      useUi.getState().openTask({ path: t.path, lane: t.lane, card: t.card })
    else openPath(t.path)
  }

  const projectColor = (t: TaskItem) => {
    const p = t.project ? index.projects.find((x) => x.path === t.project) : undefined
    return resolveColor(p?.color) ?? 'var(--hull)'
  }

  const taskChip = (t: TaskItem) => {
    const done = t.checked || t.laneComplete
    return (
      <div
        key={t.key}
        className={`cal-task${done ? ' done' : ''}${!done && t.meta.due! < today ? ' late' : ''}`}
        draggable
        onDragStart={(e) => e.dataTransfer.setData(DRAG_KEY, t.key)}
        onClick={() => openItem(t)}
        title={`${t.meta.title} — ${stem(t.path)}`}
        style={{ ['--proj' as string]: projectColor(t) }}
      >
        <input
          type="checkbox"
          checked={t.checked}
          onClick={(e) => e.stopPropagation()}
          onChange={() => toggleTask(t)}
          aria-label="Done"
        />
        <span>
          {t.meta.time ? `${t.meta.time} ` : ''}
          {t.meta.title}
        </span>
      </div>
    )
  }

  return (
    <div className="calendar">
      <header className="cal-head">
        <div className="cal-nav">
          <button className="icon-btn" onClick={() => step(-1)} aria-label="Previous">
            <ChevronLeft size={16} />
          </button>
          <button className="btn small" onClick={() => setCursor(new Date())}>
            Today
          </button>
          <button className="icon-btn" onClick={() => step(1)} aria-label="Next">
            <ChevronRight size={16} />
          </button>
          <h2>
            {mode === 'month'
              ? format(cursor, 'MMMM yyyy')
              : `${format(days[0], 'd MMM')} – ${format(days[6], 'd MMM yyyy')}`}
          </h2>
        </div>
        <div className="segmented">
          {(['month', 'week'] as Mode[]).map((m) => (
            <button
              key={m}
              className={mode === m ? 'on' : ''}
              onClick={() => {
                setMode(m)
                localStorage.setItem('shipyard.calMode', m)
              }}
            >
              {m === 'month' ? 'Month' : 'Week'}
            </button>
          ))}
        </div>
      </header>
      <div className="cal-body">
        <div className={`cal-grid ${mode}`}>
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
            <div key={d} className="cal-dow">
              {d}
            </div>
          ))}
          {days.map((d) => {
            const key = iso(d)
            const items = byDay.get(key) ?? []
            const notes = notesByDay.get(key) ?? []
            return (
              <div
                key={key}
                className={`cal-day${key === today ? ' today' : ''}${mode === 'month' && !isSameMonth(d, cursor) ? ' other' : ''}${over === key ? ' over' : ''}`}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(DRAG_KEY)) return
                  e.preventDefault()
                  setOver(key)
                }}
                onDragLeave={() => setOver((o) => (o === key ? null : o))}
                onDrop={(e) => {
                  e.preventDefault()
                  setOver(null)
                  const t = findTask(e.dataTransfer.getData(DRAG_KEY))
                  if (t && t.meta.due !== key) setTaskDue(t, key)
                }}
                onDoubleClick={(e) => e.target === e.currentTarget && addOn(key)}
              >
                <div className="cal-date">
                  <span>{format(d, mode === 'week' ? 'EEE d' : 'd')}</span>
                  <button
                    className="cal-add"
                    onClick={() => addOn(key)}
                    aria-label="Add a task this day"
                  >
                    <Plus size={12} />
                  </button>
                </div>
                <div className="cal-items">
                  {notes.map((p) => (
                    <button key={p} className="cal-note" onClick={() => openPath(p)}>
                      <FileText size={11} /> {stem(p)}
                    </button>
                  ))}
                  {items.map(taskChip)}
                </div>
              </div>
            )
          })}
        </div>
        <aside
          className="cal-side"
          onDragOver={(e) => e.dataTransfer.types.includes(DRAG_KEY) && e.preventDefault()}
          onDrop={(e) => {
            const t = findTask(e.dataTransfer.getData(DRAG_KEY))
            if (t?.meta.due) setTaskDue(t, null)
          }}
        >
          <h4>No date</h4>
          <p className="muted">Drag onto a day to schedule. Drag back here to clear the date.</p>
          <div className="cal-items">
            {unscheduled.slice(0, 100).map((t) => (
              <div
                key={t.key}
                className="cal-task"
                draggable
                onDragStart={(e) => e.dataTransfer.setData(DRAG_KEY, t.key)}
                onClick={() => openItem(t)}
                style={{ ['--proj' as string]: projectColor(t) }}
              >
                <span>{t.meta.title}</span>
              </div>
            ))}
            {!unscheduled.length && <p className="muted">Everything open has a date.</p>}
          </div>
        </aside>
      </div>
    </div>
  )
}
