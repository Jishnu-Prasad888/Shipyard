import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { ink } from '../../lib/ink'
import {
  CalendarDays,
  ChevronRight,
  Edit2,
  Folder,
  FolderKanban,
  FolderPlus,
  Home,
  KanbanSquare,
  Keyboard,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  ShipWheel,
  Sun,
  Trash2,
  X
} from 'lucide-react'
import {
  DndContext,
  DragEndEvent,
  DragStartEvent,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors
} from '@dnd-kit/core'
import { ProjectModal } from '../Projects/ProjectModal'
import { canMoveWorkspace } from '../../lib/hierarchy'
import type { RootState } from '../../store'
import { effectiveKeyboardShortcuts, shortcutTitle, strokesFor } from '../../lib/keyboardShortcuts'
import {
  openCommandPalette,
  openQuickCreate,
  openSettings,
  openShortcutsHelp
} from '../../lib/overlays'
import { runAppAction } from '../../lib/navigation'
import { Keys } from '../common/Keys'

interface SidebarProps {
  onSelectProject: (projectId: string) => void
  selectedProjectId: string | null
  onSelectBoard: (boardId: string, projectId: string) => void
  selectedBoardId: string | null
  onGoHome: () => void
  isHome: boolean
  onOpenCalendar: () => void
  isCalendar: boolean
  onSelectWorkspace: (workspaceId: string) => void
  selectedWorkspaceId?: string | null
  onCollapse: () => void
  onDataChange?: () => void
}

type MenuTarget = {
  x: number
  y: number
  type: 'workspace' | 'project' | 'unassigned'
  id: string | null
}

const COLORS = [
  '#4f46e5',
  '#2563eb',
  '#0891b2',
  '#059669',
  '#65a30d',
  '#d97706',
  '#dc2626',
  '#db2777',
  '#7c3aed',
  '#52525b'
]

const MIN_WIDTH = 220
const MAX_WIDTH = 420
const DEFAULT_WIDTH = 264

const readStoredExpansion = (): string[] | null => {
  try {
    const raw = localStorage.getItem('shipyard:sidebar-expanded')
    return raw ? (JSON.parse(raw) as string[]) : null
  } catch {
    return null
  }
}

const folderName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() || path

