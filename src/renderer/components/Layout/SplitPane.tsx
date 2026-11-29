import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  Columns2,
  FolderKanban,
  KanbanSquare,
  Search,
  X
} from 'lucide-react'
import { KanbanBoard } from '../Board/KanbanBoard'
import { ProjectView } from '../Projects/ProjectView'
import { ink } from '../../lib/ink'
import { bestScore } from '../../lib/search'

/** What the second pane of the split view shows. */
export type PaneTarget =
  { kind: 'board'; boardId: string } | { kind: 'project'; projectId: string } | { kind: 'empty' }

interface Props {
  target: PaneTarget
  onChange: (target: PaneTarget) => void
  onClose: () => void
  /** Swap with the main pane; undefined when the main pane can't be swapped. */
  onSwap?: () => void
  dataVersion: number
  searchQuery: string
}

/** One choosable thing: a project overview or one of its boards. */
interface Item {
  key: string
  target: PaneTarget
  label: string
  projectName: string
  color: string
}

const keyOf = (target: PaneTarget): string =>
  target.kind === 'board'
    ? `board:${target.boardId}`
    : target.kind === 'project'
      ? `project:${target.projectId}`
      : ''

/** The right-hand pane of the split view. */
export const SplitPane: React.FC<Props> = ({
  target,
  onChange,
  onClose,
  onSwap,
  dataVersion,
  searchQuery
}) => {
  const [items, setItems] = useState<Item[]>([])
  const [boardProjects, setBoardProjects] = useState<Record<string, string>>({})
  const [projectIds, setProjectIds] = useState<Set<string> | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      const [projects, boards] = await Promise.all([
        window.electron.db.findAll('projects'),
        window.electron.db.findAll('boards')
      ])
      if (cancelled) return
      const byProject: Record<string, string> = {}
      for (const board of boards) byProject[board.id] = board.projectId
      setBoardProjects(byProject)
      setProjectIds(new Set(projects.map((project: any) => project.id)))
      const next: Item[] = []
      for (const project of [...projects].sort((a: any, b: any) =>
        String(a.name).localeCompare(String(b.name))
      )) {
        const projectName = project.name || 'Untitled project'
        next.push({
          key: `project:${project.id}`,
          target: { kind: 'project', projectId: project.id },
          label: projectName,
          projectName,
          color: ink(project.color, '#4f46e5')
        })
        for (const board of boards.filter((candidate: any) => candidate.projectId === project.id)) {
          next.push({
            key: `board:${board.id}`,
            target: { kind: 'board', boardId: board.id },
            label: board.name || 'Untitled board',
            projectName,
            color: ink(board.color || project.color, '#4f46e5')
          })
        }
      }
      setItems(next)
    }
    void load()
    window.addEventListener('reload-projects', load)
    return () => {
      cancelled = true
      window.removeEventListener('reload-projects', load)
    }
  }, [dataVersion])

  // Once loaded: has the board or project been deleted (here or on another device)?
  const missing =
    projectIds !== null &&
    ((target.kind === 'board' && !(target.boardId in boardProjects)) ||
      (target.kind === 'project' && !projectIds.has(target.projectId)))

  const current = missing ? undefined : items.find((item) => item.key === keyOf(target))

  const choose = (item: Item) => {
    setPickerOpen(false)
    onChange(item.target)
  }

  return (
    <div className="h-full flex flex-col min-w-0" style={{ background: 'var(--color-background)' }}>
      <div
        className="relative flex items-center gap-1.5 px-2.5 h-12 border-b shrink-0"
        style={{ borderColor: 'var(--color-border)', background: 'var(--color-header)' }}
      >
        <button
          type="button"
          onClick={() => setPickerOpen((open) => !open)}
          className="btn-ghost flex-1 min-w-0 justify-start gap-2 h-8 px-2"
          aria-haspopup="listbox"
          aria-expanded={pickerOpen}
          title="Choose what to show in this pane"
        >
          {current ? (
            <ItemLabel item={current} />
          ) : (
            <>
              <Columns2 className="w-4 h-4 shrink-0" style={{ color: 'var(--color-muted)' }} />
              <span className="truncate" style={{ color: 'var(--color-muted)' }}>
                Choose a board or project…
              </span>
            </>
          )}
          <ChevronDown
            className="w-3.5 h-3.5 shrink-0 ml-auto"
            style={{ color: 'var(--color-muted)' }}
          />
        </button>
        <button
          type="button"
          onClick={onSwap}
          disabled={!onSwap || missing || target.kind === 'empty'}
          className="aero-icon-button p-1.5 disabled:opacity-40"
          title="Swap with the main pane"
          aria-label="Swap panes"
        >
          <ArrowLeftRight className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="aero-icon-button p-1.5"
          title="Close split view"
          aria-label="Close split view"
        >
          <X className="w-4 h-4" />
        </button>

        {pickerOpen && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setPickerOpen(false)} />
            <div
              className="absolute left-2.5 right-2.5 top-full mt-1 z-40 border overflow-hidden animate-brutal-in"
              style={{
                background: 'var(--color-surface)',
                borderColor: 'var(--color-border)',
                borderRadius: 'var(--radius-md)',
                boxShadow: 'var(--shadow-window)'
              }}
            >
              <TargetPicker
                items={items}
                currentKey={current?.key}
                onChoose={choose}
                onCancel={() => setPickerOpen(false)}
                maxHeight={360}
              />
            </div>
          </>
        )}
      </div>

      <div className="@container flex-1 min-h-0 overflow-auto">
        {missing && (
          <EmptyPane
            title={`This ${target.kind} no longer exists`}
            hint="Pick something else to show here."
            items={items}
            onChoose={choose}
          />
        )}
        {!missing && target.kind === 'board' && (
          <div className="p-4 h-full">
            <KanbanBoard
              key={target.boardId}
              boardId={target.boardId}
              dataVersion={dataVersion}
              searchQuery={searchQuery}
              onGoBack={
                boardProjects[target.boardId]
                  ? () => onChange({ kind: 'project', projectId: boardProjects[target.boardId] })
                  : undefined
              }
            />
          </div>
        )}
        {!missing && target.kind === 'project' && (
          <ProjectView
            key={target.projectId}
            projectId={target.projectId}
            dataVersion={dataVersion}
            onSelectBoard={(boardId) => onChange({ kind: 'board', boardId })}
          />
        )}
        {target.kind === 'empty' && (
          <EmptyPane
            title="Open something side by side"
            hint="Pick a board or project to show next to the main view."
            items={items}
            onChoose={choose}
          />
        )}
      </div>
    </div>
  )
}

