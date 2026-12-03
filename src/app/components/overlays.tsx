/**
 * Prompts, confirmations, context menus and toasts. Call `ask`, `confirm`
 * or `showMenu` from anywhere; <Overlays/> renders them.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { X } from 'lucide-react'
import { useUi } from '@/store/ui'

// ── Dialogs ──

interface AskOptions {
  title: string
  label?: string
  value?: string
  placeholder?: string
  confirmLabel?: string
  /** Return an error message to keep the dialog open. */
  validate?: (value: string) => string | null
}

interface ConfirmOptions {
  title: string
  body?: ReactNode
  confirmLabel: string
  danger?: boolean
}

type Dialog =
  | { kind: 'ask'; opts: AskOptions; resolve: (v: string | null) => void }
  | { kind: 'confirm'; opts: ConfirmOptions; resolve: (v: boolean) => void }
  | { kind: 'custom'; render: (close: () => void) => ReactNode; resolve: () => void }

const useDialogs = create<{ stack: Dialog[] }>(() => ({ stack: [] }))
const push = (d: Dialog) => useDialogs.setState((s) => ({ stack: [...s.stack, d] }))
const pop = (d: Dialog) => useDialogs.setState((s) => ({ stack: s.stack.filter((x) => x !== d) }))

export const ask = (opts: AskOptions) =>
  new Promise<string | null>((resolve) => push({ kind: 'ask', opts, resolve }))

export const confirm = (opts: ConfirmOptions) =>
  new Promise<boolean>((resolve) => push({ kind: 'confirm', opts, resolve }))

export const showDialog = (render: (close: () => void) => ReactNode) =>
  new Promise<void>((resolve) => push({ kind: 'custom', render, resolve }))

function AskDialog({ d }: { d: Extract<Dialog, { kind: 'ask' }> }) {
  const [value, setValue] = useState(d.opts.value ?? '')
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    const v = d.opts.value ?? ''
    const dot = v.lastIndexOf('.')
    input.current?.setSelectionRange(0, dot > 0 ? dot : v.length)
  }, [d.opts.value])
  const done = (v: string | null) => {
    pop(d)
    d.resolve(v)
  }
  const submit = () => {
    const v = value.trim()
    if (!v) return setError('Enter a name.')
    const problem = d.opts.validate?.(v)
    if (problem) return setError(problem)
    done(v)
  }
  return (
    <Modal title={d.opts.title} onClose={() => done(null)} width={420}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <label className="field">
          {d.opts.label && <span>{d.opts.label}</span>}
          <input
            ref={input}
            className="input"
            value={value}
            placeholder={d.opts.placeholder}
            onChange={(e) => {
              setValue(e.target.value)
              setError(null)
            }}
          />
          {error && <small style={{ color: 'var(--danger)' }}>{error}</small>}
        </label>
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={() => done(null)}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            {d.opts.confirmLabel ?? 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function ConfirmDialog({ d }: { d: Extract<Dialog, { kind: 'confirm' }> }) {
  const done = (v: boolean) => {
    pop(d)
    d.resolve(v)
  }
  return (
    <Modal title={d.opts.title} onClose={() => done(false)} width={420}>
      {d.opts.body && <div className="modal-body-text">{d.opts.body}</div>}
      <div className="modal-actions">
        <button className="btn ghost" onClick={() => done(false)}>
          Cancel
        </button>
        <button
          autoFocus
          className={d.opts.danger ? 'btn primary danger-fill' : 'btn primary'}
          onClick={() => done(true)}
        >
          {d.opts.confirmLabel}
        </button>
      </div>
    </Modal>
  )
}

export function Modal({
  title,
  onClose,
  children,
  width = 520
}: {
  title: string
  onClose: () => void
  children: ReactNode
  width?: number
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title} style={{ width }}>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <div className="modal-content">{children}</div>
      </div>
    </div>
  )
}

// ── Context menus ──

export interface MenuItem {
  label: string
  icon?: ReactNode
  hint?: string
  danger?: boolean
  disabled?: boolean
  run?: () => void
  /** Draws a divider above this item. */
  divider?: boolean
}

const useMenu = create<{ menu: { x: number; y: number; items: MenuItem[] } | null }>(() => ({
  menu: null
}))

export function showMenu(
  e: { clientX: number; clientY: number; preventDefault?: () => void },
  items: MenuItem[]
) {
  e.preventDefault?.()
  useMenu.setState({ menu: { x: e.clientX, y: e.clientY, items } })
}

function MenuHost() {
  const menu = useMenu((s) => s.menu)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  useEffect(() => {
    if (!menu) return
    const el = ref.current
    const w = el?.offsetWidth ?? 200
    const h = el?.offsetHeight ?? 200
    setPos({
      x: Math.min(menu.x, window.innerWidth - w - 8),
      y: Math.min(menu.y, window.innerHeight - h - 8)
    })
    const close = () => useMenu.setState({ menu: null })
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])
  if (!menu) return null
  return (
    <div
      ref={ref}
      className="menu"
      role="menu"
      style={{ left: pos.x, top: pos.y }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {menu.items.map((item, i) => (
        <div key={i}>
          {item.divider && <hr />}
          <button
            role="menuitem"
            disabled={item.disabled}
            className={item.danger ? 'danger' : ''}
            onClick={() => {
              useMenu.setState({ menu: null })
              item.run?.()
            }}
          >
            <span className="menu-icon">{item.icon}</span>
            <span>{item.label}</span>
            {item.hint && <span className="menu-hint">{item.hint}</span>}
          </button>
        </div>
      ))}
    </div>
  )
}

// ── Toasts ──

function Toasts() {
  const toasts = useUi((s) => s.toasts)
  const dismiss = useUi((s) => s.dismiss)
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          <span>{t.text}</span>
          {t.action && (
            <button
              className="btn small ghost"
              onClick={() => {
                t.action!.run()
                dismiss(t.id)
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="icon-btn" onClick={() => dismiss(t.id)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

export function Overlays() {
  const stack = useDialogs((s) => s.stack)
  return (
    <>
      {stack.map((d, i) =>
        d.kind === 'ask' ? (
          <AskDialog key={i} d={d} />
        ) : d.kind === 'confirm' ? (
          <ConfirmDialog key={i} d={d} />
        ) : (
          <div key={i}>
            {d.render(() => {
              pop(d)
              d.resolve()
            })}
          </div>
        )
      )}
      <MenuHost />
      <Toasts />
    </>
  )
}
