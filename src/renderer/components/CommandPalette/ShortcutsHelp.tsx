/** "?" opens this: every keyboard shortcut, grouped, as currently bound. */
import React, { useEffect, useMemo } from 'react'
import { useSelector } from 'react-redux'
import { Keyboard, X } from 'lucide-react'
import type { RootState } from '../../store'
import {
  SHORTCUT_ACTIONS,
  effectiveKeyboardShortcuts,
  strokesFor
} from '../../lib/keyboardShortcuts'
import { openSettings } from '../../lib/overlays'
import { Keys } from '../common/Keys'

/** Keys that are fixed (not customisable) but worth knowing. */
const FIXED: Array<{ group: string; label: string; strokes: string[] }> = [
  { group: 'In lists and search', label: 'Move up / down', strokes: ['ArrowUp', 'ArrowDown'] },
  { group: 'In lists and search', label: 'Open the selected item', strokes: ['Enter'] },
  { group: 'In lists and search', label: 'Close a dialog or clear a filter', strokes: ['Escape'] },
  { group: 'In lists and search', label: 'Only show commands (in search)', strokes: ['>'] }
]

export const ShortcutsHelp: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const settings = useSelector((state: RootState) => state.settings)
  const shortcuts = useMemo(
    () => effectiveKeyboardShortcuts(settings.keyboardShortcuts),
    [settings.keyboardShortcuts]
  )

  useEffect(() => {
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [onClose])

  const groups = new Map<string, Array<{ label: string; strokes?: string[]; sequence: boolean }>>()
  for (const action of SHORTCUT_ACTIONS) {
    const list = groups.get(action.group) || []
    list.push({ label: action.label, strokes: strokesFor(shortcuts, action.id), sequence: true })
    groups.set(action.group, list)
  }
  for (const fixed of FIXED) {
    const list = groups.get(fixed.group) || []
    list.push({ label: fixed.label, strokes: fixed.strokes, sequence: false })
    groups.set(fixed.group, list)
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 animate-fade-in"
      data-overlay-top="true"
      style={{ background: 'rgb(0 0 0 / 0.32)' }}
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="w-full max-w-3xl flex flex-col overflow-hidden animate-brutal-in"
        style={{
          background: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-window)',
          maxHeight: '82vh'
        }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div
          className="flex items-center gap-3 px-5 py-3.5 border-b"
          style={{ borderColor: 'var(--color-border)' }}
        >
          <Keyboard className="w-4 h-4" style={{ color: 'var(--color-muted)' }} />
          <h2 className="text-[15px] font-semibold flex-1">Keyboard shortcuts</h2>
          <button
            onClick={() => {
              onClose()
              openSettings('general')
            }}
            className="btn-ghost text-xs"
            title="Change shortcuts in Settings › Shortcuts & window"
          >
            Customize…
          </button>
          <button onClick={onClose} className="aero-icon-button p-1.5" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-5 grid gap-x-10 gap-y-6 md:grid-cols-2">
          {[...groups.entries()].map(([group, rows]) => (
            <section key={group}>
              <h3 className="section-label mb-2">{group}</h3>
              <ul>
                {rows.map((row) => (
                  <li
                    key={row.label}
                    className="flex items-center justify-between gap-4 py-1.5 border-b text-[13px]"
                    style={{ borderColor: 'var(--color-border)' }}
                  >
                    <span>{row.label}</span>
                    {row.strokes ? (
                      row.sequence ? (
                        <Keys strokes={row.strokes} />
                      ) : (
                        <span className="inline-flex gap-1">
                          {row.strokes.map((key) => (
                            <Keys key={key} strokes={[key]} />
                          ))}
                        </span>
                      )
                    ) : (
                      <span className="text-xs" style={{ color: 'var(--color-muted)' }}>
                        Not set
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
