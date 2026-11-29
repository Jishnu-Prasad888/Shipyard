/**
 * Ctrl+K: one place to find anything (workspaces, projects, boards, tasks)
 * and run any command. Type ">" first to list only commands.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Camera,
  CheckCircle2,
  Circle,
  Columns2,
  CornerDownLeft,
  Folder,
  FolderKanban,
  Home,
  Keyboard,
  KanbanSquare,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Settings as SettingsIcon,
  Zap
} from 'lucide-react'
import type { KeyboardShortcutAction } from '@shared/types'
import type { RootState } from '../../store'
import { ink } from '../../lib/ink'
import { isTaskDone, type DashboardData } from '../../lib/dashboard'
import { loadWorkspaceData } from '../../lib/workspaceData'
import { bestScore, highlightParts } from '../../lib/search'
import { navigate, runAppAction, type View } from '../../lib/navigation'
import { effectiveKeyboardShortcuts, strokesFor } from '../../lib/keyboardShortcuts'
import { readRecentViews } from '../../lib/recent'
import { Keys } from '../common/Keys'

type ItemKind = 'command' | 'workspace' | 'project' | 'board' | 'task' | 'recent'

interface PaletteItem {
  id: string
  kind: ItemKind
  title: string
  subtitle?: string
  icon: React.ReactNode
  /** Extra text that can match (descriptions, tags). */
  keywords?: string
  hint?: React.ReactNode
  done?: boolean
  run: () => void
}

const GROUP_LABELS: Record<ItemKind, string> = {
  recent: 'Recent',
  command: 'Commands',
  workspace: 'Workspaces',
  project: 'Projects',
  board: 'Boards',
  task: 'Tasks'
}

const GROUP_LIMITS: Record<ItemKind, number> = {
  recent: 6,
  command: 6,
  workspace: 4,
  project: 6,
  board: 6,
  task: 10
}

const COMMANDS: Array<{
  action: KeyboardShortcutAction
  title: string
  icon: React.ElementType
  keywords?: string
}> = [
  { action: 'createTask', title: 'Create task', icon: Plus, keywords: 'new add todo issue' },
  { action: 'createProject', title: 'Create project', icon: Plus, keywords: 'new add' },
  { action: 'createBoard', title: 'Create board', icon: Plus, keywords: 'new add kanban' },
  { action: 'createColumn', title: 'Create column', icon: Plus, keywords: 'new add stage list' },
  { action: 'createWorkspace', title: 'Create workspace', icon: Plus, keywords: 'new add group' },
  { action: 'quickCreate', title: 'Quick create…', icon: Zap, keywords: 'new add' },
  { action: 'goHome', title: 'Go to overview', icon: Home, keywords: 'home dashboard' },
  { action: 'openCalendar', title: 'Go to calendar', icon: CalendarDays, keywords: 'deadlines' },
  { action: 'goBack', title: 'Go back', icon: ArrowLeft, keywords: 'previous history' },
  { action: 'goForward', title: 'Go forward', icon: ArrowRight, keywords: 'next history' },
  { action: 'toggleTheme', title: 'Toggle light / dark theme', icon: Moon, keywords: 'dark mode' },
  { action: 'toggleSidebar', title: 'Show or hide sidebar', icon: PanelLeft, keywords: 'panel' },
  { action: 'toggleSplit', title: 'Toggle split view', icon: Columns2, keywords: 'side pane' },
  { action: 'openSettings', title: 'Open settings', icon: SettingsIcon, keywords: 'preferences' },
  {
    action: 'showShortcuts',
    title: 'Keyboard shortcuts',
    icon: Keyboard,
    keywords: 'keys hotkeys help'
  },
  { action: 'screenshotArea', title: 'Screenshot an area', icon: Camera, keywords: 'capture' }
]

const formatDue = (deadline: number, now: number): { label: string; overdue: boolean } => {
  const day = 24 * 60 * 60 * 1000
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  const diff = Math.floor((deadline - startOfToday) / day)
  const overdue = deadline < now
  if (diff === 0) return { label: 'Today', overdue }
  if (diff === 1) return { label: 'Tomorrow', overdue }
  if (diff === -1) return { label: 'Yesterday', overdue }
  const date = new Date(deadline)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return {
    label: date.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      ...(sameYear ? {} : { year: 'numeric' })
    }),
    overdue
  }
}

