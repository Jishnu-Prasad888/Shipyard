import { create } from 'zustand'
import { backend } from '@/bridge'

export type ProjectSection = 'map' | 'board' | 'calendar' | 'notes' | 'code' | 'github'

export type View =
  | { kind: 'home' }
  | { kind: 'graph' }
  | { kind: 'calendar' }
  | { kind: 'settings' }
  | { kind: 'file'; path: string; focus?: string }
  | { kind: 'project'; path: string; section: ProjectSection }
  | { kind: 'code'; root: string; path?: string }
  | { kind: 'github'; repo: string; path?: string }
  | { kind: 'link'; url: string }

export interface Tab {
  id: string
  history: View[]
  at: number
}

/** Light/dark follow the system; the others are complete looks. */
export type Look = 'pebbles' | 'system' | 'light' | 'dark' | 'blueprint' | 'riso' | 'dusk'
export const LOOKS: Look[] = ['pebbles', 'system', 'light', 'dark', 'blueprint', 'riso', 'dusk']

export type SyncMode = 'off' | 'firebase' | 'server'

export interface Settings {
  theme: Look
  githubToken: string
  /** Vault-relative image shown behind the Pebbles look's frosted glass. */
  backgroundImage: string
  minimizeToTray: boolean
  sync: {
    mode: SyncMode
    firebase?: {
      apiKey: string
      authDomain: string
      projectId: string
      appId: string
    }
    serverUrl?: string
    serverToken?: string
    /** Minutes between automatic syncs; 0 means only when asked. */
    every?: number
  }
}

const defaults: Settings = {
  theme: 'pebbles',
  githubToken: '',
  backgroundImage: '',
  minimizeToTray: false,
  sync: { mode: 'off', every: 5 }
}

export interface Toast {
  id: number
  text: string
  tone: 'info' | 'error'
  action?: { label: string; run: () => void }
}

export interface TaskTarget {
  /** Board file, or note file for checklist lines. */
  path: string
  lane?: number
  card?: number
  line?: number
}

interface UiState {
  tabs: Tab[]
  active: string
  sidebar: boolean
  palette: null | 'all' | 'files' | 'commands'
  task: TaskTarget | null
  settings: Settings
  toasts: Toast[]

  current(): View
  open(view: View, opts?: { newTab?: boolean }): void
  back(): void
  forward(): void
  closeTab(id: string): void
  focusTab(id: string): void
  setSidebar(open: boolean): void
  setPalette(p: UiState['palette']): void
  openTask(t: TaskTarget | null): void
  loadSettings(): Promise<void>
  saveSettings(patch: Partial<Settings>): Promise<void>
  toast(text: string, tone?: Toast['tone'], action?: Toast['action']): void
  dismiss(id: number): void
}

let tabSeq = 1
let toastSeq = 1
const newTab = (view: View): Tab => ({ id: `t${tabSeq++}`, history: [view], at: 0 })

export const sameView = (a: View, b: View) => JSON.stringify(a) === JSON.stringify(b)

const first = newTab({ kind: 'home' })

export const useUi = create<UiState>((set, get) => ({
  tabs: [first],
  active: first.id,
  sidebar: true,
  palette: null,
  task: null,
  settings: defaults,
  toasts: [],

  current() {
    const tab = get().tabs.find((t) => t.id === get().active) ?? get().tabs[0]
    return tab.history[tab.at]
  },

  open(view, opts) {
    const { tabs, active } = get()
    if (opts?.newTab) {
      const existing = tabs.find((t) => sameView(t.history[t.at], view))
      if (existing) return set({ active: existing.id })
      const tab = newTab(view)
      return set({ tabs: [...tabs, tab], active: tab.id })
    }
    set({
      tabs: tabs.map((t) => {
        if (t.id !== active) return t
        if (sameView(t.history[t.at], view)) return t
        const history = [...t.history.slice(0, t.at + 1), view].slice(-50)
        return { ...t, history, at: history.length - 1 }
      })
    })
  },

  back() {
    set({
      tabs: get().tabs.map((t) => (t.id === get().active && t.at > 0 ? { ...t, at: t.at - 1 } : t))
    })
  },
  forward() {
    set({
      tabs: get().tabs.map((t) =>
        t.id === get().active && t.at < t.history.length - 1 ? { ...t, at: t.at + 1 } : t
      )
    })
  },

  closeTab(id) {
    const { tabs, active } = get()
    if (tabs.length === 1) {
      const tab = newTab({ kind: 'home' })
      return set({ tabs: [tab], active: tab.id })
    }
    const i = tabs.findIndex((t) => t.id === id)
    const next = tabs.filter((t) => t.id !== id)
    set({ tabs: next, active: active === id ? next[Math.max(0, i - 1)].id : active })
  },
  focusTab: (id) => set({ active: id }),
  setSidebar: (sidebar) => set({ sidebar }),
  setPalette: (palette) => set({ palette }),
  openTask: (task) => set({ task }),

  async loadSettings() {
    try {
      const raw = (await backend.settingsGet()) as Partial<Settings>
      const theme = LOOKS.includes(raw.theme as Look) ? (raw.theme as Settings['theme']) : 'pebbles'
      set({
        settings: {
          ...defaults,
          ...raw,
          theme,
          sync: { ...defaults.sync, ...(typeof raw.sync === 'object' ? raw.sync : {}) }
        }
      })
    } catch {
      /* keep defaults */
    }
  },
  async saveSettings(patch) {
    const settings = { ...get().settings, ...patch }
    set({ settings })
    await backend.settingsSave(settings as unknown as Record<string, unknown>)
  },

  toast(text, tone = 'info', action) {
    const id = toastSeq++
    set({ toasts: [...get().toasts, { id, text, tone, action }] })
    setTimeout(() => get().dismiss(id), tone === 'error' ? 8000 : 4000)
  },
  dismiss(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  }
}))

/** Shows an error from a failed action. */
export function reportError(e: unknown, what?: string) {
  const message = e instanceof Error ? e.message : String(e)
  useUi.getState().toast(what ? `${what}: ${message}` : message, 'error')
}
