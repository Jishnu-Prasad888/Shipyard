import React, { useState, useEffect, useRef } from 'react'
import { ink } from '../../lib/ink'
import { useDroppable } from '@dnd-kit/core'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  Plus,
  Edit2,
  Trash2,
  Eye,
  EyeOff,
  Download,
  GripVertical,
  MoreHorizontal
} from 'lucide-react'
import { Task } from './Task'
import { CreateTaskModal } from './CreateTaskModal'

interface ColumnProps {
  column: any
  boardId: string
  onTasksChange: () => void
  openTaskId?: string | null
  onTaskOpenComplete?: () => void
  orientation: 'horizontal' | 'vertical'
  rowHeight?: number
  githubRepo?: string | null
}

// Default statuses matching TaskDetailsModal
const DEFAULT_STATUSES = [
  { id: '__todo__', name: 'To Do', color: '#6b7280' },
  { id: '__in_progress__', name: 'In Progress', color: '#f59e0b' },
  { id: '__done__', name: 'Done', color: '#10b981' }
]

export const Column: React.FC<ColumnProps> = ({
  column,
  boardId,
  onTasksChange,
  openTaskId,
  onTaskOpenComplete,
  orientation,
  rowHeight,
  githubRepo
}) => {
  const [showCreateTask, setShowCreateTask] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [editedName, setEditedName] = useState(column.name)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const [hideStatuses, setHideStatuses] = useState<string[]>([])
  const [showHidePanel, setShowHidePanel] = useState(false)
  const [boardStatuses, setBoardStatuses] = useState<any[]>([])
  const hidePanelRef = useRef<HTMLDivElement | null>(null)

  // Per-column dimensions are persisted independently.
  const MIN_WIDTH = 260
  const MAX_WIDTH = 520
  const DEFAULT_WIDTH = 320
  const [width, setWidth] = useState(() => {
    if (typeof window === 'undefined') return DEFAULT_WIDTH
    const raw = localStorage.getItem(`shipyard:column-width:${column.id}`)
    const parsed = raw ? Number(raw) : NaN
    if (Number.isFinite(parsed)) return Math.min(Math.max(parsed, MIN_WIDTH), MAX_WIDTH)
    return DEFAULT_WIDTH
  })
  const resizeStartRef = useRef<{ x: number; width: number } | null>(null)

  const MIN_HEIGHT = 320
  const MAX_HEIGHT = 1400
  const DEFAULT_HEIGHT = 680
  const [height, setHeight] = useState(() => {
    if (typeof window === 'undefined') return DEFAULT_HEIGHT
    const raw = localStorage.getItem(`shipyard:column-height:${column.id}`)
    const parsed = raw ? Number(raw) : NaN
    if (Number.isFinite(parsed)) return Math.min(Math.max(parsed, MIN_HEIGHT), MAX_HEIGHT)
    return DEFAULT_HEIGHT
  })
  const resizeYStartRef = useRef<{ y: number; height: number } | null>(null)

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: column.id,
    data: { type: 'column' }
  })

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `column-drop-${column.id}`,
    data: { type: 'column-drop', columnId: column.id }
  })

  const handleResize = (event: MouseEvent) => {
    if (!resizeStartRef.current) return
    const delta = event.clientX - resizeStartRef.current.x
    const next = Math.min(Math.max(resizeStartRef.current.width + delta, MIN_WIDTH), MAX_WIDTH)
    setWidth(next)
  }

  const handleHeightResize = (event: MouseEvent) => {
    if (!resizeYStartRef.current) return
    const delta = event.clientY - resizeYStartRef.current.y
    const next = Math.min(Math.max(resizeYStartRef.current.height + delta, MIN_HEIGHT), MAX_HEIGHT)
    setHeight(next)
  }

  const stopResize = () => {
    window.removeEventListener('mousemove', handleResize)
    window.removeEventListener('mouseup', stopResize)
    resizeStartRef.current = null
  }

  const stopHeightResize = () => {
    window.removeEventListener('mousemove', handleHeightResize)
    window.removeEventListener('mouseup', stopHeightResize)
    resizeYStartRef.current = null
  }

  const handleResizeStart = (event: React.MouseEvent) => {
    event.stopPropagation()
    event.preventDefault()
    resizeStartRef.current = { x: event.clientX, width }
    window.addEventListener('mousemove', handleResize)
    window.addEventListener('mouseup', stopResize)
  }

  const resetWidth = () => setWidth(DEFAULT_WIDTH)

  useEffect(() => {
    if (typeof window === 'undefined') return
    localStorage.setItem(`shipyard:column-width:${column.id}`, String(width))
  }, [column.id, width])

  useEffect(() => {
    if (orientation === 'vertical') return
    if (typeof window === 'undefined') return
    localStorage.setItem(`shipyard:column-height:${column.id}`, String(height))
  }, [column.id, height, orientation])

  useEffect(() => {
    return () => {
      stopResize()
      stopHeightResize()
    }
  }, [])

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1
  }

  const effectiveHeight = orientation === 'vertical' && rowHeight ? rowHeight : height

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (hidePanelRef.current && !hidePanelRef.current.contains(e.target as Node)) {
        setShowHidePanel(false)
      }

      if (contextMenu && !(e.target as Element).closest('.context-menu')) {
        setContextMenu(null)
      }
    }

    window.addEventListener('mousedown', handleClickOutside)

    return () => {
      window.removeEventListener('mousedown', handleClickOutside)
    }
  }, [contextMenu])

  useEffect(() => {
    loadBoardStatuses()
  }, [boardId])

  const loadBoardStatuses = async () => {
    const dbStatuses = await window.electron.db.findAll('statuses')
    const filtered = dbStatuses.filter((s: any) => s.boardId === boardId)
    setBoardStatuses([...DEFAULT_STATUSES, ...filtered])
  }

  // Enter and the blur that follows both call this; only the first saves.
  const savingNameRef = useRef(false)
  const handleUpdateColumn = async () => {
    if (savingNameRef.current) return
    const name = editedName.trim()
    setIsEditing(false)
    if (!name || name === column.name) return
    savingNameRef.current = true
    try {
      await window.electron.db.update('columns', column.id, { name, updatedAt: Date.now() })
      onTasksChange()
    } finally {
      savingNameRef.current = false
    }
  }

  // The board passes search-filtered tasks; these read the whole column.
  const loadAllColumnTasks = async (): Promise<any[]> => {
    const allTasks = await window.electron.db.findAll('tasks')
    return allTasks.filter((task: any) => task.columnId === column.id)
  }

  const handleDeleteColumn = async () => {
    setContextMenu(null)
    // Snapshot for undo, from disk so hidden or filtered-out tasks are kept.
    const columnSnapshot = (await window.electron.db.findById('columns', column.id)) || {
      ...column
    }
    delete columnSnapshot.tasks
    const taskSnapshots = await loadAllColumnTasks()
    const allSubtasks = await window.electron.db.findAll('subtasks')
    const subtaskSnapshots = allSubtasks.filter((subtask: any) =>
      taskSnapshots.some((task: any) => task.id === subtask.taskId)
    )

    // Delete immediately
    for (const task of taskSnapshots) {
      await window.electron.db.delete('tasks', task.id)
    }
    await window.electron.db.delete('columns', column.id)
    onTasksChange()

    window.dispatchEvent(
      new CustomEvent('show-toast', {
        detail: {
          message: `Column "${column.name}" deleted`,
          onUndo: async () => {
            await window.electron.db.create('columns', columnSnapshot)
            for (const task of taskSnapshots) {
              await window.electron.db.create('tasks', task)
            }
            for (const subtask of subtaskSnapshots) {
              await window.electron.db.create('subtasks', subtask)
            }
            onTasksChange()
          }
        }
      })
    )
  }

  const handleExportColumn = async () => {
    setContextMenu(null)
    const columnSnapshot = { ...column }
    const taskSnapshots = [...(column.tasks || [])]

    // Clean items
    const cleanColumn = (() => {
      const { id, createdAt, updatedAt, boardId, columnId, order, ...rest } = columnSnapshot
      return rest
    })()

    const cleanTasks = taskSnapshots.map((task) => {
      const { id, createdAt, updatedAt, boardId, columnId, order, ...rest } = task

      // Basic parse
      const tags = (() => {
        try {
          return JSON.parse(rest.tags)
        } catch {
          return rest.tags
        }
      })()
      if (Array.isArray(tags)) rest.tags = tags.map((t: any) => t.name).join(', ')

      const subtasks = (() => {
        try {
          return JSON.parse(rest.subtasks)
        } catch {
          return rest.subtasks
        }
      })()
      if (Array.isArray(subtasks))
        rest.subtasks = subtasks
          .map((subtask: any) => `${subtask.completed ? '[x]' : '[ ]'} ${subtask.title}`)
          .join('; ')

      const status = (() => {
        try {
          return JSON.parse(rest.status)
        } catch {
          return rest.status
        }
      })()
      if (status && status.name) rest.status = status.name

      return rest
    })

    // Turn to markdown
    const md =
      `## Column: ${cleanColumn.name}\n` +
      (cleanTasks.length
        ? `| ${Object.keys(cleanTasks[0]).join(' | ')} |\n| ${Object.keys(cleanTasks[0])
            .map(() => '---')
            .join(' | ')} |\n` +
          cleanTasks
            .map(
              (c) =>
                `| ${Object.keys(c)
                  .map((k) => String(c[k] ?? ''))
                  .join(' | ')} |`
            )
            .join('\n')
        : '_No tasks_')

    const res = await (window.electron as any).export.saveFile({
      defaultName: `column-${cleanColumn.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}`,
      content: md,
      ext: 'md'
    })

    if (res?.success) {
      window.dispatchEvent(
        new CustomEvent('show-toast', {
          detail: { message: `Exported column to ${res.filePath}` }
        })
      )
      // As requested, also open it:
      ;(window.electron as any).export.openItem(res.filePath)
    }
  }

  const handleCreateTask = async (taskData: any) => {
    const existing = await loadAllColumnTasks()
    const nextOrder = existing.reduce(
      (max: number, task: any) => Math.max(max, (Number(task.order) || 0) + 1),
      0
    )
    const newTask = {
      ...taskData,
      columnId: column.id,
      boardId,
      order: nextOrder,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }

    await window.electron.db.create('tasks', newTask)
    onTasksChange()
    setShowCreateTask(false)
  }

  const openContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setContextMenu({ x: e.clientX, y: e.clientY })
  }

  const openMenuFromButton = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    setContextMenu({ x: rect.right - 180, y: rect.bottom + 4 })
  }

  const toggleHideStatus = (statusName: string) => {
    setHideStatuses((prev) =>
      prev.includes(statusName) ? prev.filter((s) => s !== statusName) : [...prev, statusName]
    )
  }

  const visibleTasks = (column.tasks || []).filter((task: any) => {
    if (hideStatuses.length === 0) return true
    const status =
      typeof task.status === 'string' && task.status.startsWith('{')
        ? JSON.parse(task.status)
        : task.status
    if (!status) return true
    return !hideStatuses.includes(status.name)
  })

  const hiddenCount = (column.tasks?.length || 0) - visibleTasks.length
  const taskCount = column.tasks?.length || 0
  const columnColor = ink(column.color, '#2563eb')

  return (
    <>
      <div
        ref={setNodeRef}
        style={{
          ...style,
          width: orientation === 'vertical' ? '100%' : width,
          minWidth: orientation === 'vertical' ? MIN_WIDTH : MIN_WIDTH,
          maxWidth: orientation === 'vertical' ? '100%' : MAX_WIDTH,
          flexShrink: orientation === 'vertical' ? 1 : 0,
          height: orientation === 'vertical' ? effectiveHeight : 'auto',
          maxHeight: orientation === 'vertical' ? effectiveHeight : '100%',
          minHeight: orientation === 'vertical' ? MIN_HEIGHT : undefined,
          alignSelf: orientation === 'vertical' ? undefined : 'flex-start',
          overflow: 'visible'
        }}
        className="column group/column relative"
        onContextMenu={openContextMenu}
      >
        {/* Column header */}
        <div className="flex items-center justify-between px-1.5 pt-1 pb-1 shrink-0">
          {isEditing ? (
            <input
              type="text"
              value={editedName}
              onChange={(e) => setEditedName(e.target.value)}
              onBlur={handleUpdateColumn}
              onKeyDown={(e) => e.key === 'Enter' && handleUpdateColumn()}
              className="aero-input flex-1 px-2 py-1 bg-transparent text-sm font-semibold focus:outline-none"
              style={{
                borderColor: 'var(--color-primary)',
                color: 'var(--color-text)'
              }}
              autoFocus
            />
          ) : (
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: columnColor }}
              />
              <h3
                className="font-semibold text-[13px] truncate"
                style={{ color: 'var(--color-text)' }}
                onDoubleClick={() => {
                  setEditedName(column.name)
                  setIsEditing(true)
                }}
                title={`${column.name} (double-click to rename)`}
              >
                {column.name}
              </h3>
              <span className="text-xs shrink-0" style={{ color: 'var(--color-muted)' }}>
                {taskCount}
              </span>
            </div>
          )}

          {/* Eye (hide) button */}
          <div
            className={`relative ml-1 ${hideStatuses.length > 0 || showHidePanel ? '' : 'opacity-0 group-hover/column:opacity-100 focus-within:opacity-100'}`}
          >
            <button
              onClick={(e) => {
                e.stopPropagation()
                setShowHidePanel((v) => !v)
              }}
              className="aero-icon-button p-1"
              title="Hide tasks by status"
              style={{
                color: hideStatuses.length > 0 ? 'var(--color-warning)' : undefined
              }}
            >
              {hideStatuses.length > 0 ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
            </button>

            {showHidePanel && (
              <div
                className="context-menu absolute right-0 top-full mt-1 z-50 min-w-[210px] animate-brutal-in"
                onClick={(e) => e.stopPropagation()}
                ref={hidePanelRef}
              >
                <div
                  className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium"
                  style={{ color: 'var(--color-muted)' }}
                >
                  Hide tasks with status
                </div>
                {boardStatuses.map((s: any) => {
                  const isHidden = hideStatuses.includes(s.name)
                  return (
                    <button
                      key={s.id}
                      onClick={() => toggleHideStatus(s.name)}
                      className="context-menu-item justify-between"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: s.color }}
                        />
                        <span>{s.name}</span>
                      </div>
                      <div
                        className="w-4 h-4 border flex items-center justify-center text-[10px] rounded"
                        style={{
                          borderColor: isHidden
                            ? 'var(--color-primary)'
                            : 'var(--color-border-strong)',
                          background: isHidden ? 'var(--color-primary)' : 'transparent',
                          color: isHidden ? 'var(--color-on-primary)' : 'transparent'
                        }}
                      >
                        ✓
                      </div>
                    </button>
                  )
                })}
                {hideStatuses.length > 0 && (
                  <button
                    onClick={() => setHideStatuses([])}
                    className="context-menu-item justify-center"
                    style={{ color: 'var(--color-primary)' }}
                  >
                    Show all
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            onClick={openMenuFromButton}
            className="aero-icon-button p-1 opacity-0 group-hover/column:opacity-100 focus:opacity-100"
            title="Column actions"
            aria-label="Column actions"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {/* Drag handle */}
          <div
            {...attributes}
            {...listeners}
            className="cursor-grab active:cursor-grabbing opacity-0 group-hover/column:opacity-60 hover:opacity-100 transition-opacity shrink-0 p-1"
            style={{ color: 'var(--color-muted)' }}
            title="Drag to reorder"
          >
            <GripVertical className="w-4 h-4" />
          </div>
        </div>

        {/* Hidden task notice */}
        {hiddenCount > 0 && (
          <div
            className="text-[11px] font-medium px-2 py-1 mx-1 flex items-center gap-1 rounded"
            style={{
              color: 'var(--color-warning)',
              background: 'color-mix(in oklab, var(--color-warning) 10%, transparent)'
            }}
          >
            <EyeOff className="w-3 h-3" />
            {hiddenCount} tasks hidden
          </div>
        )}

        {/* Tasks */}
        <div
          ref={setDropRef}
          className="flex-1 space-y-2 min-h-[40px] overflow-y-auto"
          style={
            isOver
              ? {
                  background: 'var(--color-primary-soft)',
                  borderRadius: '12px',
                  padding: '6px'
                }
              : undefined
          }
        >
          {visibleTasks.map((task: any) => (
            <Task
              key={task.id}
              task={task}
              columnName={column.name}
              githubRepo={githubRepo}
              onUpdate={onTasksChange}
              autoOpenId={openTaskId}
              onAutoOpenComplete={onTaskOpenComplete}
            />
          ))}
          {visibleTasks.length === 0 && (
            <div
              className="text-xs text-center border border-dashed py-5"
              style={{
                borderColor: 'var(--color-border-strong)',
                borderRadius: 'var(--radius-md)',
                color: 'var(--color-muted)'
              }}
            >
              No tasks here yet
            </div>
          )}
        </div>

        {/* Add task */}
        <div className="shrink-0">
          <button
            onClick={() => setShowCreateTask(true)}
            className="add-task-button flex items-center gap-2 w-full px-2 py-1.5 text-[13px]"
          >
            <Plus className="w-4 h-4" />
            Add task
          </button>
        </div>

        {/* Width resize edge (side-by-side layout only) */}
        {orientation === 'horizontal' && (
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={handleResizeStart}
            onDoubleClick={resetWidth}
            className="column-resize-edge"
            title="Drag to resize, double-click to reset"
          />
        )}
      </div>

      {/* Right-click context menu */}
      {contextMenu && (
        <div
          className="context-menu fixed z-50 min-w-[180px] animate-brutal-in"
          style={{
            top: Math.min(contextMenu.y, window.innerHeight - 150),
            left: Math.min(contextMenu.x, window.innerWidth - 200)
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="context-menu-item"
            onClick={() => {
              setShowCreateTask(true)
              setContextMenu(null)
            }}
          >
            <Plus className="w-4 h-4" />
            Add task
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              setEditedName(column.name)
              setIsEditing(true)
              setContextMenu(null)
            }}
          >
            <Edit2 className="w-4 h-4" />
            Rename column
          </button>
          <button className="context-menu-item" onClick={handleExportColumn}>
            <Download className="w-4 h-4" />
            Export column
          </button>
          <button className="context-menu-item danger" onClick={handleDeleteColumn}>
            <Trash2 className="w-4 h-4" />
            Delete column
          </button>
        </div>
      )}

      {showCreateTask && (
        <CreateTaskModal
          onClose={() => setShowCreateTask(false)}
          onCreate={handleCreateTask}
          boardId={boardId}
        />
      )}
    </>
  )
}
