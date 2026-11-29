import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Folder,
  FolderKanban,
  FolderOpen,
  KanbanSquare,
  ListChecks,
  Plus,
  Search,
  X
} from 'lucide-react'
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors
} from '@dnd-kit/core'
import { Dashboard } from '../Dashboard/Dashboard'
import { ink } from '../../lib/ink'
import { ProjectModal } from '../Projects/ProjectModal'
import { workspaceWithDescendants } from '../../lib/hierarchy'
import { loadWorkspaceData } from '../../lib/workspaceData'
import { tasksInScope, type DashboardData, type TaskEntry } from '../../lib/dashboard'
import { FOCUS_FILTER_EVENT } from '../../lib/navigation'
import { readRecentViews } from '../../lib/recent'
import { openQuickCreate } from '../../lib/overlays'

interface HomeScreenProps {
  onSelectProject: (projectId: string) => void
  onSelectBoard: (boardId: string) => void
  dataVersion?: number
  onDataChange?: () => void
  /** 'all', 'unassigned' or a workspace id. */
  workspaceFilter: string
  onWorkspaceFilterChange: (filter: string) => void
}

interface ProjectStats {
  total: number
  done: number
  overdue: number
  dueSoon: number
  nextDeadline?: number
  lastActivity?: number
}

const DAY = 24 * 60 * 60 * 1000

const statsFor = (entries: TaskEntry[], now: number): ProjectStats => {
  const stats: ProjectStats = { total: 0, done: 0, overdue: 0, dueSoon: 0 }
  for (const entry of entries) {
    stats.total++
    if (entry.done) stats.done++
    const updated = entry.task.updatedAt || entry.task.createdAt
    if (updated && (!stats.lastActivity || updated > stats.lastActivity)) {
      stats.lastActivity = updated
    }
    const deadline = entry.task.deadline
    if (entry.done || !deadline) continue
    if (deadline < now) stats.overdue++
    else {
      if (deadline <= now + 7 * DAY) stats.dueSoon++
      if (!stats.nextDeadline || deadline < stats.nextDeadline) stats.nextDeadline = deadline
    }
  }
  return stats
}

