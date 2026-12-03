import { CalendarDays, CheckSquare, FileText } from 'lucide-react'
import { tagColor } from '@/lib/colors'
import { dueLabel, dueState } from '@/lib/dates'
import type { TaskItem } from '@/lib/vaultIndex'

export function TaskChips({ task, showLane = false }: { task: TaskItem; showLane?: boolean }) {
  const { meta } = task
  const done = task.checked || task.laneComplete
  const state = meta.due && !done ? dueState(meta.due) : 'later'
  const hasAny = showLane || meta.due || meta.tags.length || task.subtasksTotal || task.notePath
  if (!hasAny) return null
  return (
    <div className="chips">
      {showLane && task.laneTitle && <span className="chip">{task.laneTitle}</span>}
      {meta.due && (
        <span
          className={`chip ${state === 'overdue' ? 'overdue' : state === 'soon' ? 'due-soon' : ''}`}
        >
          <CalendarDays size={11} />
          {dueLabel(meta.due)}
          {meta.time ? ` ${meta.time}` : ''}
        </span>
      )}
      {task.subtasksTotal > 0 && (
        <span className="chip">
          <CheckSquare size={11} />
          {task.subtasksDone}/{task.subtasksTotal}
        </span>
      )}
      {task.notePath && (
        <span className="chip" title="Has its own note">
          <FileText size={11} />
        </span>
      )}
      {meta.tags.map((t) => (
        <span key={t} className="chip tag" style={{ ['--tag' as string]: tagColor(t) }}>
          #{t}
        </span>
      ))}
    </div>
  )
}
