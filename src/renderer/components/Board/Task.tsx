import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ink } from '../../lib/ink'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Calendar, CheckSquare, Link2, FileText, Github } from 'lucide-react'
import { taskReferences } from '../../lib/github'
import { TaskDetailsModal } from './TaskDetailsModal'

interface TaskProps {
  task: any
  columnName?: string
  githubRepo?: string | null
  onUpdate: () => void
  autoOpenId?: string | null
  onAutoOpenComplete?: () => void
}

export const Task: React.FC<TaskProps> = ({
  task,
  columnName,
  githubRepo,
  onUpdate,
  autoOpenId,
  onAutoOpenComplete
}) => {
  const [showDetails, setShowDetails] = useState(false)
  const autoOpenedRef = useRef(false)

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: { type: 'task' }
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1
  }

  const completedSubtasks = task.subtasks?.filter((subtask: any) => subtask.completed)?.length || 0
  const totalSubtasks = task.subtasks?.length || 0
  const tags = typeof task.tags === 'string' ? JSON.parse(task.tags || '[]') : task.tags || []
  const connectedIds =
    typeof task.connectedTaskIds === 'string'
      ? JSON.parse(task.connectedTaskIds || '[]')
      : task.connectedTaskIds || []
  const status =
    typeof task.status === 'string' && task.status.startsWith('{')
      ? JSON.parse(task.status)
      : task.status

  const isDone = status?.name?.toLowerCase() === 'done'
  const isOverdue = !isDone && task.deadline && task.deadline < Date.now()
  // The column already says what stage the task is in; only show a status
  // badge when it adds information.
  const showStatus =
    !!status?.name && status.name.trim().toLowerCase() !== (columnName || '').trim().toLowerCase()
  // Notes are Markdown, but notes converted from old databases can be HTML,
  // where an emptied editor left markup such as "<p></p>".
  const hasNotes =
    typeof task.notes === 'string' &&
    (/<(img|table|hr)\b/i.test(task.notes) ||
      task.notes
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ')
        .trim().length > 0)
  const githubRefCount = useMemo(() => taskReferences(task, githubRepo).length, [task, githubRepo])
  const hasFooter =
    !!task.deadline ||
    totalSubtasks > 0 ||
    connectedIds.length > 0 ||
    hasNotes ||
    githubRefCount > 0
  const taskColor = ink(task.color, '#2563eb')

  useEffect(() => {
    if (!autoOpenId) {
      autoOpenedRef.current = false
      return
    }
    if (autoOpenedRef.current) return
    if (autoOpenId === task.id) {
      autoOpenedRef.current = true
      setShowDetails(true)
      onAutoOpenComplete?.()
    }
  }, [autoOpenId, task.id, onAutoOpenComplete])

  return (
    <>
      <div
        ref={setNodeRef}
        style={{
          ...style,
          ...(task.color ? { boxShadow: `inset 3px 0 0 ${taskColor}, var(--shadow-control)` } : {})
        }}
        className="card group"
        onClick={() => setShowDetails(true)}
        {...attributes}
        {...listeners}
        onKeyDown={(event) => {
          if (event.key === 'Enter') setShowDetails(true)
          else listeners?.onKeyDown?.(event)
        }}
        aria-label={`Open task ${task.title}`}
      >
        {/* Status */}
        {showStatus && (
          <div className="mb-1.5">
            <span
              className="inline-flex items-center gap-1.5 text-[11px] font-medium px-1.5 py-0.5"
              style={{
                borderRadius: 4,
                background: `color-mix(in oklab, ${ink(status.color, '#7c3aed')} 13%, transparent)`,
                color: ink(status.color, '#7c3aed')
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ background: ink(status.color, '#7c3aed') }}
              />
              {status.name}
            </span>
          </div>
        )}

        {/* Title */}
        <h4
          className="text-[13.5px] font-medium leading-snug break-words whitespace-pre-wrap"
          style={{
            color: isDone ? 'var(--color-muted)' : 'var(--color-text)',
            textDecoration: isDone ? 'line-through' : 'none'
          }}
        >
          {task.title}
        </h4>

        {/* Description preview */}
        {task.description && (
          <p className="text-xs mt-1 line-clamp-2" style={{ color: 'var(--color-muted)' }}>
            {task.description}
          </p>
        )}

        {/* Tags */}
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-2">
            {tags.slice(0, 3).map((tag: any) => (
              <span
                key={tag.id}
                className="text-[11px] px-1.5 py-px font-medium"
                style={{
                  borderRadius: 4,
                  background: `color-mix(in oklab, ${ink(tag.color, '#2563eb')} 12%, transparent)`,
                  color: ink(tag.color, '#2563eb')
                }}
              >
                {tag.name}
              </span>
            ))}
            {tags.length > 3 && (
              <span className="text-[11px] self-center" style={{ color: 'var(--color-muted)' }}>
                +{tags.length - 3}
              </span>
            )}
          </div>
        )}

        {/* Footer metadata */}
        {hasFooter && (
          <div
            className="flex items-center gap-3 mt-2.5 text-[11px]"
            style={{ color: 'var(--color-muted)' }}
          >
            {task.deadline && (
              <span
                className="flex items-center gap-1 font-medium"
                style={isOverdue ? { color: 'var(--color-alert)' } : undefined}
                title={isOverdue ? 'Overdue' : 'Due date'}
              >
                <Calendar className="w-3 h-3" />
                {isOverdue && 'Overdue · '}
                {new Date(task.deadline).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric'
                })}
              </span>
            )}

            {totalSubtasks > 0 && (
              <span
                className="flex items-center gap-1"
                style={
                  completedSubtasks === totalSubtasks
                    ? { color: 'var(--color-status-done)' }
                    : undefined
                }
                title="Subtasks done"
              >
                <CheckSquare className="w-3 h-3" />
                {completedSubtasks}/{totalSubtasks}
              </span>
            )}

            {connectedIds.length > 0 && (
              <span className="flex items-center gap-1" title="Linked tasks">
                <Link2 className="w-3 h-3" />
                {connectedIds.length}
              </span>
            )}

            {githubRefCount > 0 && (
              <span
                className="flex items-center gap-1"
                title="GitHub issues, pull requests and commits"
              >
                <Github className="w-3 h-3" />
                {githubRefCount}
              </span>
            )}

            {hasNotes && (
              <span className="flex items-center ml-auto" title="Has notes">
                <FileText className="w-3 h-3" />
              </span>
            )}
          </div>
        )}
      </div>

      {showDetails && (
        <TaskDetailsModal task={task} onClose={() => setShowDetails(false)} onUpdate={onUpdate} />
      )}
    </>
  )
}