const relativeDay = (time: number, now: number): string => {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  const days = Math.floor((time - startOfToday) / DAY)
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  if (days > 1 && days < 7) return `in ${days} days`
  if (days < -1 && days > -30) return `${-days} days ago`
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

const greeting = (now: number): string => {
  const hour = new Date(now).getHours()
  if (hour < 5) return 'Working late'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onSelectProject,
  onSelectBoard,
  dataVersion,
  onDataChange,
  workspaceFilter,
  onWorkspaceFilterChange
}) => {
  const [data, setData] = useState<DashboardData | null>(null)
  const [filter, setFilter] = useState('')
  const [showCreateProject, setShowCreateProject] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const filterRef = useRef<HTMLInputElement>(null)

  const loadAll = useCallback(async () => {
    try {
      setData(await loadWorkspaceData())
      setNow(Date.now())
    } catch {
      setData(
        (current) =>
          current || {
            workspaces: [],
            projects: [],
            boards: [],
            columns: [],
            tasks: [],
            subtasks: []
          }
      )
    }
  }, [])

  useEffect(() => {
    void loadAll()
  }, [loadAll, dataVersion])

  useEffect(() => {
    const reload = (): void => void loadAll()
    const focus = (): void => filterRef.current?.focus()
    window.addEventListener('reload-projects', reload)
    window.addEventListener(FOCUS_FILTER_EVENT, focus)
    return () => {
      window.removeEventListener('reload-projects', reload)
      window.removeEventListener(FOCUS_FILTER_EVENT, focus)
    }
  }, [loadAll])

  const workspaces = data?.workspaces || []
  const projects = data?.projects || []
  const boards = data?.boards || []
  const knownWorkspaceIds = new Set(workspaces.map((workspace) => workspace.id))
  // Projects whose workspace no longer exists count as unassigned, so they
  // never vanish from every tab (the dashboard uses the same rule).
  const isUnassigned = (project: { workspaceId?: string | null }) =>
    !project.workspaceId || !knownWorkspaceIds.has(project.workspaceId)

  const activeWorkspaceIds =
    workspaceFilter === 'all' || workspaceFilter === 'unassigned'
      ? null
      : workspaceWithDescendants(workspaces, workspaceFilter)

  const statsByProject = useMemo(() => {
    const map = new Map<string, ProjectStats>()
    if (!data) return map
    const byProject = new Map<string, TaskEntry[]>()
    for (const entry of tasksInScope(data, { kind: 'all' })) {
      const list = byProject.get(entry.project.id) || []
      list.push(entry)
      byProject.set(entry.project.id, list)
    }
    for (const project of data.projects) {
      map.set(project.id, statsFor(byProject.get(project.id) || [], now))
    }
    return map
  }, [data, now])

  const inScope = projects.filter((project) =>
    workspaceFilter === 'all'
      ? true
      : workspaceFilter === 'unassigned'
        ? isUnassigned(project)
        : !!project.workspaceId && !!activeWorkspaceIds?.has(project.workspaceId)
  )
  const text = filter.trim().toLowerCase()
  const visibleProjects = inScope
    .filter(
      (project) =>
        !text ||
        project.name.toLowerCase().includes(text) ||
        boards.some(
          (board) => board.projectId === project.id && board.name.toLowerCase().includes(text)
        )
    )
    // Most recently active first, so what you're working on is up top.
    .sort(
      (a, b) =>
        (statsByProject.get(b.id)?.lastActivity || 0) -
          (statsByProject.get(a.id)?.lastActivity || 0) || a.name.localeCompare(b.name)
    )

  const totals = inScope.reduce(
    (sum, project) => {
      const stats = statsByProject.get(project.id)
      if (!stats) return sum
      sum.open += stats.total - stats.done
      sum.overdue += stats.overdue
      sum.dueSoon += stats.dueSoon
      return sum
    },
    { open: 0, overdue: 0, dueSoon: 0 }
  )

  const activeWorkspace = workspaces.find((workspace) => workspace.id === workspaceFilter)
  const title =
    workspaceFilter === 'all'
      ? greeting(now)
      : workspaceFilter === 'unassigned'
        ? 'Projects without a workspace'
        : activeWorkspace?.name || 'Workspace'

  // Workspace chips in tree order (sub-workspaces after their parent).
  const orderedWorkspaces: { workspace: (typeof workspaces)[number]; depth: number }[] = []
  const visit = (parentId: string | null, depth: number, seen: Set<string>) => {
    for (const workspace of workspaces) {
      if ((workspace.parentWorkspaceId || null) !== parentId || seen.has(workspace.id)) continue
      seen.add(workspace.id)
      orderedWorkspaces.push({ workspace, depth })
      visit(workspace.id, depth + 1, seen)
    }
  }
  const visited = new Set<string>()
  visit(null, 0, visited)
  for (const workspace of workspaces) {
    if (visited.has(workspace.id)) continue
    visited.add(workspace.id)
    orderedWorkspaces.push({ workspace, depth: 0 })
    visit(workspace.id, 1, visited)
  }

  const recent = useMemo(() => {
    if (!data) return []
    return readRecentViews()
      .map((view) => {
        if (view.kind !== 'board') return null
        const board = data.boards.find((candidate) => candidate.id === view.boardId)
        if (!board) return null
        const project = data.projects.find((candidate) => candidate.id === board.projectId)
        return { board, project }
      })
      .filter((item): item is NonNullable<typeof item> => !!item)
      .slice(0, 4)
    // Re-read when the data reloads (after navigating back here).
  }, [data])

  const handleCreateProject = async (projectData: any) => {
    const created = await window.electron.db.create('projects', {
      ...projectData,
      workspaceId:
        workspaceFilter === 'all' || workspaceFilter === 'unassigned' ? null : workspaceFilter,
      boardIds: JSON.stringify([]),
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    setShowCreateProject(false)
    window.dispatchEvent(new CustomEvent('reload-projects'))
    onDataChange?.()
    if (created?.id) onSelectProject(created.id)
  }

  // ── Drag a project card onto a workspace chip to move it ──
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const [draggingProjectId, setDraggingProjectId] = useState<string | null>(null)
  const draggedProject = projects.find((candidate) => candidate.id === draggingProjectId)

  const handleDragEnd = async ({ active, over }: DragEndEvent) => {
    setDraggingProjectId(null)
    if (!over || active.data.current?.type !== 'home-project') return
    const workspaceId =
      over.id === 'home-unassigned' ? null : String(over.data.current?.workspaceId)
    if (over.id === 'home-all') return
    const project = projects.find((candidate) => candidate.id === active.data.current?.projectId)
    if (!project || (project.workspaceId || null) === workspaceId) return
    try {
      await window.electron.db.update('projects', project.id, { workspaceId })
      await loadAll()
      window.dispatchEvent(new CustomEvent('reload-projects'))
      onDataChange?.()
      const target = workspaces.find((workspace) => workspace.id === workspaceId)
      window.dispatchEvent(
        new CustomEvent('show-toast', {
          detail: {
            message: `Moved “${project.name}” to ${target ? target.name : 'no workspace'}`
          }
        })
      )
    } catch (error) {
      window.dispatchEvent(
        new CustomEvent('show-toast', { detail: { message: `Could not move: ${String(error)}` } })
      )
    }
  }

  if (!data) {
    return (
      <div
        className="h-full flex items-center justify-center text-sm"
        style={{ color: 'var(--color-muted)' }}
      >
        Loading…
      </div>
    )
  }

  if (projects.length === 0 && workspaces.length === 0) {
    return (
      <Welcome
        onCreateProject={() => setShowCreateProject(true)}
        showCreate={showCreateProject}
        onCloseCreate={() => setShowCreateProject(false)}
        onCreate={handleCreateProject}
      />
    )
  }

  return (
    <div className="max-w-[1320px] mx-auto px-5 @3xl:px-10 py-6 @3xl:py-10 flex flex-col gap-8">
      {/* ── Heading ── */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-tight truncate">{title}</h1>
          <p
            className="text-[13px] mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1"
            style={{ color: 'var(--color-muted)' }}
          >
            <span>
              {inScope.length} {inScope.length === 1 ? 'project' : 'projects'}
            </span>
            <span aria-hidden>·</span>
            <span>{totals.open} open tasks</span>
            {totals.overdue > 0 && (
              <>
                <span aria-hidden>·</span>
                <span style={{ color: 'var(--color-alert)' }}>{totals.overdue} overdue</span>
              </>
            )}
            {totals.dueSoon > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>{totals.dueSoon} due this week</span>
              </>
            )}
          </p>
        </div>
        <button onClick={() => setShowCreateProject(true)} className="btn-primary">
          <Plus className="w-4 h-4" />
          New project
        </button>
      </header>

      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={({ active }: DragStartEvent) =>
          setDraggingProjectId(String(active.data.current?.projectId ?? ''))
        }
        onDragEnd={handleDragEnd}
        onDragCancel={() => setDraggingProjectId(null)}
      >
        {/* ── Workspace filter ── */}
        {workspaces.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1 -mt-3"
            role="tablist"
            aria-label="Workspaces"
          >
            <WorkspaceChip
              id="home-all"
              workspaceId={null}
              label="All"
              count={projects.length}
              active={workspaceFilter === 'all'}
              onClick={() => onWorkspaceFilterChange('all')}
              droppable={false}
            />
            {orderedWorkspaces.map(({ workspace, depth }) => {
              const subtree = workspaceWithDescendants(workspaces, workspace.id)
              const count = projects.filter(
                (project) => !!project.workspaceId && subtree.has(project.workspaceId)
              ).length
              return (
                <WorkspaceChip
                  key={workspace.id}
                  id={`home-workspace:${workspace.id}`}
                  workspaceId={workspace.id}
                  label={workspace.name}
                  sub={depth > 0}
                  color={ink(workspace.color, '#4f46e5')}
                  count={count}
                  active={workspaceFilter === workspace.id}
                  onClick={() => onWorkspaceFilterChange(workspace.id)}
                  droppable={!!draggingProjectId}
                />
              )
            })}
            {(projects.some(isUnassigned) || draggingProjectId) && (
              <WorkspaceChip
                id="home-unassigned"
                workspaceId={null}
                label="No workspace"
                count={projects.filter(isUnassigned).length}
                active={workspaceFilter === 'unassigned'}
                onClick={() => onWorkspaceFilterChange('unassigned')}
                droppable={!!draggingProjectId}
              />
            )}
            {draggingProjectId && (
              <span className="text-xs ml-2" style={{ color: 'var(--color-muted)' }}>
                Drop on a workspace to move the project
              </span>
            )}
          </div>
        )}

        {/* ── Insights first, so they're visible without scrolling ── */}
        <Dashboard dataVersion={dataVersion ?? 0} overview={workspaceFilter} />

        {/* ── Jump back in ── */}
        {recent.length > 0 && workspaceFilter === 'all' && !text && (
          <section>
            <h2 className="section-label mb-3 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" /> Jump back in
            </h2>
            <div className="grid gap-3 grid-cols-1 @xl:grid-cols-2 @5xl:grid-cols-4">
              {recent.map(({ board, project }) => {
                const color = ink(board.color || project?.color, '#4f46e5')
                return (
                  <button
                    key={board.id}
                    onClick={() => onSelectBoard(board.id)}
                    className="card flex items-center gap-3 text-left px-3.5 py-3"
                  >
                    <span
                      className="w-8 h-8 rounded-md flex items-center justify-center shrink-0"
                      style={{
                        background: `color-mix(in oklab, ${color} 12%, transparent)`,
                        color
                      }}
                    >
                      <KanbanSquare className="w-4 h-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium truncate">{board.name}</span>
                      <span
                        className="block text-xs truncate"
                        style={{ color: 'var(--color-muted)' }}
                      >
                        {project?.name}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* ── Projects ── */}
        <section>
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 className="section-label flex items-center gap-1.5">
              <FolderKanban className="w-3.5 h-3.5" /> Projects
              <span className="font-normal normal-case tracking-normal">
                {visibleProjects.length}
              </span>
            </h2>
            <div className="relative">
              <Search
                className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 pointer-events-none"
                style={{ color: 'var(--color-muted)' }}
              />
              <input
                ref={filterRef}
                type="text"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setFilter('')
                    event.currentTarget.blur()
                  }
                }}
                placeholder="Filter projects…"
                className="aero-input pl-8 pr-8 h-8 text-[13px] w-44 @2xl:w-56"
                aria-label="Filter projects"
              />
              {filter ? (
                <button
                  onClick={() => setFilter('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--color-muted)' }}
                  aria-label="Clear filter"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : (
                <span className="kbd absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none">
                  /
                </span>
              )}
            </div>
          </div>
          {visibleProjects.length === 0 ? (
            <div
              className="py-14 flex flex-col items-center gap-3 border border-dashed text-center"
              style={{
                borderColor: 'var(--color-border-strong)',
                borderRadius: 'var(--radius-lg)'
              }}
            >
              <FolderOpen className="w-8 h-8" style={{ color: 'var(--color-muted)' }} />
              <p className="text-sm font-medium">
                {text ? `No projects match “${filter}”` : 'No projects here yet'}
              </p>
              {!text && (
                <button onClick={() => setShowCreateProject(true)} className="btn-primary">
                  <Plus className="w-4 h-4" /> New project
                </button>
              )}
            </div>
          ) : (
            <div className="grid gap-3 grid-cols-1 @2xl:grid-cols-2 @4xl:grid-cols-3 @6xl:grid-cols-4">
              {visibleProjects.map((project) => {
                const workspace = workspaces.find(
                  (candidate) => candidate.id === project.workspaceId
                )
                return (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    workspaceName={workspaceFilter === 'all' ? workspace?.name : undefined}
                    boards={boards.filter((board) => board.projectId === project.id)}
                    stats={statsByProject.get(project.id)}
                    now={now}
                    onOpen={() => onSelectProject(project.id)}
                  />
                )
              })}
              <button
                onClick={() => setShowCreateProject(true)}
                className="add-column-ghost flex items-center justify-center gap-1.5 min-h-[120px] text-[13px]"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <Plus className="w-4 h-4" />
                New project
              </button>
            </div>
          )}
        </section>

        <DragOverlay dropAnimation={null}>
          {draggedProject && (
            <div
              className="card inline-flex items-center gap-2 text-[13px] font-medium"
              style={{ boxShadow: 'var(--shadow-window)' }}
            >
              <span
                className="w-2.5 h-2.5 rounded-[3px]"
                style={{ background: ink(draggedProject.color, '#4f46e5') }}
              />
              {draggedProject.name}
            </div>
          )}
        </DragOverlay>
      </DndContext>

      {showCreateProject && (
        <ProjectModal
          title="Create Project"
          showGitHubRepo
          onClose={() => setShowCreateProject(false)}
          onCreate={handleCreateProject}
        />
      )}
    </div>
  )
}

const WorkspaceChip: React.FC<{
  id: string
  workspaceId: string | null
  label: string
  count: number
  active: boolean
  onClick: () => void
  droppable: boolean
  color?: string
  sub?: boolean
}> = ({ id, workspaceId, label, count, active, onClick, droppable, color, sub }) => {
  const { isOver, setNodeRef } = useDroppable({
    id,
    data: { workspaceId },
    disabled: id === 'home-all'
  })
  const highlighted = active || (droppable && isOver)
  return (
    <button
      ref={setNodeRef}
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className="workspace-chip inline-flex items-center gap-1.5 h-7 px-2.5 text-[13px] border transition-colors"
      data-active={highlighted || undefined}
      style={{
        borderRadius: 'var(--radius-sm)',
        borderColor: droppable && !highlighted ? 'var(--color-border-strong)' : 'transparent',
        borderStyle: droppable && !isOver && !active ? 'dashed' : 'solid',
        fontWeight: active ? 600 : 500
      }}
    >
      {color && (
        <Folder className="w-3.5 h-3.5" style={{ color }} fill="currentColor" fillOpacity={0.2} />
      )}
      {sub && !color && <span aria-hidden>↳</span>}
      <span className="max-w-[180px] truncate">{label}</span>
      <span className="text-xs tabular-nums opacity-70">{count}</span>
    </button>
  )
}

const ProjectCard: React.FC<{
  project: { id: string; name: string; color?: string; description?: string }
  workspaceName?: string
  boards: Array<{ id: string; name: string; color?: string }>
  stats?: ProjectStats
  now: number
  onOpen: () => void
}> = ({ project, workspaceName, boards, stats, now, onOpen }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `home-project:${project.id}`,
    data: { type: 'home-project', projectId: project.id }
  })
  const color = ink(project.color, '#4f46e5')
  const percent = stats && stats.total ? Math.round((stats.done / stats.total) * 100) : 0
  const allDone = !!stats && stats.total > 0 && stats.done === stats.total
  const boardLabel = `${boards.length} ${boards.length === 1 ? 'board' : 'boards'}`

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      role="link"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => event.key === 'Enter' && onOpen()}
      className="card flex flex-col gap-3.5 p-4"
      style={{ opacity: isDragging ? 0.4 : 1 }}
      aria-label={`Open project ${project.name}`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ background: color }}
          aria-hidden
        />
        <h3 className="text-sm font-semibold truncate flex-1" title={project.name}>
          {project.name}
        </h3>
        {stats && stats.total > 0 && (
          <span className="text-xs tabular-nums shrink-0" style={{ color: 'var(--color-muted)' }}>
            {percent}%
          </span>
        )}
      </div>

      <div className="progress" title={stats ? `${stats.done} of ${stats.total} tasks done` : ''}>
        <span
          style={{
            width: `${percent}%`,
            background: allDone ? 'var(--color-status-done)' : color
          }}
        />
      </div>

      <div
        className="flex items-center gap-x-2.5 gap-y-1 text-xs min-w-0"
        style={{ color: 'var(--color-muted)' }}
      >
        <span className="truncate">
          {workspaceName ? `${workspaceName} · ` : ''}
          {stats && stats.total ? `${stats.done}/${stats.total} tasks` : boardLabel}
        </span>
        <span className="flex-1" />
        {stats && stats.overdue > 0 ? (
          <span
            className="flex items-center gap-1 font-medium shrink-0"
            style={{ color: 'var(--color-alert)' }}
          >
            <AlertTriangle className="w-3 h-3" />
            {stats.overdue} overdue
          </span>
        ) : allDone ? (
          <span
            className="flex items-center gap-1 shrink-0"
            style={{ color: 'var(--color-status-done)' }}
          >
            <CheckCircle2 className="w-3 h-3" /> Done
          </span>
        ) : stats?.nextDeadline ? (
          <span className="flex items-center gap-1 shrink-0">
            <CalendarClock className="w-3 h-3" />
            {relativeDay(stats.nextDeadline, now)}
          </span>
        ) : null}
      </div>
    </div>
  )
}