export const Sidebar: React.FC<SidebarProps> = ({
  onSelectProject,
  selectedProjectId,
  onSelectBoard,
  selectedBoardId,
  onGoHome,
  isHome,
  onOpenCalendar,
  isCalendar,
  onSelectWorkspace,
  selectedWorkspaceId,
  onCollapse,
  onDataChange
}) => {
  const settings = useSelector((state: RootState) => state.settings)
  const shortcuts = useMemo(
    () => effectiveKeyboardShortcuts(settings.keyboardShortcuts),
    [settings.keyboardShortcuts]
  )
  const isDark = (settings.colorMode || settings.theme) === 'dark'
  const [width, setWidth] = useState(() => {
    const storedWidth = Number(localStorage.getItem('shipyard:sidebar-width'))
    return Number.isFinite(storedWidth) && storedWidth > 0
      ? Math.min(Math.max(storedWidth, MIN_WIDTH), MAX_WIDTH)
      : DEFAULT_WIDTH
  })
  const resizeCleanupRef = useRef<(() => void) | null>(null)
  const [projects, setProjects] = useState<any[]>([])
  const [workspaces, setWorkspaces] = useState<any[]>([])
  const [boards, setBoards] = useState<any[]>([])
  const [sourceLabel, setSourceLabel] = useState<string>('')
  // Expanded workspaces and projects are remembered; on first run every
  // workspace starts open so projects are visible without hunting for them.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(readStoredExpansion() || []))
  const expandAllOnLoad = useRef(readStoredExpansion() === null)
  useEffect(() => {
    try {
      localStorage.setItem('shipyard:sidebar-expanded', JSON.stringify([...expanded]))
    } catch {
      // Storage can be unavailable; expansion just won't be remembered.
    }
  }, [expanded])
  const [menu, setMenu] = useState<MenuTarget | null>(null)
  const [showProjectModal, setShowProjectModal] = useState(false)
  const [editingProject, setEditingProject] = useState<any>(null)
  const [showWorkspaceModal, setShowWorkspaceModal] = useState(false)
  const [workspaceName, setWorkspaceName] = useState('')
  const [targetWorkspaceId, setTargetWorkspaceId] = useState<string | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))

  const toggle = (id: string): void =>
    setExpanded((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const projectsForWorkspace = (workspaceId: string | null) =>
    projects.filter((project) =>
      workspaceId ? project.workspaceId === workspaceId : !project.workspaceId
    )

  const loadData = async () => {
    const [projectRows, workspaceRows, boardRows] = await Promise.all([
      window.electron.db.findAll('projects'),
      window.electron.db.findAll('workspaces'),
      window.electron.db.findAll('boards')
    ])
    setProjects(projectRows)
    setWorkspaces(workspaceRows)
    setBoards(boardRows)
    if (expandAllOnLoad.current) {
      expandAllOnLoad.current = false
      setExpanded(new Set(workspaceRows.map((workspace: { id: string }) => workspace.id)))
    }
  }

  useEffect(() => {
    void loadData()
    const reload = () => void loadData()
    window.addEventListener('reload-projects', reload)
    window.electron.source
      .status()
      .then((status) => {
        const active = status?.active
        if (!active) return
        setSourceLabel(
          active.label ||
            (active.kind === 'local' ? folderName(active.path) : `Shared · ${active.address}`)
        )
      })
      .catch(() => undefined)
    return () => window.removeEventListener('reload-projects', reload)
  }, [])

  // Reveal where you are: open the selected project's workspaces and the
  // project itself, so the highlighted row is always visible.
  useEffect(() => {
    if (!selectedProjectId) return
    const project = projects.find((candidate) => candidate.id === selectedProjectId)
    if (!project) return
    const toOpen: string[] = [`project:${project.id}`]
    const seen = new Set<string>()
    let workspace = workspaces.find((candidate) => candidate.id === project.workspaceId)
    while (workspace && !seen.has(workspace.id)) {
      seen.add(workspace.id)
      toOpen.push(workspace.id)
      workspace = workspaces.find((candidate) => candidate.id === workspace.parentWorkspaceId)
    }
    setExpanded((previous) =>
      toOpen.every((id) => previous.has(id)) ? previous : new Set([...previous, ...toOpen])
    )
  }, [selectedProjectId, projects, workspaces])

  useEffect(() => {
    window.setTimeout(() => {
      document.querySelector('[data-sidebar-current="true"]')?.scrollIntoView({ block: 'nearest' })
    }, 50)
  }, [selectedProjectId, selectedBoardId])

  useEffect(() => {
    localStorage.setItem('shipyard:sidebar-width', String(width))
  }, [width])

  useEffect(
    () => () => {
      resizeCleanupRef.current?.()
    },
    []
  )

  const handleResizeStart = (event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    resizeCleanupRef.current?.()

    const startX = event.clientX
    const startWidth = width
    const handleMove = (moveEvent: MouseEvent): void => {
      const nextWidth = startWidth + moveEvent.clientX - startX
      setWidth(Math.min(Math.max(nextWidth, MIN_WIDTH), MAX_WIDTH))
    }
    const stopResize = (): void => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', stopResize)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      resizeCleanupRef.current = null
    }

    resizeCleanupRef.current = stopResize
    document.body.style.cursor = 'ew-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', stopResize)
  }

  useEffect(() => {
    const close = () => setMenu(null)
    const closeContextMenu = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('.context-menu')) return
      setMenu(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null)
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', closeOnEscape)
    window.addEventListener('contextmenu', closeContextMenu, { capture: true })
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('contextmenu', closeContextMenu, { capture: true })
    }
  }, [])

  const refresh = async () => {
    await loadData()
    onDataChange?.()
  }

  const createProject = async (data: any) => {
    const created = await window.electron.db.create('projects', {
      ...data,
      workspaceId: targetWorkspaceId,
      boardIds: JSON.stringify([]),
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    setShowProjectModal(false)
    setTargetWorkspaceId(null)
    if (targetWorkspaceId) {
      setExpanded((previous) => new Set(previous).add(targetWorkspaceId))
    }
    await refresh()
    if (created?.id) onSelectProject(created.id)
  }

  const updateProject = async (data: any) => {
    if (!editingProject) return
    await window.electron.db.update('projects', editingProject.id, {
      ...data,
      updatedAt: Date.now()
    })
    setEditingProject(null)
    await refresh()
  }

  const createWorkspace = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!workspaceName.trim()) return
    await window.electron.db.create('workspaces', {
      name: workspaceName.trim(),
      color: '#4f46e5',
      parentWorkspaceId: targetWorkspaceId,
      createdAt: Date.now()
    })
    setWorkspaceName('')
    setTargetWorkspaceId(null)
    setShowWorkspaceModal(false)
    if (targetWorkspaceId) {
      setExpanded((previous) => new Set(previous).add(targetWorkspaceId))
    }
    await refresh()
  }

  const deleteProject = async (projectId: string) => {
    const project = await window.electron.db.findById('projects', projectId)
    const [allBoards, columns, tasks, subtasks, statuses, connections] = await Promise.all([
      window.electron.db.findAll('boards'),
      window.electron.db.findAll('columns'),
      window.electron.db.findAll('tasks'),
      window.electron.db.findAll('subtasks'),
      window.electron.db.findAll('statuses'),
      window.electron.db.findAll('connections')
    ])
    const projectBoards = allBoards.filter((board: any) => board.projectId === projectId)
    const boardIds = new Set(projectBoards.map((board: any) => board.id))
    const projectColumns = columns.filter((column: any) => boardIds.has(column.boardId))
    const columnIds = new Set(projectColumns.map((column: any) => column.id))
    const projectTasks = tasks.filter(
      (task: any) => boardIds.has(task.boardId) || columnIds.has(task.columnId)
    )
    const taskIds = new Set(projectTasks.map((task: any) => task.id))
    const projectSubtasks = subtasks.filter((subtask: any) => taskIds.has(subtask.taskId))
    const projectStatuses = statuses.filter((status: any) => boardIds.has(status.boardId))
    const projectConnections = connections.filter((connection: any) =>
      boardIds.has(connection.boardId)
    )

    await window.electron.db.delete('projects', projectId)
    setMenu(null)
    if (selectedProjectId === projectId) onGoHome()
    await refresh()
    window.dispatchEvent(
      new CustomEvent('show-toast', {
        detail: {
          message: `Project "${project?.name}" deleted`,
          onUndo: async () => {
            await window.electron.db.create('projects', project)
            for (const board of projectBoards) await window.electron.db.create('boards', board)
            for (const column of projectColumns) await window.electron.db.create('columns', column)
            for (const task of projectTasks) await window.electron.db.create('tasks', task)
            for (const subtask of projectSubtasks)
              await window.electron.db.create('subtasks', subtask)
            for (const status of projectStatuses)
              await window.electron.db.create('statuses', status)
            for (const connection of projectConnections) {
              await window.electron.db.create('connections', connection)
            }
            await refresh()
          }
        }
      })
    )
  }

  const deleteWorkspace = async (workspaceId: string) => {
    const collectWorkspaceTree = (id: string): any[] => {
      const workspace = workspaces.find((candidate) => candidate.id === id)
      if (!workspace) return []
      return [
        workspace,
        ...workspaces
          .filter((candidate) => candidate.parentWorkspaceId === id)
          .flatMap((child) => collectWorkspaceTree(child.id))
      ]
    }
    const workspaceTree = collectWorkspaceTree(workspaceId)
    const workspaceIds = new Set(workspaceTree.map((workspace) => workspace.id))
    const assignedProjects = projects.filter((project) => workspaceIds.has(project.workspaceId))
    for (const project of assignedProjects) {
      await window.electron.db.update('projects', project.id, { workspaceId: null })
    }
    await window.electron.db.delete('workspaces', workspaceId)
    setMenu(null)
    await refresh()
    window.dispatchEvent(
      new CustomEvent('show-toast', {
        detail: {
          message: `Workspace "${workspaceTree[0]?.name}" deleted`,
          onUndo: async () => {
            for (const workspace of workspaceTree) {
              await window.electron.db.create('workspaces', workspace)
            }
            for (const project of assignedProjects) {
              await window.electron.db.update('projects', project.id, {
                workspaceId: project.workspaceId
              })
            }
            await refresh()
          }
        }
      })
    )
  }

  const [draggingType, setDraggingType] = useState<'project' | 'workspace' | null>(null)

  const handleDragStart = ({ active }: DragStartEvent) => {
    const type = active.data.current?.type
    if (type === 'project') setDraggingType('project')
    else if (type === 'workspace-item') setDraggingType('workspace')
    else setDraggingType(null)
  }

  const moveWorkspace = async (workspaceId: string, parentId: string | null) => {
    const workspace = workspaces.find((candidate) => candidate.id === workspaceId)
    if (!workspace || (workspace.parentWorkspaceId || null) === parentId) return
    if (!canMoveWorkspace(workspaces, workspaceId, parentId)) {
      window.dispatchEvent(
        new CustomEvent('show-toast', {
          detail: { message: "A workspace can't be moved into one of its own sub-workspaces" }
        })
      )
      return
    }
    try {
      await window.electron.db.update('workspaces', workspaceId, { parentWorkspaceId: parentId })
      if (parentId) setExpanded((previous) => new Set(previous).add(parentId))
      await refresh()
    } catch (error) {
      showMoveError(error)
    }
  }

  const showMoveError = (error: unknown) =>
    window.dispatchEvent(
      new CustomEvent('show-toast', { detail: { message: `Could not move: ${String(error)}` } })
    )

  const handleDragEnd = async ({ active, over }: DragEndEvent) => {
    setDraggingType(null)
    if (!over) return
    const activeType = active.data.current?.type
    const overType = over.data.current?.type

    if (activeType === 'project' && overType === 'workspace') {
      const workspaceId = over.id === 'unassigned' ? null : String(over.id)
      const project = projects.find((candidate) => candidate.id === String(active.id))
      if (project && (project.workspaceId || null) === workspaceId) return
      try {
        await window.electron.db.update('projects', String(active.id), { workspaceId })
        if (workspaceId) setExpanded((previous) => new Set(previous).add(workspaceId))
        await refresh()
      } catch (error) {
        showMoveError(error)
      }
      return
    }

    if (activeType === 'workspace-item') {
      const workspaceId = String(active.data.current?.workspaceId)
      if (String(over.id) === workspaceId) return
      if (overType === 'workspace-root') await moveWorkspace(workspaceId, null)
      else if (overType === 'workspace' && over.id !== 'unassigned')
        await moveWorkspace(workspaceId, String(over.id))
    }
  }

  const openMenu = (event: React.MouseEvent, type: MenuTarget['type'], id: string | null) => {
    event.preventDefault()
    event.stopPropagation()
    // From a "⋯" button, open under the button rather than at the pointer.
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const fromButton = event.type === 'click'
    setMenu({
      x: fromButton ? rect.left : event.clientX,
      y: fromButton ? rect.bottom + 4 : event.clientY,
      type,
      id
    })
  }

  const changeColor = async (color: string) => {
    if (!menu?.id) return
    if (menu.type === 'workspace') {
      await window.electron.db.update('workspaces', menu.id, { color })
    } else if (menu.type === 'project') {
      await window.electron.db.update('projects', menu.id, { color })
    }
    setMenu(null)
    await refresh()
  }

  const newProjectIn = (workspaceId: string | null) => {
    setTargetWorkspaceId(workspaceId)
    setShowProjectModal(true)
    setMenu(null)
  }

  const newWorkspaceIn = (workspaceId: string | null) => {
    setTargetWorkspaceId(workspaceId)
    setShowWorkspaceModal(true)
    setMenu(null)
  }

  const renderProject = (project: any, depth: number) => {
    const projectBoards = boards.filter((board) => board.projectId === project.id)
    const open = expanded.has(`project:${project.id}`)
    return (
      <ProjectRow
        key={project.id}
        project={project}
        boards={projectBoards}
        depth={depth}
        expanded={open}
        onToggle={() => toggle(`project:${project.id}`)}
        selected={selectedProjectId === project.id && !selectedBoardId}
        selectedBoardId={selectedBoardId}
        onSelect={(id) => {
          onSelectProject(id)
          if (!open) toggle(`project:${project.id}`)
        }}
        onSelectBoard={(boardId) => onSelectBoard(boardId, project.id)}
        onMenu={(event) => openMenu(event, 'project', project.id)}
      />
    )
  }

  const renderWorkspaces = (parentWorkspaceId: string | null = null, depth = 0): React.ReactNode =>
    workspaces
      .filter((workspace) => (workspace.parentWorkspaceId || null) === parentWorkspaceId)
      .map((workspace) => {
        const isExpanded = expanded.has(workspace.id)
        const workspaceProjects = projectsForWorkspace(workspace.id)
        const childWorkspaces = workspaces.filter(
          (candidate) => candidate.parentWorkspaceId === workspace.id
        )
        return (
          <div key={workspace.id}>
            <WorkspaceRow
              workspace={workspace}
              depth={depth}
              count={workspaceProjects.length}
              expanded={isExpanded}
              selected={selectedWorkspaceId === workspace.id}
              onToggle={() => toggle(workspace.id)}
              onOpen={() => onSelectWorkspace(workspace.id)}
              onAddProject={() => newProjectIn(workspace.id)}
              onMenu={(event) => openMenu(event, 'workspace', workspace.id)}
            />
            {isExpanded && (
              <div>
                {renderWorkspaces(workspace.id, depth + 1)}
                {workspaceProjects.map((project) => renderProject(project, depth + 1))}
                {childWorkspaces.length === 0 && workspaceProjects.length === 0 && (
                  <button
                    onClick={() => newProjectIn(workspace.id)}
                    className="nav-item w-full text-xs on-sidebar-muted"
                    style={{ paddingLeft: `${(depth + 1) * 14 + 26}px` }}
                  >
                    <Plus className="w-3.5 h-3.5" /> Add a project
                  </button>
                )}
              </div>
            )}
          </div>
        )
      })

  const unassigned = projectsForWorkspace(null)
  const shortcutHint = (action: Parameters<typeof strokesFor>[1]) => {
    const strokes = strokesFor(shortcuts, action)
    return strokes ? <Keys strokes={strokes} /> : null
  }

  return (
    <aside
      className="relative flex flex-col h-full z-10 shrink-0 border-r select-none"
      style={{
        width,
        minWidth: MIN_WIDTH,
        maxWidth: MAX_WIDTH,
        background: 'var(--color-sidebar)',
        borderColor: 'var(--color-border)'
      }}
      aria-label="Sidebar"
    >
      {/* Brand + open folder */}
      <div className="flex items-center gap-2.5 px-3 h-12 shrink-0">
        <div
          className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
          style={{ background: 'var(--color-primary)', color: 'var(--color-on-primary)' }}
        >
          <ShipWheel className="w-4 h-4" strokeWidth={2.25} />
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-[13px] font-semibold on-sidebar">Shipyard</div>
          {sourceLabel && (
            <div className="text-[11px] truncate on-sidebar-muted" title={sourceLabel}>
              {sourceLabel}
            </div>
          )}
        </div>
        <button
          onClick={onCollapse}
          className="aero-icon-button p-1.5"
          title={`Hide sidebar ${shortcutTitle(strokesFor(shortcuts, 'toggleSidebar'))}`.trim()}
          aria-label="Hide sidebar"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* Search and create */}
      <div className="px-2 pb-2 space-y-0.5 shrink-0">
        <button
          onClick={openCommandPalette}
          className="w-full flex items-center gap-2 px-2 h-8 text-[13px] border mb-1.5"
          style={{
            background: 'var(--color-surface)',
            borderColor: 'var(--color-border)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--color-sidebar-foreground-muted)',
            boxShadow: 'var(--shadow-control)'
          }}
        >
          <Search className="w-4 h-4" />
          <span className="flex-1 text-left">Search…</span>
          {shortcutHint('commandPalette')}
        </button>
        <button onClick={() => openQuickCreate(null)} className="nav-item w-full">
          <Plus className="w-4 h-4 on-sidebar-muted" />
          <span className="flex-1 text-left">New…</span>
          <span className="opacity-80">{shortcutHint('quickCreate')}</span>
        </button>
        <button
          onClick={onGoHome}
          className={`nav-item w-full ${isHome && !selectedWorkspaceId ? 'active' : ''}`}
        >
          <Home className="w-4 h-4 on-sidebar-muted" />
          <span className="flex-1 text-left">Overview</span>
        </button>
        <button
          onClick={onOpenCalendar}
          className={`nav-item w-full ${isCalendar ? 'active' : ''}`}
        >
          <CalendarDays className="w-4 h-4 on-sidebar-muted" />
          <span className="flex-1 text-left">Calendar</span>
        </button>
      </div>

      {/* Tree */}
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        <DndContext
          sensors={sensors}
          collisionDetection={pointerWithin}
          measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={() => setDraggingType(null)}
        >
          <SectionHeader
            label="Workspaces"
            onAdd={() => newWorkspaceIn(null)}
            addLabel="New workspace"
          />
          {workspaces.length === 0 && (
            <button
              onClick={() => newWorkspaceIn(null)}
              className="nav-item w-full text-xs on-sidebar-muted"
            >
              <FolderPlus className="w-3.5 h-3.5" /> Group projects into a workspace
            </button>
          )}
          {renderWorkspaces()}
          {draggingType === 'workspace' && <WorkspaceRootDropZone />}

          <UnassignedDropZone
            onContextMenu={(event) => openMenu(event, 'unassigned', null)}
            onAdd={() => newProjectIn(null)}
            dragging={draggingType === 'project'}
          >
            {unassigned.map((project) => renderProject(project, 0))}
            {!unassigned.length && (
              <p className="px-2 py-1 text-xs on-sidebar-muted">
                {draggingType === 'project'
                  ? 'Drop here to remove from its workspace'
                  : 'Projects outside any workspace appear here.'}
              </p>
            )}
          </UnassignedDropZone>
        </DndContext>
      </div>

      {/* Footer */}
      <div
        className="flex items-center gap-1 px-2 py-2 border-t shrink-0"
        style={{ borderColor: 'var(--color-sidebar-divider)' }}
      >
        <button
          onClick={() => openSettings()}
          className="nav-item flex-1"
          title={`Settings ${shortcutTitle(strokesFor(shortcuts, 'openSettings'))}`.trim()}
        >
          <Settings className="w-4 h-4 on-sidebar-muted" />
          Settings
        </button>
        <button
          onClick={openShortcutsHelp}
          className="aero-icon-button p-1.5"
          title={`Keyboard shortcuts ${shortcutTitle(strokesFor(shortcuts, 'showShortcuts'))}`.trim()}
          aria-label="Keyboard shortcuts"
        >
          <Keyboard className="w-4 h-4" />
        </button>
        <button
          onClick={() => runAppAction('toggleTheme')}
          className="aero-icon-button p-1.5"
          title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>

      {menu && (
        <div
          className="context-menu fixed z-50 min-w-[210px] animate-brutal-in"
          style={{
            top: Math.min(menu.y, window.innerHeight - 300),
            left: Math.min(menu.x, window.innerWidth - 230)
          }}
          onClick={(event) => event.stopPropagation()}
          role="menu"
        >
          {(menu.type === 'workspace' || menu.type === 'unassigned') && (
            <button className="context-menu-item" onClick={() => newProjectIn(menu.id)}>
              <Plus className="w-4 h-4" /> New project
            </button>
          )}
          {menu.type === 'workspace' && (
            <>
              <button className="context-menu-item" onClick={() => newWorkspaceIn(menu.id)}>
                <FolderPlus className="w-4 h-4" /> New sub-workspace
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  if (menu.id) onSelectWorkspace(menu.id)
                  setMenu(null)
                }}
              >
                <Folder className="w-4 h-4" /> Open overview
              </button>
            </>
          )}
          {menu.type === 'project' && (
            <>
              <button
                className="context-menu-item"
                onClick={() => {
                  if (menu.id) onSelectProject(menu.id)
                  setMenu(null)
                }}
              >
                <FolderKanban className="w-4 h-4" /> Open project
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  setEditingProject(projects.find((project) => project.id === menu.id))
                  setMenu(null)
                }}
              >
                <Edit2 className="w-4 h-4" /> Edit project
              </button>
            </>
          )}
          {(menu.type === 'workspace' || menu.type === 'project') && (
            <div
              className="px-2.5 py-2 my-1 border-y"
              style={{ borderColor: 'var(--color-border)' }}
            >
              <div
                className="text-[11px] font-medium mb-1.5"
                style={{ color: 'var(--color-muted)' }}
              >
                Color
              </div>
              <div className="flex flex-wrap gap-1.5">
                {COLORS.map((color) => (
                  <button
                    key={color}
                    onClick={() => changeColor(color)}
                    className="w-5 h-5 rounded-full hover:scale-110 transition-transform"
                    style={{ backgroundColor: color }}
                    aria-label={`Set color ${color}`}
                  />
                ))}
              </div>
            </div>
          )}
          {menu.type === 'workspace' && (
            <button
              className="context-menu-item danger"
              onClick={() => menu.id && deleteWorkspace(menu.id)}
            >
              <Trash2 className="w-4 h-4" /> Delete workspace
            </button>
          )}
          {menu.type === 'project' && (
            <button
              className="context-menu-item danger"
              onClick={() => menu.id && deleteProject(menu.id)}
            >
              <Trash2 className="w-4 h-4" /> Delete project
            </button>
          )}
        </div>
      )}

      {showProjectModal && (
        <ProjectModal
          title="Create Project"
          showGitHubRepo
          onClose={() => setShowProjectModal(false)}
          onCreate={createProject}
        />
      )}
      {editingProject && (
        <ProjectModal
          title="Edit Project"
          showGitHubRepo
          initialData={editingProject}
          onClose={() => setEditingProject(null)}
          onCreate={updateProject}
        />
      )}
      {showWorkspaceModal && (
        <div
          className="fixed inset-0 flex items-center justify-center z-50 animate-fade-in"
          style={{ background: 'rgb(0 0 0 / 0.32)' }}
          onClick={() => setShowWorkspaceModal(false)}
        >
          <form
            className="aero-window w-full max-w-sm p-5 space-y-4"
            onSubmit={createWorkspace}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.key === 'Escape' && setShowWorkspaceModal(false)}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold">
                {targetWorkspaceId ? 'New sub-workspace' : 'New workspace'}
              </h2>
              <button
                type="button"
                className="aero-icon-button p-1"
                onClick={() => setShowWorkspaceModal(false)}
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs" style={{ color: 'var(--color-muted)' }}>
              Workspaces group related projects, like “Clients” or “Side projects”.
            </p>
            <input
              autoFocus
              value={workspaceName}
              onChange={(event) => setWorkspaceName(event.target.value)}
              placeholder="Workspace name"
              className="aero-input w-full px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowWorkspaceModal(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={!workspaceName.trim()}>
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      <div
        onMouseDown={handleResizeStart}
        className="absolute top-0 -right-1 h-full w-2 cursor-ew-resize z-30"
        aria-hidden="true"
        title="Drag to resize sidebar"
      />
    </aside>
  )
}

