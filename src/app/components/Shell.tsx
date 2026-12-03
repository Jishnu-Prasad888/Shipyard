import { useEffect, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Home,
  Network,
  PanelLeft,
  Plus,
  Search,
  Settings as SettingsIcon,
  X
} from 'lucide-react'
import { basename, extname, stem } from '@/lib/links'
import { newNote } from '@/lib/actions'
import { useUi, type View } from '@/store/ui'
import { useVault } from '@/store/vault'
import { Palette } from './Palette'
import { Sidebar } from './Sidebar'
import { SyncBadge } from './SyncBadge'
import { TaskDrawer } from '@/views/TaskDrawer'
import { ViewHost } from '@/views/ViewHost'

export function viewTitle(view: View): string {
  switch (view.kind) {
    case 'home':
      return 'Home'
    case 'graph':
      return 'Graph'
    case 'calendar':
      return 'Calendar'
    case 'settings':
      return 'Settings'
    case 'project':
      return basename(view.path.slice(0, view.path.lastIndexOf('/')))
    case 'file':
      return ['md', 'canvas'].includes(extname(view.path)) ? stem(view.path) : basename(view.path)
    case 'code':
      return view.path ? basename(view.path) : basename(view.root)
    case 'github':
      return view.path ? basename(view.path) : view.repo
    case 'link':
      return view.url.replace(/^https?:\/\//, '').slice(0, 40)
  }
}

function RailButton({
  label,
  hint,
  on,
  onClick,
  children
}: {
  label: string
  hint?: string
  on?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      className={`rail-btn${on ? ' on' : ''}`}
      onClick={onClick}
      title={hint ? `${label} (${hint})` : label}
      aria-label={label}
    >
      {children}
    </button>
  )
}

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState()
      const cmd = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      if (cmd && key === 'k') {
        e.preventDefault()
        ui.setPalette(ui.palette ? null : 'all')
      } else if (cmd && key === 'p') {
        e.preventDefault()
        ui.setPalette('files')
      } else if (cmd && key === 'n' && !e.shiftKey) {
        e.preventDefault()
        newNote('')
      } else if (cmd && key === 'w') {
        e.preventDefault()
        ui.closeTab(ui.active)
      } else if (cmd && key === '\\') {
        e.preventDefault()
        ui.setSidebar(!ui.sidebar)
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault()
        ui.back()
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault()
        ui.forward()
      } else if (cmd && key === 'g' && e.shiftKey) {
        e.preventDefault()
        ui.open({ kind: 'graph' })
      }
    }
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) useUi.getState().back()
      if (e.button === 4) useUi.getState().forward()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mouseup', onMouse)
    }
  }, [])
}

export function Shell() {
  useShortcuts()
  const { tabs, active, sidebar, open, focusTab, closeTab, setSidebar, setPalette, back, forward } =
    useUi()
  const view = useUi((s) => s.current())
  const tab = tabs.find((t) => t.id === active) ?? tabs[0]
  const remote = useVault((s) => s.source?.active?.kind === 'remote')

  return (
    <div className={`shell${sidebar ? '' : ' no-sidebar'}`}>
      <nav className="rail" aria-label="Main">
        <div className="rail-logo" aria-hidden>
          <svg viewBox="0 0 24 24" width="22" height="22">
            <path d="M3 15h18l-3 5H6z" fill="currentColor" />
            <path d="M11 3v10H5z" fill="var(--buoy)" />
            <path d="M12.5 6v7h5z" fill="currentColor" opacity=".55" />
          </svg>
        </div>
        <RailButton
          label="Toggle sidebar"
          hint={`${mod}\\`}
          on={sidebar}
          onClick={() => setSidebar(!sidebar)}
        >
          <PanelLeft size={18} />
        </RailButton>
        <RailButton label="Search" hint={`${mod}K`} onClick={() => setPalette('all')}>
          <Search size={18} />
        </RailButton>
        <RailButton label="Home" on={view.kind === 'home'} onClick={() => open({ kind: 'home' })}>
          <Home size={18} />
        </RailButton>
        <RailButton
          label="Graph"
          hint={`${mod}Shift+G`}
          on={view.kind === 'graph'}
          onClick={() => open({ kind: 'graph' })}
        >
          <Network size={18} />
        </RailButton>
        <RailButton
          label="Calendar"
          on={view.kind === 'calendar'}
          onClick={() => open({ kind: 'calendar' })}
        >
          <CalendarDays size={18} />
        </RailButton>
        <div className="rail-fill" />
        <SyncBadge />
        <RailButton
          label="Settings"
          on={view.kind === 'settings'}
          onClick={() => open({ kind: 'settings' })}
        >
          <SettingsIcon size={18} />
        </RailButton>
      </nav>

      {sidebar && <Sidebar />}

      <main className="main">
        <div className="tabbar" role="tablist">
          <div className="tab-nav">
            <button className="icon-btn" onClick={back} disabled={tab.at === 0} aria-label="Back">
              <ArrowLeft size={15} />
            </button>
            <button
              className="icon-btn"
              onClick={forward}
              disabled={tab.at >= tab.history.length - 1}
              aria-label="Forward"
            >
              <ArrowRight size={15} />
            </button>
          </div>
          <div className="tabs">
            {tabs.map((t) => {
              const v = t.history[t.at]
              return (
                <div
                  key={t.id}
                  role="tab"
                  aria-selected={t.id === active}
                  className={`tab${t.id === active ? ' active' : ''}`}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      e.preventDefault()
                      closeTab(t.id)
                    } else focusTab(t.id)
                  }}
                >
                  <span className="tab-title">{viewTitle(v)}</span>
                  <button
                    className="tab-close"
                    aria-label="Close tab"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => closeTab(t.id)}
                  >
                    <X size={12} />
                  </button>
                </div>
              )
            })}
            <button
              className="icon-btn tab-new"
              aria-label="New tab"
              onClick={() => open({ kind: 'home' }, { newTab: true })}
            >
              <Plus size={15} />
            </button>
          </div>
          {remote && <span className="chip">Shared vault</span>}
        </div>
        <div className="view">
          <ViewHost key={tab.id + ':' + tab.at} view={view} />
        </div>
      </main>

      <TaskDrawer />
      <Palette />
    </div>
  )
}