export const CommandPalette: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const settings = useSelector((state: RootState) => state.settings)
  const [query, setQuery] = useState('')
  const [data, setData] = useState<DashboardData | null>(null)
  const [active, setActive] = useState(0)
  // Fixed while the palette is open; deadlines are shown relative to it.
  const [now] = useState(() => Date.now())
  const commandsOnly = query.trimStart().startsWith('>')
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const shortcuts = useMemo(
    () => effectiveKeyboardShortcuts(settings.keyboardShortcuts),
    [settings.keyboardShortcuts]
  )

  useEffect(() => {
    let cancelled = false
    loadWorkspaceData()
      .then((loaded) => !cancelled && setData(loaded))
      .catch(() => !cancelled && setData(null))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const go = (view: View): void => {
    onClose()
    navigate(view)
  }

  const items = useMemo((): PaletteItem[] => {
    const all: PaletteItem[] = []

    for (const command of COMMANDS) {
      const strokes = strokesFor(shortcuts, command.action)
      const Icon = command.icon
      all.push({
        id: `command:${command.action}`,
        kind: 'command',
        title: command.title,
        keywords: command.keywords,
        icon: <Icon className="w-4 h-4" />,
        hint: strokes ? <Keys strokes={strokes} /> : undefined,
        run: () => {
          onClose()
          // Let the palette close first so a dialog it opens gets focus.
          window.setTimeout(() => runAppAction(command.action), 0)
        }
      })
    }
    if (commandsOnly || !data) return all

    const workspaces = new Map(data.workspaces.map((workspace) => [workspace.id, workspace]))
    const projects = new Map(data.projects.map((project) => [project.id, project]))
    const boards = new Map(data.boards.map((board) => [board.id, board]))
    const columns = new Map(data.columns.map((column) => [column.id, column]))
    const workspacePath = (id?: string | null): string => {
      const names: string[] = []
      const seen = new Set<string>()
      let current = id ? workspaces.get(id) : undefined
      while (current && !seen.has(current.id)) {
        seen.add(current.id)
        names.unshift(current.name)
        current = current.parentWorkspaceId ? workspaces.get(current.parentWorkspaceId) : undefined
      }
      return names.join(' › ')
    }

    for (const recent of readRecentViews()) {
      if (recent.kind === 'project') {
        const project = projects.get(recent.projectId)
        if (!project) continue
        all.push({
          id: `recent:project:${project.id}`,
          kind: 'recent',
          title: project.name,
          subtitle: workspacePath(project.workspaceId) || 'Project',
          icon: (
            <FolderKanban className="w-4 h-4" style={{ color: ink(project.color, '#4f46e5') }} />
          ),
          run: () => go({ kind: 'project', projectId: project.id })
        })
      } else if (recent.kind === 'board') {
        const board = boards.get(recent.boardId)
        if (!board) continue
        const project = projects.get(board.projectId)
        all.push({
          id: `recent:board:${board.id}`,
          kind: 'recent',
          title: board.name,
          subtitle: project?.name || 'Board',
          icon: (
            <KanbanSquare
              className="w-4 h-4"
              style={{ color: ink(board.color || project?.color, '#4f46e5') }}
            />
          ),
          run: () => go({ kind: 'board', boardId: board.id, projectId: board.projectId })
        })
      }
    }

    for (const workspace of data.workspaces) {
      all.push({
        id: `workspace:${workspace.id}`,
        kind: 'workspace',
        title: workspace.name,
        subtitle: workspacePath(workspace.parentWorkspaceId) || 'Workspace',
        icon: <Folder className="w-4 h-4" style={{ color: ink(workspace.color, '#4f46e5') }} />,
        run: () => go({ kind: 'home', workspace: workspace.id })
      })
    }

    for (const project of data.projects) {
      all.push({
        id: `project:${project.id}`,
        kind: 'project',
        title: project.name,
        subtitle: workspacePath(project.workspaceId) || 'No workspace',
        keywords: (project as { description?: string }).description,
        icon: <FolderKanban className="w-4 h-4" style={{ color: ink(project.color, '#4f46e5') }} />,
        run: () => go({ kind: 'project', projectId: project.id })
      })
    }

    for (const board of data.boards) {
      const project = projects.get(board.projectId)
      all.push({
        id: `board:${board.id}`,
        kind: 'board',
        title: board.name,
        subtitle: project ? project.name : 'Board',
        icon: (
          <KanbanSquare
            className="w-4 h-4"
            style={{ color: ink(board.color || project?.color, '#4f46e5') }}
          />
        ),
        run: () => go({ kind: 'board', boardId: board.id, projectId: board.projectId })
      })
    }

    for (const task of data.tasks) {
      const column = columns.get(task.columnId)
      const board = boards.get(column?.boardId || task.boardId || '')
      if (!board) continue
      const project = projects.get(board.projectId)
      const done = isTaskDone(task, column)
      const due = task.deadline && !done ? formatDue(task.deadline, now) : null
      all.push({
        id: `task:${task.id}`,
        kind: 'task',
        title: task.title,
        subtitle: [project?.name, board.name, column?.name].filter(Boolean).join(' › '),
        keywords: [task.status?.name, ...task.tags.map((tag) => tag.name)].join(' '),
        done,
        icon: done ? (
          <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--color-status-done)' }} />
        ) : (
          <Circle
            className="w-4 h-4"
            style={{ color: ink(task.status?.color, 'var(--color-muted)') }}
          />
        ),
        hint: due ? (
          <span
            className="text-xs"
            style={{ color: due.overdue ? 'var(--color-alert)' : 'var(--color-muted)' }}
          >
            {due.label}
          </span>
        ) : undefined,
        run: () =>
          go({ kind: 'board', boardId: board.id, projectId: board.projectId, taskId: task.id })
      })
    }
    return all
    // `go` and `onClose` only close the palette and navigate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, shortcuts, commandsOnly, now])

  const groups = useMemo(() => {
    const text = query.trim().replace(/^>\s*/, '')
    const order: ItemKind[] = text
      ? ['command', 'project', 'board', 'task', 'workspace']
      : ['recent', 'command']
    const result: Array<{ kind: ItemKind; items: PaletteItem[] }> = []
    for (const kind of order) {
      let matches = items.filter((item) => item.kind === kind)
      if (text) {
        matches = matches
          .map((item) => ({ item, score: bestScore(text, [item.title, item.keywords]) }))
          .filter((entry) => entry.score > 0)
          // Finished tasks sink below open ones with a similar match.
          .sort((a, b) => b.score - (b.item.done ? 8 : 0) - (a.score - (a.item.done ? 8 : 0)))
          .map((entry) => entry.item)
      } else if (kind === 'command') {
        matches = matches.filter((item) =>
          [
            'command:createTask',
            'command:createProject',
            'command:goHome',
            'command:openCalendar',
            'command:showShortcuts',
            'command:toggleTheme'
          ].includes(item.id)
        )
      }
      const limited = commandsOnly ? matches : matches.slice(0, GROUP_LIMITS[kind])
      if (limited.length) result.push({ kind, items: limited })
    }
    return result
  }, [items, query, commandsOnly])

  const flat = groups.flatMap((group) => group.items)

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const handleKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === 'ArrowDown' || (event.key === 'n' && event.ctrlKey)) {
      event.preventDefault()
      setActive((index) => (flat.length ? (index + 1) % flat.length : 0))
    } else if (event.key === 'ArrowUp' || (event.key === 'p' && event.ctrlKey)) {
      event.preventDefault()
      setActive((index) => (flat.length ? (index - 1 + flat.length) % flat.length : 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      flat[active]?.run()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
  }

  const text = query.trim().replace(/^>\s*/, '')
  let index = -1

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center px-4 animate-fade-in"
      data-overlay-top="true"
      style={{ background: 'rgb(0 0 0 / 0.32)', paddingTop: '12vh' }}
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search and commands"
        className="w-full max-w-[640px] flex flex-col overflow-hidden animate-brutal-in"
        style={{
          background: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-window)',
          maxHeight: '70vh'
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div
          className="flex items-center gap-3 px-4 border-b"
          style={{ borderColor: 'var(--color-border)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--color-muted)' }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
            }}
            placeholder="Search projects, boards and tasks, or type > for commands"
            className="flex-1 h-12 bg-transparent outline-none text-[15px]"
            style={{ color: 'var(--color-text)', boxShadow: 'none', outline: 'none' }}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={flat[active] ? `palette-${flat[active].id}` : undefined}
            spellCheck={false}
          />
          <span className="kbd">Esc</span>
        </div>

        <div
          ref={listRef}
          id="palette-results"
          role="listbox"
          className="flex-1 overflow-y-auto p-2"
        >
          {!data && !commandsOnly && (
            <p className="px-3 py-2 text-xs" style={{ color: 'var(--color-muted)' }}>
              Loading…
            </p>
          )}
          {groups.length === 0 && (
            <div className="px-3 py-10 text-center">
              <p className="text-sm font-medium">No results for “{text}”</p>
              <p className="text-xs mt-1" style={{ color: 'var(--color-muted)' }}>
                Try fewer words, or press Ctrl+N to create something new.
              </p>
            </div>
          )}
          {groups.map((group) => (
            <div
              key={group.kind}
              className="mb-1"
              role="group"
              aria-label={GROUP_LABELS[group.kind]}
            >
              <div className="section-label px-3 pt-2 pb-1">{GROUP_LABELS[group.kind]}</div>
              {group.items.map((item) => {
                index += 1
                const itemIndex = index
                const selected = itemIndex === active
                return (
                  <div
                    key={item.id}
                    id={`palette-${item.id}`}
                    role="option"
                    aria-selected={selected}
                    data-index={itemIndex}
                    onMouseMove={() => !selected && setActive(itemIndex)}
                    onClick={() => item.run()}
                    className="flex items-center gap-3 px-3 py-2 cursor-pointer"
                    style={{
                      borderRadius: 'var(--radius-sm)',
                      background: selected ? 'var(--color-surface-3)' : 'transparent'
                    }}
                  >
                    <span className="shrink-0 flex" style={{ color: 'var(--color-muted)' }}>
                      {item.icon}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span
                        className="block text-sm truncate"
                        style={{
                          color: item.done ? 'var(--color-muted)' : 'var(--color-text)',
                          textDecoration: item.done ? 'line-through' : undefined
                        }}
                      >
                        {highlightParts(item.title, text).map((part, partIndex) =>
                          part.match ? (
                            <mark
                              key={partIndex}
                              style={{
                                background: 'transparent',
                                color: 'var(--color-primary)',
                                fontWeight: 600
                              }}
                            >
                              {part.text}
                            </mark>
                          ) : (
                            <React.Fragment key={partIndex}>{part.text}</React.Fragment>
                          )
                        )}
                      </span>
                      {item.subtitle && (
                        <span
                          className="block text-xs truncate"
                          style={{ color: 'var(--color-muted)' }}
                        >
                          {item.subtitle}
                        </span>
                      )}
                    </span>
                    {item.hint && <span className="shrink-0">{item.hint}</span>}
                    {selected && (
                      <CornerDownLeft
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: 'var(--color-muted)' }}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>

        <div
          className="flex items-center gap-4 px-4 py-2 border-t text-xs"
          style={{
            borderColor: 'var(--color-border)',
            color: 'var(--color-muted)',
            background: 'var(--color-surface-2)'
          }}
        >
          <span className="flex items-center gap-1.5">
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> to move
          </span>
          <span className="flex items-center gap-1.5">
            <span className="kbd">↵</span> to open
          </span>
          <span className="flex items-center gap-1.5">
            <span className="kbd">&gt;</span> commands only
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            {strokesFor(shortcuts, 'showShortcuts') && (
              <>
                <Keys strokes={strokesFor(shortcuts, 'showShortcuts')!} /> all shortcuts
              </>
            )}
          </span>
        </div>
      </div>
    </div>
  )
}