const SectionHeader = ({
  label,
  onAdd,
  addLabel
}: {
  label: string
  onAdd?: () => void
  addLabel?: string
}) => (
  <div className="group flex items-center justify-between px-2 pt-3 pb-1">
    <span className="section-label" style={{ color: 'var(--color-sidebar-section)' }}>
      {label}
    </span>
    {onAdd && (
      <button
        onClick={onAdd}
        className="aero-icon-button p-0.5 opacity-0 group-hover:opacity-100 focus:opacity-100"
        title={addLabel}
        aria-label={addLabel}
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    )}
  </div>
)

const RowActions = ({ children }: { children: React.ReactNode }) => (
  <span className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
    {children}
  </span>
)

const RowIconButton = ({
  onClick,
  label,
  children
}: {
  onClick: (event: React.MouseEvent) => void
  label: string
  children: React.ReactNode
}) => (
  <span
    role="button"
    tabIndex={0}
    onPointerDown={(event) => event.stopPropagation()}
    onClick={(event) => {
      event.stopPropagation()
      onClick(event)
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        event.stopPropagation()
        onClick(event as unknown as React.MouseEvent)
      }
    }}
    className="p-0.5 rounded on-sidebar-muted hover-on-sidebar"
    style={{ lineHeight: 0 }}
    title={label}
    aria-label={label}
  >
    {children}
  </span>
)