const Welcome: React.FC<{
  onCreateProject: () => void
  showCreate: boolean
  onCloseCreate: () => void
  onCreate: (data: any) => void
}> = ({ onCreateProject, showCreate, onCloseCreate, onCreate }) => (
  <div className="max-w-2xl mx-auto px-6 py-16">
    <h1 className="text-2xl font-semibold tracking-tight">Welcome to Shipyard</h1>
    <p className="text-sm mt-2" style={{ color: 'var(--color-muted)' }}>
      Everything lives in plain Markdown files in this folder. Here is how it fits together:
    </p>
    <ol className="mt-6 space-y-3">
      {[
        [
          Folder,
          'Workspaces',
          'Optional groups for related projects, like “Clients” or “Home lab”.'
        ],
        [FolderKanban, 'Projects', 'Something you are building or doing. Start here.'],
        [
          KanbanSquare,
          'Boards',
          'Kanban boards inside a project, with columns such as To do → Done.'
        ],
        [ListChecks, 'Tasks', 'Cards on a board, with notes, deadlines, tags and subtasks.']
      ].map(([Icon, name, text], index) => {
        const IconComponent = Icon as React.ElementType
        return (
          <li key={name as string} className="card flex items-start gap-3 cursor-default">
            <span
              className="w-8 h-8 rounded-md flex items-center justify-center shrink-0"
              style={{ background: 'var(--color-primary-soft)', color: 'var(--color-primary)' }}
            >
              <IconComponent className="w-4 h-4" />
            </span>
            <div>
              <div className="text-sm font-semibold">
                {index + 1}. {name as string}
              </div>
              <div className="text-[13px]" style={{ color: 'var(--color-muted)' }}>
                {text as string}
              </div>
            </div>
          </li>
        )
      })}
    </ol>
    <div className="flex flex-wrap gap-2 mt-6">
      <button onClick={onCreateProject} className="btn-primary">
        <Plus className="w-4 h-4" /> Create your first project
      </button>
      <button onClick={() => openQuickCreate('workspace')} className="btn-secondary">
        <Folder className="w-4 h-4" /> New workspace
      </button>
    </div>
    <p className="text-xs mt-6" style={{ color: 'var(--color-muted)' }}>
      Tip: press <span className="kbd">Ctrl</span> <span className="kbd">K</span> anywhere to search
      and run commands, or <span className="kbd">?</span> to see every shortcut.
    </p>
    {showCreate && (
      <ProjectModal
        title="Create Project"
        showGitHubRepo
        onClose={onCloseCreate}
        onCreate={onCreate}
      />
    )}
  </div>
)
