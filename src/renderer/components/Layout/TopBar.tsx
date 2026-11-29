/**
 * The bar above the main pane: back/forward, where you are (breadcrumbs),
 * and a few global actions. Replaces the old full-width header.
 */
import React, { useMemo } from 'react'
import { useSelector } from 'react-redux'
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Columns2,
  Keyboard,
  PanelLeftOpen,
  Plus,
  Search
} from 'lucide-react'
import type { RootState } from '../../store'
import { effectiveKeyboardShortcuts, shortcutTitle, strokesFor } from '../../lib/keyboardShortcuts'
import { openCommandPalette, openQuickCreate, openShortcutsHelp } from '../../lib/overlays'
import { Keys } from '../common/Keys'

export interface Crumb {
  key: string
  label: string
  icon?: React.ReactNode
  onClick?: () => void
}

interface TopBarProps {
  crumbs: Crumb[]
  canGoBack: boolean
  canGoForward: boolean
  onBack: () => void
  onForward: () => void
  sidebarHidden: boolean
  onShowSidebar: () => void
  isSplit: boolean
  onToggleSplit: () => void
}

export const TopBar: React.FC<TopBarProps> = ({
  crumbs,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  sidebarHidden,
  onShowSidebar,
  isSplit,
  onToggleSplit
}) => {
  const settings = useSelector((state: RootState) => state.settings)
  const shortcuts = useMemo(
    () => effectiveKeyboardShortcuts(settings.keyboardShortcuts),
    [settings.keyboardShortcuts]
  )
  const tip = (label: string, action: Parameters<typeof strokesFor>[1]): string => {
    const keys = shortcutTitle(strokesFor(shortcuts, action))
    return keys ? `${label} (${keys})` : label
  }
  const paletteKeys = strokesFor(shortcuts, 'commandPalette')

  return (
    <div
      className="h-12 shrink-0 flex items-center gap-1 px-3 border-b"
      style={{ background: 'var(--color-header)', borderColor: 'var(--color-border)' }}
    >
      {sidebarHidden && (
        <button
          onClick={onShowSidebar}
          className="aero-icon-button p-1.5 mr-1"
          title={tip('Show sidebar', 'toggleSidebar')}
          aria-label="Show sidebar"
        >
          <PanelLeftOpen className="w-4 h-4" />
        </button>
      )}
      <button
        onClick={onBack}
        disabled={!canGoBack}
        className="aero-icon-button p-1.5"
        title={tip('Back', 'goBack')}
        aria-label="Back"
      >
        <ArrowLeft className="w-4 h-4" />
      </button>
      <button
        onClick={onForward}
        disabled={!canGoForward}
        className="aero-icon-button p-1.5"
        title={tip('Forward', 'goForward')}
        aria-label="Forward"
      >
        <ArrowRight className="w-4 h-4" />
      </button>

      <nav aria-label="Breadcrumb" className="flex items-center min-w-0 flex-1 ml-2">
        <ol className="flex items-center min-w-0 w-full gap-0.5">
          {crumbs.map((crumb, index) => {
            const last = index === crumbs.length - 1
            return (
              <li
                key={crumb.key}
                className={`flex items-center min-w-0 ${last ? 'shrink-0 max-w-[60%]' : 'shrink'}`}
              >
                {index > 0 && (
                  <ChevronRight
                    className="w-3.5 h-3.5 shrink-0 mx-0.5"
                    style={{ color: 'var(--color-border-strong)' }}
                  />
                )}
                {crumb.onClick && !last ? (
                  <button
                    onClick={crumb.onClick}
                    className="btn-ghost min-w-0 gap-1.5 px-1.5"
                    title={crumb.label}
                  >
                    {crumb.icon}
                    <span className="truncate">{crumb.label}</span>
                  </button>
                ) : (
                  <span
                    className="flex items-center gap-1.5 min-w-0 px-1.5 text-[13px] font-semibold"
                    aria-current={last ? 'page' : undefined}
                    title={crumb.label}
                  >
                    {crumb.icon}
                    <span className="truncate">{crumb.label}</span>
                  </span>
                )}
              </li>
            )
          })}
        </ol>
      </nav>

      <div className="flex items-center gap-1 shrink-0">
        {sidebarHidden && (
          <button
            onClick={openCommandPalette}
            className="hidden md:flex items-center gap-2 h-8 pl-2.5 pr-1.5 mr-1 text-[13px] border"
            style={{
              minWidth: 220,
              background: 'var(--color-surface-2)',
              borderColor: 'var(--color-border)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--color-muted)'
            }}
            title="Search everything and run commands"
          >
            <Search className="w-4 h-4" />
            <span className="flex-1 text-left">Search or jump to…</span>
            {paletteKeys && <Keys strokes={paletteKeys} />}
          </button>
        )}
        <button
          onClick={openCommandPalette}
          className={`${sidebarHidden ? 'md:hidden' : ''} aero-icon-button p-1.5`}
          title={tip('Search', 'commandPalette')}
          aria-label="Search"
        >
          <Search className="w-4 h-4" />
        </button>
        <button
          onClick={() => openQuickCreate('task')}
          className="btn-primary px-2.5"
          title={tip('New task', 'createTask')}
        >
          <Plus className="w-4 h-4" />
          <span className="hidden lg:inline">New task</span>
        </button>
        <button
          onClick={onToggleSplit}
          className="aero-icon-button p-1.5 ml-1"
          title={tip(isSplit ? 'Close split view' : 'Split view', 'toggleSplit')}
          aria-pressed={isSplit}
          style={
            isSplit
              ? { background: 'var(--color-primary-soft)', color: 'var(--color-primary)' }
              : undefined
          }
        >
          <Columns2 className="w-4 h-4" />
        </button>
        <button
          onClick={openShortcutsHelp}
          className="aero-icon-button p-1.5"
          title={tip('Keyboard shortcuts', 'showShortcuts')}
          aria-label="Keyboard shortcuts"
        >
          <Keyboard className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