const Chevron = ({
  open,
  onToggle,
  hidden
}: {
  open: boolean
  onToggle: () => void
  hidden?: boolean
}) => (
  <span
    role="button"
    tabIndex={-1}
    aria-label={open ? 'Collapse' : 'Expand'}
    onPointerDown={(event) => event.stopPropagation()}
    onClick={(event) => {
      event.stopPropagation()
      onToggle()
    }}
    className="w-4 h-4 flex items-center justify-center shrink-0 rounded on-sidebar-muted hover-on-sidebar"
    style={{ visibility: hidden ? 'hidden' : undefined }}
  >
    <ChevronRight
      className="w-3.5 h-3.5 transition-transform duration-100"
      style={{ transform: open ? 'rotate(90deg)' : undefined }}
    />
  </span>
)

const WorkspaceRow = ({
  workspace,
  depth,
  count,
  expanded,
  selected,
  onToggle,
  onOpen,
  onAddProject,
  onMenu
}: {
  workspace: any
  depth: number
  count: number
  expanded: boolean
  selected: boolean
  onToggle: () => void
  onOpen: () => void
  onAddProject: () => void
  onMenu: (event: React.MouseEvent) => void
}) => {
  const { isOver, setNodeRef } = useDroppable({ id: workspace.id, data: { type: 'workspace' } })
  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    isDragging
  } = useDraggable({
    id: `workspace-item:${workspace.id}`,
    data: { type: 'workspace-item', workspaceId: workspace.id }
  })
  return (
    <div
      ref={(node) => {
        setNodeRef(node)
        setDragRef(node)
      }}
      className={isDragging ? 'opacity-40' : ''}
      onContextMenu={onMenu}
    >
      <div
        {...listeners}
        {...attributes}
        role="treeitem"
        aria-expanded={expanded}
        tabIndex={0}
        onClick={onToggle}
        onDoubleClick={onOpen}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onOpen()
          else if (event.key === 'ArrowRight' && !expanded) onToggle()
          else if (event.key === 'ArrowLeft' && expanded) onToggle()
        }}
        className={`group nav-item w-full ${selected ? 'active' : ''}`}
        style={{
          paddingLeft: `${depth * 14 + 4}px`,
          outline: isOver && !isDragging ? '2px solid var(--color-primary)' : undefined,
          outlineOffset: -2
        }}
        title={`${workspace.name}: click to expand, double-click for its overview. Drag onto another workspace to nest it.`}
      >
        <Chevron open={expanded} onToggle={onToggle} />
        <Folder
          className="w-4 h-4 shrink-0"
          style={{ color: ink(workspace.color, '#4f46e5') }}
          fill="currentColor"
          fillOpacity={0.18}
        />
        <span className="truncate flex-1 font-semibold">{workspace.name}</span>
        <span className="text-[11px] on-sidebar-muted group-hover:hidden">{count || ''}</span>
        <RowActions>
          <RowIconButton onClick={onAddProject} label="New project here">
            <Plus className="w-3.5 h-3.5" />
          </RowIconButton>
          <RowIconButton onClick={onMenu} label="More">
            <MoreHorizontal className="w-3.5 h-3.5" />
          </RowIconButton>
        </RowActions>
      </div>
    </div>
  )
}

