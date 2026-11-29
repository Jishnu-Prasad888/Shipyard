import React, { useEffect, useRef, useState } from 'react'
import { ink } from '../../lib/ink'
import { CalendarClock, Edit2, LayoutGrid, Plus, Search, Tag, Trash2 } from 'lucide-react'
import { tasksInScope, type TaskEntry } from '../../lib/dashboard'
import { loadWorkspaceData } from '../../lib/workspaceData'
import { FOCUS_FILTER_EVENT, navigate } from '../../lib/navigation'
import { BoardCard } from './BoardCard'
import { ProjectModal } from './ProjectModal'
import { Board, Project } from '@shared/types'
import { getBoardsByProjectId, getProjectById } from '../../lib/data'
import { ProjectGitHubPanel } from '../GitHub/ProjectGitHubPanel'

interface ProjectViewProps {
  projectId: string
  onSelectBoard: (boardId: string) => void
  /** Bumped when data may have changed elsewhere; triggers a reload. */
  dataVersion?: number
}

export const ProjectView: React.FC<ProjectViewProps> = ({
  projectId,
  onSelectBoard,
  dataVersion = 0
}) => {
  const [filter, setFilter] = useState('')
  const [entries, setEntries] = useState<TaskEntry[]>([])
  const [now, setNow] = useState(() => Date.now())
  const filterRef = useRef<HTMLInputElement>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [boards, setBoards] = useState<Board[]>([])
  const [filteredBoards, setFilteredBoards] = useState<Board[]>([])
  const [showCreateBoard, setShowCreateBoard] = useState(false)
  const [showEditProject, setShowEditProject] = useState(false)
  const [editingBoard, setEditingBoard] = useState<any>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; boardId: string } | null>(
    null
  )

  useEffect(() => {
    const handleReload = () => loadData()
    window.addEventListener('reload-projects', handleReload)
    const handleClick = () => setContextMenu(null)
    const handleContextClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('.context-menu')) return
      setContextMenu(null)
    }

    window.addEventListener('click', handleClick)
    window.addEventListener('contextmenu', handleContextClick, { capture: true })

    return () => {
      window.removeEventListener('reload-projects', handleReload)
      window.removeEventListener('click', handleClick)
      window.removeEventListener('contextmenu', handleContextClick, { capture: true })
    }
  }, [projectId])

  useEffect(() => {
    loadData()
  }, [projectId, dataVersion])

  useEffect(() => {
    filterBoards()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boards, filter])

  useEffect(() => {
    const focus = (): void => filterRef.current?.focus()
    window.addEventListener(FOCUS_FILTER_EVENT, focus)
    return () => window.removeEventListener(FOCUS_FILTER_EVENT, focus)
  }, [])

  const loadData = async () => {
    const projectData = await getProjectById(projectId)
    setProject(projectData)

    if (projectData) {
      setBoards(await getBoardsByProjectId(projectId))
      try {
        setEntries(tasksInScope(await loadWorkspaceData(), { kind: 'project', id: projectId }))
        setNow(Date.now())
      } catch {
        setEntries([])
      }
    }
  }

  const filterBoards = () => {
    let filtered = [...boards]
    if (filter.trim()) {
      filtered = filtered.filter((board) =>
        board.name.toLowerCase().includes(filter.trim().toLowerCase())
      )
    }
    setFilteredBoards(filtered)
  }

  const handleCreateBoard = async (boardData: any) => {
    const newBoard = {
      ...boardData,
      projectId,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }

    try {
      const created = await window.electron.db.create('boards', newBoard)

      if (project && created && created.id) {
        const boardIds = Array.isArray(project.boardIds) ? [...project.boardIds] : []
        boardIds.push(created.id)
        await window.electron.db.update('projects', projectId, {
          boardIds: JSON.stringify(boardIds),
          updatedAt: Date.now()
        })
      }

      await loadData()
      setShowCreateBoard(false)
    } catch (err) {
      console.error('Failed to create board:', err)
      alert('Failed to create board. Please check logs.')
    }
  }

  const handleUpdateProject = async (projectData: any) => {
    await window.electron.db.update('projects', projectId, {
      ...projectData,
      updatedAt: Date.now()
    })
    loadData()
    setShowEditProject(false)
  }

  const handleUpdateBoard = async (boardData: any) => {
    if (!editingBoard) return
    await window.electron.db.update('boards', editingBoard.id, {
      ...boardData,
      updatedAt: Date.now()
    })
    loadData()
    setEditingBoard(null)
  }

  const handleDeleteBoard = async (boardIdToDelete: string) => {
    setContextMenu(null)
    const boardSnapshot = await window.electron.db.findById('boards', boardIdToDelete)
    if (!boardSnapshot) return

    const allTasks = await window.electron.db.findAll('tasks')
    const boardTasks = allTasks.filter((task: any) => task.boardId === boardIdToDelete)
    const allSubtasks = await window.electron.db.findAll('subtasks')
    const boardSubtasks = allSubtasks.filter((subtask: any) =>
      boardTasks.some((task: any) => task.id === subtask.taskId)
    )
    const allColumns = await window.electron.db.findAll('columns')
    const boardColumns = allColumns.filter((column: any) => column.boardId === boardIdToDelete)

    // Delete everything
    for (const task of boardTasks) await window.electron.db.delete('tasks', task.id)
    for (const column of boardColumns) await window.electron.db.delete('columns', column.id)
    await window.electron.db.delete('boards', boardIdToDelete)

    if (project) {
      const boardIds = Array.isArray(project.boardIds) ? project.boardIds : []
      const newBoardIds = boardIds.filter((id: string) => id !== boardIdToDelete)
      await window.electron.db.update('projects', project.id, {
        boardIds: JSON.stringify(newBoardIds)
      })
    }

    loadData()

    window.dispatchEvent(
      new CustomEvent('show-toast', {
        detail: {
          message: `Board "${boardSnapshot.name}" deleted`,
          onUndo: async () => {
            await window.electron.db.create('boards', boardSnapshot)
            for (const column of boardColumns) await window.electron.db.create('columns', column)
            for (const task of boardTasks) await window.electron.db.create('tasks', task)
            for (const subtask of boardSubtasks)
              await window.electron.db.create('subtasks', subtask)
            if (project) {
              const bIds = Array.isArray(project.boardIds) ? [...project.boardIds] : []
              bIds.push(boardIdToDelete)
              await window.electron.db.update('projects', project.id, {
                boardIds: JSON.stringify(bIds)
              })
            }
            loadData()
          }
        }
      })
    )
  }

  if (!project) return null

  const projectColor = ink(project.color, '#4f46e5')

  const tags = project.tags || []
  const total = entries.length
  const done = entries.filter((entry) => entry.done).length
  const percent = total ? Math.round((done / total) * 100) : 0
  const overdue = entries.filter(
    (entry) => !entry.done && entry.task.deadline && entry.task.deadline < now
  )
  const upcoming = entries
    .filter((entry) => !entry.done && entry.task.deadline && entry.task.deadline >= now)
    .sort((a, b) => a.task.deadline! - b.task.deadline!)
  const attention = [
    ...overdue.sort((a, b) => a.task.deadline! - b.task.deadline!),
    ...upcoming
  ].slice(0, 6)
  const boardStats = (boardId: string) => {
    const boardEntries = entries.filter((entry) => entry.board.id === boardId)
    return {
      total: boardEntries.length,
      done: boardEntries.filter((entry) => entry.done).length,
      overdue: boardEntries.filter(
        (entry) => !entry.done && entry.task.deadline && entry.task.deadline < now
      ).length
    }
  }

  return (
    <div className="max-w-[1400px] mx-auto px-5 @3xl:px-10 py-6 @3xl:py-8 space-y-8">
      {/* Project header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4 min-w-0 flex-1">
          <span
            className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 text-lg font-semibold"
            style={{
              background: `color-mix(in oklab, ${projectColor} 15%, transparent)`,
              color: projectColor
            }}
          >
            {project.name.trim().charAt(0).toUpperCase() || '?'}
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
            {project.description && (
              <p className="mt-1 text-sm max-w-2xl" style={{ color: 'var(--color-muted)' }}>
                {project.description}
              </p>
            )}
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {tags.map((tag: string) => (
                  <span key={tag} className="tag inline-flex items-center gap-1">
                    <Tag className="w-3 h-3" />
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button onClick={() => setShowEditProject(true)} className="btn-secondary">
            <Edit2 className="w-3.5 h-3.5" />
            Edit
          </button>
          <button onClick={() => setShowCreateBoard(true)} className="btn-primary">
            <Plus className="w-4 h-4" />
            New board
          </button>
        </div>
      </header>

      {/* Stats */}
      <div className="grid grid-cols-2 @3xl:grid-cols-4 gap-3">
        <Stat label="Boards" value={String(boards.length)} />
        <Stat label="Open tasks" value={String(total - done)} />
        <Stat
          label="Overdue"
          value={String(overdue.length)}
          tone={overdue.length ? 'alert' : undefined}
        />
        <div className="surface px-4 py-3">
          <div className="text-xs" style={{ color: 'var(--color-muted)' }}>
            Progress
          </div>
          <div className="flex items-baseline gap-2 mt-0.5">
            <span className="text-xl font-semibold">{percent}%</span>
            <span className="text-xs truncate" style={{ color: 'var(--color-muted)' }}>
              {done} of {total} done
            </span>
          </div>
          <div className="progress mt-2">
            <span style={{ width: `${percent}%`, background: projectColor }} />
          </div>
        </div>
      </div>

      <div className="grid gap-8 @5xl:grid-cols-[1fr_340px]">
        {/* Boards */}
        <section>
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="section-label flex items-center gap-1.5">
              <LayoutGrid className="w-3.5 h-3.5" /> Boards
            </h2>
            {boards.length > 3 && (
              <div className="relative">
                <Search
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 pointer-events-none"
                  style={{ color: 'var(--color-muted)' }}
                />
                <input
                  ref={filterRef}
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      setFilter('')
                      event.currentTarget.blur()
                    }
                  }}
                  placeholder="Filter boards…"
                  className="aero-input h-7 pl-7 pr-2 text-xs w-44"
                  aria-label="Filter boards"
                />
              </div>
            )}
          </div>
          {filteredBoards.length === 0 && !filter ? (
            <div
              className="py-14 text-center border border-dashed flex flex-col items-center justify-center gap-2"
              style={{
                borderColor: 'var(--color-border-strong)',
                borderRadius: 'var(--radius-lg)'
              }}
            >
              <LayoutGrid className="w-8 h-8" style={{ color: 'var(--color-muted)' }} />
              <h3 className="text-[15px] font-semibold">No boards yet</h3>
              <p className="text-sm max-w-sm" style={{ color: 'var(--color-muted)' }}>
                A board is a Kanban view with columns like “To do”, “Doing” and “Done”. Add one to
                start tracking tasks.
              </p>
              <button onClick={() => setShowCreateBoard(true)} className="btn-primary mt-2">
                <Plus className="w-4 h-4" />
                Create a board
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 @xl:grid-cols-2 @6xl:grid-cols-3 gap-3">
              {filteredBoards.map((board) => (
                <BoardCard
                  key={board.id}
                  board={board}
                  stats={boardStats(board.id)}
                  onClick={() => onSelectBoard(board.id)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                    const fromButton = e.type === 'click'
                    setContextMenu({
                      x: fromButton ? rect.left : e.clientX,
                      y: fromButton ? rect.bottom + 4 : e.clientY,
                      boardId: board.id
                    })
                  }}
                />
              ))}
              {filteredBoards.length === 0 && (
                <p className="text-sm col-span-full" style={{ color: 'var(--color-muted)' }}>
                  No boards match “{filter}”.
                </p>
              )}
              <button
                onClick={() => setShowCreateBoard(true)}
                className="add-column-ghost min-h-[132px] flex items-center justify-center gap-2 text-[13px]"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <Plus className="w-4 h-4" />
                New board
              </button>
            </div>
          )}
        </section>

        {/* Needs attention */}
        <section>
          <h2 className="section-label mb-2.5 flex items-center gap-1.5">
            <CalendarClock className="w-3.5 h-3.5" /> Coming up
          </h2>
          <div className="surface divide-y" style={{ borderColor: 'var(--color-border)' }}>
            {attention.length === 0 ? (
              <p className="px-4 py-6 text-sm text-center" style={{ color: 'var(--color-muted)' }}>
                Nothing overdue or scheduled. Add deadlines to tasks to see them here.
              </p>
            ) : (
              attention.map((entry) => {
                const late = entry.task.deadline! < now
                return (
                  <button
                    key={entry.task.id}
                    onClick={() =>
                      navigate({
                        kind: 'board',
                        boardId: entry.board.id,
                        projectId: projectId,
                        taskId: entry.task.id
                      })
                    }
                    className="w-full text-left px-4 py-2.5 flex items-center gap-3 hover:bg-[var(--color-surface-2)]"
                    style={{ borderColor: 'var(--color-border)' }}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: late ? 'var(--color-alert)' : 'var(--color-warning)' }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium truncate">
                        {entry.task.title}
                      </span>
                      <span
                        className="block text-xs truncate"
                        style={{ color: 'var(--color-muted)' }}
                      >
                        {entry.board.name}
                        {entry.column ? ` › ${entry.column.name}` : ''}
                      </span>
                    </span>
                    <span
                      className="text-xs shrink-0"
                      style={{ color: late ? 'var(--color-alert)' : 'var(--color-muted)' }}
                    >
                      {new Date(entry.task.deadline!).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric'
                      })}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </section>
      </div>

      {project?.githubRepo && (
        <div>
          <ProjectGitHubPanel
            repo={project.githubRepo}
            boards={boards.map((board) => ({ id: board.id, name: board.name }))}
          />
        </div>
      )}

      {showCreateBoard && (
        <ProjectModal
          title="Create Board"
          onClose={() => setShowCreateBoard(false)}
          onCreate={handleCreateBoard}
        />
      )}

      {showEditProject && (
        <ProjectModal
          title="Edit Project"
          showGitHubRepo
          initialData={project}
          onClose={() => setShowEditProject(false)}
          onCreate={handleUpdateProject}
        />
      )}

      {editingBoard && (
        <ProjectModal
          title="Edit Board"
          initialData={editingBoard}
          onClose={() => setEditingBoard(null)}
          onCreate={handleUpdateBoard}
        />
      )}

      {/* Context Menu */}
      {contextMenu && (
        <div
          className="context-menu fixed z-50 min-w-[180px] animate-brutal-in"
          style={{
            top: Math.min(contextMenu.y, window.innerHeight - 150),
            left: Math.min(contextMenu.x, window.innerWidth - 200)
          }}
          onClick={(e) => e.stopPropagation()}
          role="menu"
        >
          <button
            className="context-menu-item"
            onClick={() => {
              onSelectBoard(contextMenu.boardId)
              setContextMenu(null)
            }}
          >
            <LayoutGrid className="w-4 h-4" />
            Open board
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              const b = boards.find((b) => b.id === contextMenu.boardId)
              if (b) setEditingBoard(b)
              setContextMenu(null)
            }}
          >
            <Edit2 className="w-4 h-4" />
            Edit board
          </button>
          <button
            className="context-menu-item danger"
            onClick={() => handleDeleteBoard(contextMenu.boardId)}
          >
            <Trash2 className="w-4 h-4" />
            Delete board
          </button>
        </div>
      )}
    </div>
  )
}

const Stat: React.FC<{ label: string; value: string; tone?: 'alert' }> = ({
  label,
  value,
  tone
}) => (
  <div className="surface px-4 py-3">
    <div className="text-xs" style={{ color: 'var(--color-muted)' }}>
      {label}
    </div>
    <div
      className="text-xl font-semibold mt-0.5"
      style={{ color: tone === 'alert' ? 'var(--color-alert)' : undefined }}
    >
      {value}
    </div>
  </div>
)