const ItemLabel: React.FC<{ item: Item }> = ({ item }) => {
  const Icon = item.target.kind === 'board' ? KanbanSquare : FolderKanban
  return (
    <span className="flex items-center gap-2 min-w-0 text-[13px]">
      <Icon className="w-4 h-4 shrink-0" style={{ color: item.color }} />
      {item.target.kind === 'board' && (
        <>
          <span className="truncate shrink-[2]" style={{ color: 'var(--color-muted)' }}>
            {item.projectName}
          </span>
          <span style={{ color: 'var(--color-border-strong)' }}>/</span>
        </>
      )}
      <span className="truncate font-medium" style={{ color: 'var(--color-text)' }}>
        {item.label}
      </span>
    </span>
  )
}

const EmptyPane: React.FC<{
  title: string
  hint: string
  items: Item[]
  onChoose: (item: Item) => void
}> = ({ title, hint, items, onChoose }) => (
  <div className="max-w-md mx-auto px-5 py-10">
    <div className="flex items-center gap-3 mb-5">
      <span
        className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
        style={{ background: 'var(--color-primary-soft)', color: 'var(--color-primary)' }}
      >
        <Columns2 className="w-4 h-4" />
      </span>
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <p className="text-[13px]" style={{ color: 'var(--color-muted)' }}>
          {hint}
        </p>
      </div>
    </div>
    <div
      className="border overflow-hidden"
      style={{
        background: 'var(--color-surface)',
        borderColor: 'var(--color-border)',
        borderRadius: 'var(--radius-lg)'
      }}
    >
      <TargetPicker items={items} onChoose={onChoose} autoFocus={false} maxHeight={420} />
    </div>
  </div>
)

/** Filterable list of projects and their boards; ↑↓ to move, Enter to open. */
const TargetPicker: React.FC<{
  items: Item[]
  currentKey?: string
  onChoose: (item: Item) => void
  onCancel?: () => void
  autoFocus?: boolean
  maxHeight: number
}> = ({ items, currentKey, onChoose, onCancel, autoFocus = true, maxHeight }) => {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const visible = useMemo(() => {
    if (!query.trim()) return items
    return items
      .map((item) => ({
        item,
        score: bestScore(query, [item.label, `${item.projectName} ${item.label}`])
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item)
  }, [items, query])

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(index + 1, visible.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const item = visible[active]
      if (item) onChoose(item)
    } else if (event.key === 'Escape' && onCancel) {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    }
  }

  return (
    <div onKeyDown={onKeyDown}>
      <div
        className="flex items-center gap-2 px-3 h-10 border-b"
        style={{ borderColor: 'var(--color-border)' }}
      >
        <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--color-muted)' }} />
        <input
          autoFocus={autoFocus}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(0)
          }}
          placeholder="Find a board or project…"
          className="flex-1 min-w-0 bg-transparent outline-none text-[13px]"
          style={{ color: 'var(--color-text)', border: 0, boxShadow: 'none', outline: 'none' }}
          aria-label="Find a board or project"
        />
      </div>
      <div ref={listRef} role="listbox" className="overflow-y-auto p-1" style={{ maxHeight }}>
        {visible.length === 0 && (
          <p className="px-3 py-6 text-center text-[13px]" style={{ color: 'var(--color-muted)' }}>
            {items.length ? 'Nothing matches.' : 'No projects yet.'}
          </p>
        )}
        {visible.map((item, index) => {
          const isProject = item.target.kind === 'project'
          const Icon = isProject ? FolderKanban : KanbanSquare
          const highlighted = index === active
          return (
            <button
              key={item.key}
              type="button"
              role="option"
              aria-selected={item.key === currentKey}
              data-index={index}
              onMouseMove={() => setActive(index)}
              onClick={() => onChoose(item)}
              className={`w-full flex items-center gap-2.5 h-8 text-left text-[13px] ${
                isProject && !query ? 'px-2 mt-1 first:mt-0' : query ? 'px-2' : 'pl-7 pr-2'
              }`}
              style={{
                borderRadius: 'var(--radius-sm)',
                background: highlighted ? 'var(--color-surface-3)' : 'transparent',
                color: 'var(--color-text)'
              }}
            >
              <Icon className="w-4 h-4 shrink-0" style={{ color: item.color }} />
              <span className={`truncate ${isProject ? 'font-semibold' : ''}`}>{item.label}</span>
              {query && !isProject && (
                <span className="truncate text-xs" style={{ color: 'var(--color-muted)' }}>
                  {item.projectName}
                </span>
              )}
              {isProject && (
                <span className="text-xs shrink-0" style={{ color: 'var(--color-muted)' }}>
                  overview
                </span>
              )}
              {item.key === currentKey && (
                <span
                  className="ml-auto w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ background: 'var(--color-primary)' }}
                  aria-hidden
                />
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
