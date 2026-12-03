import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  CalendarDays,
  CheckSquare,
  Columns3,
  FilePlus2,
  FolderPlus,
  Home,
  Network,
  Plus,
  Settings,
  Shapes,
  Sparkles
} from 'lucide-react'
import {
  addExampleProject,
  createProject,
  newBoardFile,
  newCanvasFile,
  newFolder,
  newNote,
  openPath,
  openProject
} from '@/lib/actions'
import { extname, stem } from '@/lib/links'
import { useUi } from '@/store/ui'
import { useVault } from '@/store/vault'
import { FileIcon, fileKind } from './FileIcon'

interface Item {
  id: string
  title: string
  detail?: string
  icon: ReactNode
  group: string
  run: (newTab: boolean) => void
}

/** Subsequence match, scored so word starts and runs rank higher. */
export function fuzzyScore(query: string, text: string): number {
  if (!query) return 1
  const q = query.toLowerCase()
  const t = text.toLowerCase()
  const direct = t.indexOf(q)
  if (direct >= 0) return 1000 - direct - (t.length - q.length) * 0.1 + (direct === 0 ? 200 : 0)
  let score = 0
  let ti = 0
  let run = 0
  for (const ch of q) {
    const found = t.indexOf(ch, ti)
    if (found < 0) return -1
    run = found === ti ? run + 1 : 0
    const wordStart = found === 0 || /[\s/_\-.]/.test(t[found - 1])
    score += 10 + run * 5 + (wordStart ? 15 : 0) - (found - ti)
    ti = found + 1
  }
  return score
}

export function Palette() {
  const mode = useUi((s) => s.palette)
  const setPalette = useUi((s) => s.setPalette)
  const index = useVault((s) => s.index)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (mode) {
      setQuery('')
      setSelected(0)
      setTimeout(() => input.current?.focus(), 0)
    }
  }, [mode])

  const items = useMemo<Item[]>(() => {
    if (!mode) return []
    const ui = useUi.getState()
    const out: Item[] = []
    if (mode !== 'files') {
      const cmd = (id: string, title: string, icon: ReactNode, run: () => void) =>
        out.push({ id: 'cmd:' + id, title, icon, group: 'Commands', run })
      cmd('project', 'New project', <Plus size={15} />, () => createProject())
      cmd('note', 'New note', <FilePlus2 size={15} />, () => newNote(''))
      cmd('board', 'New board', <Columns3 size={15} />, () => newBoardFile(''))
      cmd('canvas', 'New canvas', <Shapes size={15} />, () => newCanvasFile(''))
      cmd('folder', 'New folder', <FolderPlus size={15} />, () => newFolder(''))
      cmd('home', 'Go to home', <Home size={15} />, () => ui.open({ kind: 'home' }))
      cmd('graph', 'Open graph', <Network size={15} />, () => ui.open({ kind: 'graph' }))
      cmd('calendar', 'Open calendar', <CalendarDays size={15} />, () =>
        ui.open({ kind: 'calendar' })
      )
      cmd('settings', 'Open settings', <Settings size={15} />, () => ui.open({ kind: 'settings' }))
      cmd('example', 'Add example project', <Sparkles size={15} />, () => addExampleProject())
    }
    if (mode !== 'commands') {
      for (const p of index.projects)
        out.push({
          id: 'project:' + p.path,
          title: p.name,
          detail: 'Project',
          icon: <span className="dot" style={{ background: 'var(--hull)' }} />,
          group: 'Projects',
          run: (nt) => openProject(p.path, 'map', nt)
        })
      for (const e of index.entries) {
        if (e.kind !== 'file') continue
        const ext = extname(e.path)
        out.push({
          id: 'file:' + e.path,
          title: ext === 'md' || ext === 'canvas' ? stem(e.path) : e.path.split('/').pop()!,
          detail: e.path,
          icon: <FileIcon kind={fileKind(e.path, index.boards.has(e.path))} />,
          group: 'Files',
          run: (nt) => openPath(e.path, { newTab: nt })
        })
      }
      if (mode === 'all')
        for (const t of index.tasks)
          out.push({
            id: 'task:' + t.key,
            title: t.meta.title || t.text,
            detail: `${t.laneTitle ?? stem(t.path)} · ${stem(t.path)}`,
            icon: <CheckSquare size={15} />,
            group: 'Tasks',
            run: () => {
              if (t.source === 'board') {
                useUi.getState().openTask({ path: t.path, lane: t.lane, card: t.card })
              } else openPath(t.path)
            }
          })
    }
    return out
  }, [mode, index])

  const results = useMemo(() => {
    const q = query.trim()
    if (!q) {
      // Without a query: commands and projects first, then recent files.
      const recent = [...index.entries]
        .filter((e) => e.kind === 'file' && ['md', 'canvas'].includes(extname(e.path)))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 8)
        .map((e) => 'file:' + e.path)
      const pick = items.filter(
        (i) => i.group === 'Commands' || i.group === 'Projects' || recent.includes(i.id)
      )
      return mode === 'files' ? pick.filter((i) => i.group !== 'Commands') : pick.slice(0, 30)
    }
    return items
      .map((i) => ({ i, s: Math.max(fuzzyScore(q, i.title), fuzzyScore(q, i.detail ?? '') - 50) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 60)
      .map((x) => x.i)
  }, [items, query, index.entries, mode])

  useEffect(() => setSelected(0), [query])
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  if (!mode) return null
  const run = (item: Item | undefined, newTab: boolean) => {
    if (!item) return
    setPalette(null)
    item.run(newTab)
  }

  const groupStarts = new Set(
    results
      .map((r, i) => (i === 0 || results[i - 1].group !== r.group ? i : -1))
      .filter((i) => i >= 0)
  )
  return (
    <div
      className="scrim palette-scrim"
      onMouseDown={(e) => e.target === e.currentTarget && setPalette(null)}
    >
      <div className="palette" role="dialog" aria-label="Search">
        <input
          ref={input}
          className="palette-input"
          placeholder={mode === 'files' ? 'Open a file…' : 'Search files, tasks and commands…'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setPalette(null)
            else if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSelected((s) => Math.min(s + 1, results.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSelected((s) => Math.max(s - 1, 0))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              run(results[selected], e.ctrlKey || e.metaKey)
            }
          }}
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
        />
        <div className="palette-list" id="palette-list" role="listbox" ref={list}>
          {results.length === 0 && <p className="palette-empty">Nothing matches “{query}”.</p>}
          {results.map((item, i) => {
            const header = groupStarts.has(i) ? item.group : null
            return (
              <div key={item.id}>
                {header && <div className="palette-group">{header}</div>}
                <button
                  role="option"
                  aria-selected={i === selected}
                  className="palette-item"
                  onMouseMove={() => setSelected(i)}
                  onClick={(e) => run(item, e.ctrlKey || e.metaKey)}
                >
                  <span className="palette-icon">{item.icon}</span>
                  <span className="palette-title">{item.title}</span>
                  {item.detail && <span className="palette-detail">{item.detail}</span>}
                </button>
              </div>
            )
          })}
        </div>
        <footer className="palette-foot">
          <span>
            <span className="kbd">↵</span> open
          </span>
          <span>
            <span className="kbd">Ctrl</span>+<span className="kbd">↵</span> new tab
          </span>
          <span>
            <span className="kbd">Esc</span> close
          </span>
        </footer>
      </div>
    </div>
  )
}