const WorkspaceRootDropZone = () => {
  const { isOver, setNodeRef } = useDroppable({
    id: 'workspace-root',
    data: { type: 'workspace-root' }
  })
  return (
    <div
      ref={setNodeRef}
      className="mx-1 my-1 px-3 py-2 text-xs text-center border border-dashed on-sidebar-muted"
      style={{
        borderRadius: 'var(--radius-sm)',
        borderColor: isOver ? 'var(--color-primary)' : 'var(--color-border-strong)',
        background: isOver ? 'var(--color-primary-soft)' : undefined
      }}
    >
      Drop here to move to the top level
    </div>
  )
}

const UnassignedDropZone = ({
  onContextMenu,
  onAdd,
  dragging,
  children
}: {
  onContextMenu: (event: React.MouseEvent) => void
  onAdd: () => void
  dragging: boolean
  children: React.ReactNode
}) => {
  const { isOver, setNodeRef } = useDroppable({ id: 'unassigned', data: { type: 'workspace' } })
  return (
    <div
      ref={setNodeRef}
      onContextMenu={onContextMenu}
      className="mt-2 pb-1"
      style={{
        borderRadius: 'var(--radius-sm)',
        outline: isOver
          ? '2px solid var(--color-primary)'
          : dragging
            ? '1px dashed var(--color-border-strong)'
            : undefined,
        outlineOffset: -1
      }}
    >
      <SectionHeader label="Projects without a workspace" onAdd={onAdd} addLabel="New project" />
      {children}
    </div>
  )
}

const ProjectRow = ({
  project,
  boards,
  depth,
  expanded,
  onToggle,
  selected,
  selectedBoardId,
  onSelect,
  onSelectBoard,
  onMenu
}: {
  project: any
  boards: any[]
  depth: number
  expanded: boolean
  onToggle: () => void
  selected: boolean
  selectedBoardId: string | null
  onSelect: (id: string) => void
  onSelectBoard: (id: string) => void
  onMenu: (event: React.MouseEvent) => void
}) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: project.id,
    data: { type: 'project', project }
  })
  const color = ink(project.color, '#4f46e5')

  return (
    <div ref={setNodeRef} className={isDragging ? 'opacity-40' : ''}>
      <div
        {...listeners}
        {...attributes}
        role="treeitem"
        aria-expanded={expanded}
        aria-current={selected ? 'page' : undefined}
        tabIndex={0}
        data-sidebar-current={selected ? 'true' : undefined}
        onContextMenu={onMenu}
        onClick={() => onSelect(project.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSelect(project.id)
          else if (event.key === 'ArrowRight' && !expanded) onToggle()
          else if (event.key === 'ArrowLeft' && expanded) onToggle()
        }}
        className={`group nav-item w-full ${selected ? 'active' : ''}`}
        style={{ paddingLeft: `${depth * 14 + 4}px` }}
        title={`${project.name}. Drag onto a workspace to move it.`}
      >
        <Chevron open={expanded} onToggle={onToggle} hidden={!boards.length} />
        <span
          className="w-2.5 h-2.5 rounded-[3px] shrink-0 mx-[3px]"
          style={{ background: color }}
        />
        <span className="truncate flex-1">{project.name}</span>
        <RowActions>
          <RowIconButton onClick={onMenu} label="More">
            <MoreHorizontal className="w-3.5 h-3.5" />
          </RowIconButton>
        </RowActions>
      </div>
      {expanded &&
        boards.map((board) => {
          const current = selectedBoardId === board.id
          return (
            <button
              key={board.id}
              onClick={() => onSelectBoard(board.id)}
              className={`nav-item w-full ${current ? 'active' : ''}`}
              style={{ paddingLeft: `${(depth + 1) * 14 + 24}px` }}
              aria-current={current ? 'page' : undefined}
              data-sidebar-current={current ? 'true' : undefined}
            >
              <KanbanSquare className="w-3.5 h-3.5 shrink-0 on-sidebar-muted" />
              <span className="truncate">{board.name}</span>
            </button>
          )
        })}
    </div>
  )
}
