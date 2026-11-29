import React, { useState, useEffect, useRef, useMemo } from 'react'
import { useEscapeToClose } from '../../hooks/useEscapeToClose'
import {
  X,
  Moon,
  Sun,
  Key,
  RefreshCw,
  Upload,
  Download,
  CheckCircle,
  XCircle,
  Loader,
  Wifi,
  WifiOff,
  Type,
  Server,
  Activity,
  Keyboard,
  FolderOpen,
  Palette,
  Github
} from 'lucide-react'
import { GitHubSettingsPanel } from '../GitHub/GitHubSettingsPanel'
import { FirebaseConfig } from './FirebaseConfig'
import { ExportModal } from './ExportModal'
import { DataFolderPanel } from './DataFolderPanel'
import { useDispatch, useSelector } from 'react-redux'
import { RootState } from '../../store'
import { setSettings } from '../../store/settingsSlice'
import { KeyboardShortcutsModal } from './KeyboardShortcutsModal'
import { effectiveKeyboardShortcuts } from '../../lib/keyboardShortcuts'
import { useResizableDialog } from '../../hooks/useResizableDialog'
import { ResizeHandle } from '../common/ResizeHandle'
import {
  getServerHealth,
  getServerSyncStatus,
  pushSyncOperations,
  SyncTable,
  ServerHealth,
  ServerSyncStatus
} from '../../services/api.service'

interface SettingsModalProps {
  onClose: () => void
  initialTab?: SettingsTab
}

type SyncOp = 'idle' | 'saving' | 'testing' | 'pushing' | 'pulling'

export type SettingsTab = 'folder' | 'appearance' | 'general' | 'sync' | 'github'

const SETTINGS_TABS: Array<{
  id: SettingsTab
  label: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: 'folder', label: 'Data folder', icon: FolderOpen },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'general', label: 'Shortcuts & window', icon: Keyboard },
  { id: 'sync', label: 'Sync', icon: RefreshCw },
  { id: 'github', label: 'GitHub', icon: Github }
]

// ── System font detection via canvas ──
// Measuring ~150 fonts makes the web view resolve each one, which can take a
// noticeable moment. It runs only when the Appearance tab is opened (once per
// Settings visit), in small batches between frames so the dialog stays
// responsive.
const CANDIDATE_FONTS = [
  // Windows
  'Arial',
  'Arial Black',
  'Bahnschrift',
  'Calibri',
  'Cambria',
  'Cambria Math',
  'Candara',
  'Comic Sans MS',
  'Consolas',
  'Constantia',
  'Corbel',
  'Courier New',
  'Ebrima',
  'Franklin Gothic Medium',
  'Gabriola',
  'Gadugi',
  'Georgia',
  'Impact',
  'Ink Free',
  'Lucida Console',
  'Lucida Sans Unicode',
  'Malgun Gothic',
  'Microsoft Sans Serif',
  'Palatino Linotype',
  'Segoe Print',
  'Segoe Script',
  'Segoe UI',
  'Segoe UI Historic',
  'Sitka',
  'Sylfaen',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
  'Yu Gothic',
  'Cascadia Code',
  'Cascadia Mono',
  // macOS
  'American Typewriter',
  'Andale Mono',
  'Arial Narrow',
  'Avenir',
  'Avenir Next',
  'Baskerville',
  'Big Caslon',
  'Bradley Hand',
  'Brush Script MT',
  'Chalkboard SE',
  'Chalkduster',
  'Charter',
  'Cochin',
  'Copperplate',
  'Courier',
  'Didot',
  'Futura',
  'Geneva',
  'Gill Sans',
  'Helvetica',
  'Helvetica Neue',
  'Herculanum',
  'Hoefler Text',
  'Impact',
  'Iowan Old Style',
  'Kefa',
  'Lucida Grande',
  'Luminari',
  'Marker Felt',
  'Menlo',
  'Monaco',
  'Noteworthy',
  'Optima',
  'Palatino',
  'Papyrus',
  'Phosphate',
  'PT Mono',
  'PT Sans',
  'PT Serif',
  'Rockwell',
  'Savoye LET',
  'SignPainter',
  'Skia',
  'Snell Roundhand',
  'Superclarendon',
  'Thonburi',
  'Times',
  'Trattatello',
  'Zapfino',
  // Linux
  'Ubuntu',
  'Ubuntu Mono',
  'Ubuntu Condensed',
  'Noto Sans',
  'Noto Serif',
  'Noto Mono',
  'DejaVu Sans',
  'DejaVu Serif',
  'DejaVu Sans Mono',
  'Liberation Sans',
  'Liberation Serif',
  'Liberation Mono',
  'Cantarell',
  'Droid Sans',
  'Droid Serif',
  'Droid Sans Mono',
  // Common Google / Popular fonts
  'Inter',
  'Poppins',
  'Raleway',
  'Montserrat',
  'Open Sans',
  'Roboto',
  'Lato',
  'Oswald',
  'Source Sans Pro',
  'Source Code Pro',
  'Noto Sans',
  'Merriweather',
  'Playfair Display',
  'Nunito',
  'Fira Code',
  'Fira Sans',
  'JetBrains Mono',
  'IBM Plex Mono',
  'IBM Plex Sans',
  'IBM Plex Serif',
  'Inconsolata',
  'Hack',
  'Iosevka',
  'Roboto Mono',
  'Space Mono',
  'Overpass',
  'Overpass Mono',
  'Anonymous Pro'
]

let detectedFonts: Promise<string[]> | null = null

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve())
    else setTimeout(resolve, 0)
  })

const detectSystemFonts = (): Promise<string[]> => {
  if (detectedFonts) return detectedFonts
  detectedFonts = (async () => {
    const ctx = document.createElement('canvas').getContext('2d')
    if (!ctx) return []
    const test = 'mmmmmmmmmmlli'
    const size = '72px'
    const bases = ['monospace', 'sans-serif', 'serif']
    const baseWidth: Record<string, number> = {}
    for (const base of bases) {
      ctx.font = `${size} ${base}`
      baseWidth[base] = ctx.measureText(test).width
    }
    const candidates = [...new Set(CANDIDATE_FONTS)]
    const found: string[] = []
    const BATCH = 12
    for (let i = 0; i < candidates.length; i += BATCH) {
      if (i > 0) await nextFrame()
      for (const font of candidates.slice(i, i + BATCH)) {
        const differs = bases.some((base) => {
          ctx.font = `${size} '${font}', ${base}`
          return ctx.measureText(test).width !== baseWidth[base]
        })
        if (differs) found.push(font)
      }
    }
    return found.sort((x, y) => x.localeCompare(y))
  })()
  const scan = detectedFonts
  // Don't keep an empty result: the next visit scans again.
  void scan.then((fonts) => {
    if (fonts.length === 0 && detectedFonts === scan) detectedFonts = null
  })
  return scan
}

/** Forgets the scan so fonts installed meanwhile show up next time. */
const forgetSystemFonts = (): void => {
  detectedFonts = null
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ onClose, initialTab }) => {
  const dispatch = useDispatch()
  const settings = useSelector((state: RootState) => state.settings)

  const { modalStyle, handleResizeStart, resetSize, shouldIgnoreOverlayClick } = useResizableDialog(
    {
      storageKey: 'shipyard:modal:settings',
      defaultWidth: 980,
      defaultHeight: 760,
      minWidth: 780,
      minHeight: 560
    }
  )

  const [colorMode, setColorMode] = useState<'light' | 'dark'>(settings.colorMode || 'light')
  const [themeStyle, setThemeStyle] = useState<'brutalist' | 'clay'>(
    settings.themeStyle === 'clay' ? 'clay' : 'brutalist'
  )
  const [firebaseEnabled, setFirebaseEnabled] = useState(settings.firebaseEnabled || false)
  const [syncEnabled, setSyncEnabled] = useState(settings.syncEnabled || false)
  const [firebaseConfig, setFirebaseConfig] = useState<any>(settings.firebaseConfig || {})

  const [serverUrl, setServerUrl] = useState(settings.serverUrl || '')
  const [serverSyncEnabled, setServerSyncEnabled] = useState(settings.serverSyncEnabled ?? false)
  const [lastServerSyncAt, setLastServerSyncAt] = useState<number | undefined>(
    settings.lastServerSyncAt ?? undefined
  )
  const [serverHealth, setServerHealth] = useState<ServerHealth | null>(null)
  const [serverStatus, setServerStatus] = useState<ServerSyncStatus | null>(null)
  const [serverOp, setServerOp] = useState<'idle' | 'health' | 'syncing'>('idle')

  const [op, setOp] = useState<SyncOp>('idle')
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null)
  const [syncStatus, setSyncStatus] = useState<any>(null)
  const [saved, setSaved] = useState(false)
  const [showExportModal, setShowExportModal] = useState(false)
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false)
  // Nested dialogs handle their own keys (the shortcut editor records Escape).
  useEscapeToClose(onClose, !showExportModal && !showKeyboardShortcuts)
  const [keyboardShortcuts, setKeyboardShortcuts] = useState(() =>
    effectiveKeyboardShortcuts(settings.keyboardShortcuts)
  )

  // ── Font state ──
  const [fontFamily, setFontFamily] = useState<string>(settings.fontFamily || '')
  const [fontSearch, setFontSearch] = useState('')
  const [availableFonts, setAvailableFonts] = useState<string[]>([])
  const [fontsDetected, setFontsDetected] = useState(false)
  const fontListRef = useRef<HTMLDivElement>(null)

  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab || 'folder')
  const [minimizeToTray, setMinimizeToTray] = useState(settings.minimizeToTray ?? true)

  useEffect(() => {
    loadStatus()
    // Settings is reopened rarely; rescan fonts on the next open.
    return forgetSystemFonts
  }, [])

  useEffect(() => {
    if (activeTab !== 'appearance' || fontsDetected) return
    let cancelled = false
    void detectSystemFonts().then((fonts) => {
      if (cancelled) return
      setAvailableFonts(fonts)
      setFontsDetected(true)
    })
    return () => {
      cancelled = true
    }
  }, [activeTab, fontsDetected])

  useEffect(() => {
    const url = serverUrl.trim()
    if (url && /^https?:\/\//.test(url)) {
      loadStatus()
    }
  }, [serverUrl])

  const loadStatus = async () => {
    try {
      const status = await window.electron.sync.status()
      setSyncStatus(status)
    } catch {}

    const url = serverUrl.trim()
    if (url) {
      try {
        const status = await getServerSyncStatus(url)
        setServerStatus(status)
      } catch (err) {
        console.error('Server sync status failed', err)
        setServerStatus(null)
      }
    } else {
      setServerStatus(null)
    }
  }

  const showFeedback = (ok: boolean, msg: string) => {
    setFeedback({ ok, msg })
    setTimeout(() => setFeedback(null), 5000)
  }

  // Settings this dialog does not edit (e.g. the GitHub token) are kept.
  const activeSettings = {
    ...settings,
    colorMode,
    themeStyle,
    firebaseEnabled,
    syncEnabled,
    firebaseConfig,
    fontFamily: fontFamily || undefined,
    minimizeToTray,
    serverUrl: serverUrl || undefined,
    serverSyncEnabled,
    lastServerSyncAt,
    keyboardShortcuts
  }

  const handleSave = async () => {
    setOp('saving')
    try {
      const result = await window.electron.settings.save(activeSettings)
      dispatch(setSettings(activeSettings))

      if (colorMode === 'dark') {
        document.documentElement.classList.add('dark')
        window.electron.darkMode.toggle(true)
      } else {
        document.documentElement.classList.remove('dark')
        window.electron.darkMode.toggle(false)
      }

      document.documentElement.classList.toggle('theme-clay', themeStyle === 'clay')

      // Apply font immediately
      if (fontFamily) {
        document.documentElement.style.setProperty(
          '--font-ui',
          `'${fontFamily}', system-ui, sans-serif`
        )
      } else {
        document.documentElement.style.removeProperty('--font-ui')
      }
      // If settings:save returned an _initResult, show it
      if (result?._initResult) {
        showFeedback(result._initResult.success, result._initResult.message)
      } else {
        showFeedback(true, 'Settings saved')
      }

      setSaved(true)
      await loadStatus()
    } catch (err: any) {
      showFeedback(false, err?.message || 'Failed to save')
    } finally {
      setOp('idle')
    }
  }

  const handleTest = async () => {
    setOp('testing')
    setFeedback(null)
    try {
      // Save first so the main process has the latest config
      await window.electron.settings.save({
        ...activeSettings,
        firebaseEnabled: true
      })
      const result = await window.electron.sync.test()
      showFeedback(result.success, result.message)
    } catch (err: any) {
      showFeedback(false, err?.message || 'Test failed')
    } finally {
      setOp('idle')
    }
  }

  const handlePush = async () => {
    setOp('pushing')
    setFeedback(null)
    try {
      const result = await window.electron.sync.push()
      showFeedback(result.success, result.message)
      await loadStatus()
    } catch (err: any) {
      showFeedback(false, err?.message || 'Push failed')
    } finally {
      setOp('idle')
    }
  }

  const handlePull = async () => {
    setOp('pulling')
    setFeedback(null)
    try {
      const result = await window.electron.sync.pull()
      showFeedback(
        result.success,
        result.message + (result.counts ? ` (${JSON.stringify(result.counts)})` : '')
      )
      await loadStatus()
    } catch (err: any) {
      showFeedback(false, err?.message || 'Pull failed')
    } finally {
      setOp('idle')
    }
  }

  const parsePayload = (value: any) => {
    if (value === null || value === undefined) return null
    if (typeof value === 'string') {
      try {
        return JSON.parse(value)
      } catch {
        return value
      }
    }
    return value
  }

  const isUnsynced = (value: any) =>
    value === 0 || value === '0' || value === false || value === null || value === undefined

  const handleCheckServer = async () => {
    const url = serverUrl.trim()
    if (!url) {
      showFeedback(false, 'Enter a server URL to check health')
      return
    }
    setServerOp('health')
    try {
      const health = await getServerHealth(url)
      setServerHealth(health)
      const status = await getServerSyncStatus(url)
      setServerStatus(status)
      showFeedback(health.status !== 'degraded', `Server ${health.status || 'ok'}`)
    } catch (err: any) {
      setServerHealth(null)
      setServerStatus(null)
      showFeedback(false, err?.message || 'Health check failed')
    } finally {
      setServerOp('idle')
    }
  }

  const handleServerSync = async () => {
    const url = serverUrl.trim()
    if (!url) {
      showFeedback(false, 'Enter a server URL before syncing')
      return
    }
    setServerOp('syncing')
    setFeedback(null)
    try {
      const queue = await window.electron.db.findAll('sync_queue')
      const pending = (queue || []).filter((item: any) => isUnsynced(item.synced))

      if (!pending.length) {
        showFeedback(true, 'No pending changes to sync')
        return
      }

      const operations = pending.map((item: any) => ({
        id: item.id,
        operation: item.operation as 'CREATE' | 'UPDATE' | 'DELETE',
        table: item.table as SyncTable,
        recordId: item.recordId,
        data: parsePayload(item.data),
        timestamp:
          typeof item.timestamp === 'number' ? item.timestamp : Number(item.timestamp) || undefined,
        schemaVersion: 2 as const
      }))

      const result = await pushSyncOperations(url, operations, 'shipyard-tauri')
      if (result.syncedIds?.length) {
        await window.electron.sync.markSynced(result.syncedIds)
      }

      setLastServerSyncAt(Date.now())

      const status = await getServerSyncStatus(url)
      setServerStatus(status)

      showFeedback(
        result.success !== false,
        result.message || `Synced ${result.syncedIds?.length ?? operations.length} changes`
      )

      await loadStatus()
    } catch (err: any) {
      showFeedback(false, err?.message || 'Sync failed')
    } finally {
      setServerOp('idle')
    }
  }

  const isLoading = op !== 'idle'
  const isServerBusy = serverOp !== 'idle'

  // ── Filtered font list (must be at top level — no hooks inside JSX) ──
  const filteredFonts = useMemo(
    () => availableFonts.filter((f) => f.toLowerCase().includes(fontSearch.toLowerCase())),
    [availableFonts, fontSearch]
  )

  const Toggle = ({ value, onChange }: { value: boolean; onChange: () => void }) => (
    <div
      className="w-10 h-6 border relative transition-all duration-150 cursor-pointer shrink-0 rounded-sm"
      style={{
        borderColor: value ? 'var(--color-primary)' : 'var(--color-border)',
        background: value ? 'var(--color-primary)' : 'transparent',
        boxShadow: value ? 'var(--shadow-control)' : 'inset 0 1px 3px rgba(0,0,0,.18)'
      }}
      onClick={onChange}
    >
      <div
        className="absolute top-0.5 w-4 h-4 border transition-all duration-150 rounded-sm"
        style={{
          left: value ? '18px' : '2px',
          background: value ? 'white' : 'var(--color-muted)',
          borderColor: 'var(--color-border-strong)'
        }}
      />
    </div>
  )

  const configComplete =
    firebaseConfig?.apiKey && firebaseConfig?.projectId && firebaseConfig?.authDomain

  return (
    <div
      className="fixed inset-0 bg-black/70 flex items-center justify-center z-50"
      onClick={() => {
        if (!shouldIgnoreOverlayClick()) onClose()
      }}
    >
      <div
        className="aero-window relative w-full flex flex-col animate-brutal-in overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        style={{
          ...modalStyle,
          background: 'var(--color-surface)',
          border: '1px solid var(--color-border-strong)',
          boxShadow: 'var(--shadow-window)'
        }}
      >
        {/* Header */}
        <div
          className="aero-titlebar flex items-center justify-between px-5 py-3 border-b shrink-0"
          style={{ background: 'var(--color-primary)', borderColor: 'var(--color-border-strong)' }}
        >
          <h2 className="text-base font-black uppercase tracking-wider">Settings</h2>
          <button
            onClick={onClose}
            className="aero-icon-button w-7 h-7 flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: section tabs + content */}
        <div className="flex-1 flex min-h-0">
          <nav
            className="w-48 shrink-0 p-3 space-y-1 border-r overflow-y-auto"
            style={{ borderColor: 'var(--color-border)', background: 'var(--color-background)' }}
            aria-label="Settings sections"
          >
            {SETTINGS_TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className="settings-tab w-full flex items-center gap-2 px-3 py-2 text-xs font-bold text-left"
                aria-current={activeTab === id ? 'page' : undefined}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {label}
              </button>
            ))}
          </nav>

          <div className="flex-1 overflow-auto p-5 space-y-4">
            {activeTab === 'github' && <GitHubSettingsPanel />}

            {activeTab === 'folder' && (
              <>
                <DataFolderPanel />
                {/* ── DATA EXPORT ── */}
                <div
                  className="aero-panel"
                  style={{
                    borderColor: 'var(--color-border)',
                    boxShadow: 'var(--shadow-brutal-sm)'
                  }}
                >
                  <div
                    className="flex items-center gap-2 px-4 py-3 border-b-2"
                    style={{
                      borderColor: 'var(--color-border)',
                      background: 'var(--color-background)'
                    }}
                  >
                    <Download className="w-3.5 h-3.5" style={{ color: 'var(--color-muted)' }} />
                    <h3
                      className="font-black text-[10px] uppercase tracking-widest"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      Export Data
                    </h3>
                  </div>
                  <div className="p-4">
                    <p className="text-xs font-bold mb-3" style={{ color: 'var(--color-muted)' }}>
                      Export Workspaces, Projects, Boards, Columns, Tasks, and Subtasks to JSON,
                      CSV, or Markdown. The export wizard lets you pick exactly which items to
                      include.
                    </p>
                    <button
                      onClick={() => setShowExportModal(true)}
                      className="btn-secondary w-full flex items-center justify-center gap-2 py-2.5 text-xs transition-all duration-150"
                      style={{
                        borderColor: 'var(--color-primary)',
                        color: 'var(--color-primary)',
                        background: 'color-mix(in oklab, var(--color-primary) 6%, transparent)',
                        boxShadow: 'var(--shadow-control)'
                      }}
                      onMouseOver={(e) => {
                        e.currentTarget.style.filter = 'brightness(1.06)'
                      }}
                      onMouseOut={(e) => {
                        e.currentTarget.style.filter = ''
                      }}
                    >
                      <Download className="w-4 h-4" />
                      Open Export Wizard
                    </button>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'appearance' && (
              <>
                {/* ── APPEARANCE ── */}
                <div
                  className="aero-panel p-4"
                  style={{
                    borderColor: 'var(--color-border)',
                    boxShadow: 'var(--shadow-brutal-sm)'
                  }}
                >
                  <h3
                    className="font-black text-[10px] uppercase tracking-widest mb-3 flex items-center gap-2"
                    style={{ color: 'var(--color-muted)' }}
                  >
                    {colorMode === 'dark' ? (
                      <Moon className="w-3.5 h-3.5" />
                    ) : (
                      <Sun className="w-3.5 h-3.5" />
                    )}
                    Appearance & Theme
                  </h3>
                  <div className="flex gap-2 flex-wrap">
                    {(['light', 'dark'] as const).map((t) => (
                      <label
                        key={t}
                        className="flex items-center gap-2 px-4 py-2 border-2 cursor-pointer font-black text-xs uppercase tracking-wider transition-all duration-100"
                        style={{
                          borderColor:
                            colorMode === t ? 'var(--color-primary)' : 'var(--color-border)',
                          background: colorMode === t ? 'var(--color-primary)' : 'transparent',
                          color: colorMode === t ? 'var(--color-on-primary)' : 'var(--color-text)',
                          boxShadow: colorMode === t ? 'var(--shadow-brutal-sm)' : 'none'
                        }}
                      >
                        <input
                          type="radio"
                          checked={colorMode === t}
                          onChange={() => setColorMode(t)}
                          className="sr-only"
                        />
                        {t === 'dark' ? (
                          <Moon className="w-3.5 h-3.5" />
                        ) : (
                          <Sun className="w-3.5 h-3.5" />
                        )}
                        {t.toUpperCase()}
                      </label>
                    ))}
                    {(
                      [
                        ['brutalist', 'Modern'],
                        ['clay', 'Clay']
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setThemeStyle(value)}
                        className="flex items-center gap-2 px-4 py-2 border-2 font-black text-xs uppercase tracking-wider transition-all duration-100"
                        style={{
                          borderColor:
                            themeStyle === value ? 'var(--color-secondary)' : 'var(--color-border)',
                          background:
                            themeStyle === value ? 'var(--color-secondary)' : 'transparent',
                          color: themeStyle === value ? '#041020' : 'var(--color-text)',
                          boxShadow: themeStyle === value ? 'var(--shadow-control)' : 'none'
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* ── TYPOGRAPHY ── */}
                <div
                  className="aero-panel p-4"
                  style={{
                    borderColor: 'var(--color-border)',
                    boxShadow: 'var(--shadow-brutal-sm)'
                  }}
                >
                  <h3
                    className="font-black text-[10px] uppercase tracking-widest mb-3 flex items-center gap-2"
                    style={{ color: 'var(--color-muted)' }}
                  >
                    <Type className="w-3.5 h-3.5" />
                    Typography
                  </h3>

                  {!fontsDetected ? (
                    <div
                      className="flex items-center gap-2 text-xs"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      <Loader className="w-3.5 h-3.5 animate-spin" /> Scanning system fonts…
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {/* Current font preview */}
                      <div
                        className="px-3 py-2 border-2 text-center"
                        style={{
                          borderColor: 'var(--color-border)',
                          background: 'var(--color-background)'
                        }}
                      >
                        <p
                          className="text-[10px] font-black uppercase tracking-widest mb-1"
                          style={{ color: 'var(--color-muted)' }}
                        >
                          Preview
                        </p>
                        <p
                          className="text-base"
                          style={{
                            fontFamily: fontFamily ? `'${fontFamily}', system-ui` : 'inherit',
                            color: 'var(--color-text)'
                          }}
                        >
                          The quick brown fox jumps over the lazy dog.
                        </p>
                        <p
                          className="text-[9px] font-black uppercase tracking-widest mt-0.5"
                          style={{ color: 'var(--color-muted)' }}
                        >
                          {fontFamily || 'Default (Poppins / Inter / system-ui)'}
                        </p>
                      </div>

                      {/* Search */}
                      <input
                        type="text"
                        value={fontSearch}
                        onChange={(e) => setFontSearch(e.target.value)}
                        placeholder={`Search ${availableFonts.length} system fonts…`}
                        className="aero-input w-full px-3 py-2 text-xs font-semibold outline-none"
                        style={{
                          borderColor: 'var(--color-border)',
                          background: 'var(--color-background)',
                          color: 'var(--color-text)'
                        }}
                      />

                      {/* Font list */}
                      <div
                        ref={fontListRef}
                        className="border-2 overflow-auto"
                        style={{ borderColor: 'var(--color-border)', maxHeight: '200px' }}
                      >
                        {/* Reset to default option */}
                        <button
                          onClick={() => setFontFamily('')}
                          className="w-full text-left px-3 py-2 border-b flex items-center justify-between transition-all"
                          style={{
                            borderColor: 'var(--color-border)',
                            background: fontFamily === '' ? 'var(--color-primary)' : 'transparent',
                            color:
                              fontFamily === '' ? 'var(--color-on-primary)' : 'var(--color-muted)'
                          }}
                        >
                          <span className="text-xs font-black uppercase tracking-widest">
                            Default (System)
                          </span>
                          {fontFamily === '' && <CheckCircle className="w-3.5 h-3.5 shrink-0" />}
                        </button>

                        {/* Filtered & sorted font list */}
                        {filteredFonts.map((font) => (
                          <button
                            key={font}
                            onClick={() => setFontFamily(font)}
                            className="w-full text-left px-3 py-2 border-b flex items-center justify-between group transition-all"
                            style={{
                              borderColor: 'var(--color-border)',
                              background:
                                fontFamily === font ? 'var(--color-primary)' : 'transparent',
                              color:
                                fontFamily === font
                                  ? 'var(--color-on-primary)'
                                  : 'var(--color-text)'
                            }}
                            onMouseOver={(e) => {
                              if (fontFamily !== font)
                                e.currentTarget.style.background = 'var(--color-primary-soft)'
                            }}
                            onMouseOut={(e) => {
                              if (fontFamily !== font)
                                e.currentTarget.style.background = 'transparent'
                            }}
                          >
                            <span style={{ fontFamily: `'${font}', system-ui`, fontSize: '14px' }}>
                              {font}
                            </span>
                            {fontFamily === font && (
                              <CheckCircle
                                className="w-3.5 h-3.5 shrink-0"
                                style={{ color: 'var(--color-on-primary)' }}
                              />
                            )}
                          </button>
                        ))}

                        {filteredFonts.length === 0 && (
                          <p
                            className="text-center text-xs py-4"
                            style={{ color: 'var(--color-muted)' }}
                          >
                            No fonts match "{fontSearch}"
                          </p>
                        )}
                      </div>
                      <p className="text-[9px] font-bold" style={{ color: 'var(--color-muted)' }}>
                        {availableFonts.length} fonts detected on your system · Click Save Settings
                        to apply
                      </p>
                    </div>
                  )}
                </div>
              </>
            )}

            {activeTab === 'general' && (
              <>
                <div
                  className="aero-panel p-4"
                  style={{
                    borderColor: 'var(--color-border)',
                    boxShadow: 'var(--shadow-brutal-sm)'
                  }}
                >
                  <h3
                    className="font-black text-[10px] uppercase tracking-widest mb-2 flex items-center gap-2"
                    style={{ color: 'var(--color-muted)' }}
                  >
                    <Keyboard className="w-3.5 h-3.5" />
                    Keyboard Shortcuts
                  </h3>
                  <p className="text-xs font-bold mb-3" style={{ color: 'var(--color-muted)' }}>
                    Add, edit, or remove shortcuts for quick create and navigation actions.
                  </p>
                  <button
                    onClick={() => setShowKeyboardShortcuts(true)}
                    className="btn-secondary w-full flex items-center justify-center gap-2 py-2.5 text-xs"
                    style={{ borderColor: 'var(--color-primary)', color: 'var(--color-primary)' }}
                  >
                    <Keyboard className="w-4 h-4" />
                    Manage Keyboard Shortcuts
                  </button>
                </div>

                <div
                  className="aero-panel p-4"
                  style={{
                    borderColor: 'var(--color-border)',
                    boxShadow: 'var(--shadow-brutal-sm)'
                  }}
                >
                  <label className="flex items-center gap-3 cursor-pointer">
                    <Toggle
                      value={minimizeToTray}
                      onChange={() => setMinimizeToTray(!minimizeToTray)}
                    />
                    <span>
                      <span className="block text-xs font-black">Keep running in the tray</span>
                      <span
                        className="block text-[11px] font-semibold"
                        style={{ color: 'var(--color-muted)' }}
                      >
                        Closing the window hides Shipyard instead of quitting. Use Quit from the
                        tray icon to exit.
                      </span>
                    </span>
                  </label>
                </div>
              </>
            )}

            {activeTab === 'sync' && (
              <>
                <p className="text-xs font-semibold" style={{ color: 'var(--color-muted)' }}>
                  Optional. Your data folder already works on its own; sync copies changes to
                  Firebase or your own server as well.
                </p>
                <div
                  className="aero-panel"
                  style={{
                    borderColor: 'var(--color-border)',
                    boxShadow: 'var(--shadow-brutal-sm)'
                  }}
                >
                  {/* Firebase header */}
                  <div
                    className="flex items-center justify-between px-4 py-3 border-b-2"
                    style={{
                      borderColor: 'var(--color-border)',
                      background: 'var(--color-background)'
                    }}
                  >
                    <h3
                      className="font-black text-[10px] uppercase tracking-widest flex items-center gap-2"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      <Key className="w-3.5 h-3.5" />
                      Firebase Sync
                    </h3>

                    {/* Connection badge */}
                    {syncStatus && (
                      <div className="flex items-center gap-1.5">
                        {syncStatus.syncEnabled ? (
                          <>
                            <Wifi className="w-3.5 h-3.5 text-emerald-500" />
                            <span className="text-[9px] font-black uppercase tracking-wider text-emerald-600">
                              Connected
                            </span>
                          </>
                        ) : (
                          <>
                            <WifiOff
                              className="w-3.5 h-3.5"
                              style={{ color: 'var(--color-muted)' }}
                            />
                            <span
                              className="text-[9px] font-black uppercase tracking-wider"
                              style={{ color: 'var(--color-muted)' }}
                            >
                              Not connected
                            </span>
                          </>
                        )}
                        {syncStatus.unsyncedCount > 0 && (
                          <span
                            className="text-[9px] font-black px-1.5 py-0.5 border"
                            style={{
                              borderColor: '#d97706',
                              color: '#d97706',
                              background: '#d9770615'
                            }}
                          >
                            {syncStatus.unsyncedCount} pending
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="p-4 space-y-4">
                    {/* Enable toggle */}
                    <label className="flex items-center gap-3 cursor-pointer">
                      <Toggle
                        value={firebaseEnabled}
                        onChange={() => setFirebaseEnabled(!firebaseEnabled)}
                      />
                      <div>
                        <span className="font-black text-xs uppercase tracking-wider">
                          Enable Firebase
                        </span>
                        <p
                          className="text-[10px] font-bold mt-0.5"
                          style={{ color: 'var(--color-muted)' }}
                        >
                          Sync your data across devices via Firestore
                        </p>
                      </div>
                    </label>

                    {/* Config fields */}
                    {firebaseEnabled && (
                      <div className="space-y-3">
                        <FirebaseConfig
                          config={firebaseConfig}
                          onConfigChange={setFirebaseConfig}
                        />

                        {/* Auto-sync toggle */}
                        {configComplete && (
                          <label className="flex items-center gap-3 cursor-pointer">
                            <Toggle
                              value={syncEnabled}
                              onChange={() => setSyncEnabled(!syncEnabled)}
                            />
                            <div>
                              <span className="font-black text-xs uppercase tracking-wider">
                                Auto-Sync (every 60s)
                              </span>
                              <p
                                className="text-[10px] font-bold mt-0.5"
                                style={{ color: 'var(--color-muted)' }}
                              >
                                Automatically push local changes to Firebase
                              </p>
                            </div>
                          </label>
                        )}

                        {/* Action buttons */}
                        {configComplete && (
                          <div
                            className="pt-2 border-t-2 space-y-2"
                            style={{ borderColor: 'var(--color-border)' }}
                          >
                            <p
                              className="text-[10px] font-black uppercase tracking-widest"
                              style={{ color: 'var(--color-muted)' }}
                            >
                              Manual Actions
                            </p>
                            <div className="grid grid-cols-3 gap-2">
                              {/* Test */}
                              <button
                                onClick={handleTest}
                                disabled={isLoading}
                                className="flex flex-col items-center gap-1 px-3 py-3 border-2 text-xs font-black uppercase tracking-wider transition-all duration-100 disabled:opacity-40"
                                style={{
                                  borderColor: 'var(--color-cyan)',
                                  color: 'var(--color-cyan)',
                                  background:
                                    'color-mix(in oklab, var(--color-cyan) 6%, transparent)',
                                  boxShadow: 'var(--shadow-control)'
                                }}
                                onMouseOver={(e) => {
                                  if (!isLoading) e.currentTarget.style.filter = 'brightness(1.06)'
                                }}
                                onMouseOut={(e) => {
                                  e.currentTarget.style.filter = ''
                                }}
                              >
                                {op === 'testing' ? (
                                  <Loader className="w-4 h-4 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-4 h-4" />
                                )}
                                Test
                              </button>

                              {/* Push */}
                              <button
                                onClick={handlePush}
                                disabled={isLoading}
                                className="flex flex-col items-center gap-1 px-3 py-3 border-2 text-xs font-black uppercase tracking-wider transition-all duration-100 disabled:opacity-40"
                                style={{
                                  borderColor: 'var(--color-primary)',
                                  color: 'var(--color-primary)',
                                  background:
                                    'color-mix(in oklab, var(--color-primary) 6%, transparent)',
                                  boxShadow: 'var(--shadow-control)'
                                }}
                                onMouseOver={(e) => {
                                  if (!isLoading) e.currentTarget.style.filter = 'brightness(1.06)'
                                }}
                                onMouseOut={(e) => {
                                  e.currentTarget.style.filter = ''
                                }}
                              >
                                {op === 'pushing' ? (
                                  <Loader className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Upload className="w-4 h-4" />
                                )}
                                Push
                              </button>

                              {/* Pull */}
                              <button
                                onClick={handlePull}
                                disabled={isLoading}
                                className="flex flex-col items-center gap-1 px-3 py-3 border-2 text-xs font-black uppercase tracking-wider transition-all duration-100 disabled:opacity-40"
                                style={{
                                  borderColor: 'var(--color-violet)',
                                  color: 'var(--color-violet)',
                                  background:
                                    'color-mix(in oklab, var(--color-violet) 6%, transparent)',
                                  boxShadow: 'var(--shadow-control)'
                                }}
                                onMouseOver={(e) => {
                                  if (!isLoading) e.currentTarget.style.filter = 'brightness(1.06)'
                                }}
                                onMouseOut={(e) => {
                                  e.currentTarget.style.filter = ''
                                }}
                              >
                                {op === 'pulling' ? (
                                  <Loader className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Download className="w-4 h-4" />
                                )}
                                Pull
                              </button>
                            </div>

                            <p
                              className="text-[9px] font-bold"
                              style={{ color: 'var(--color-muted)' }}
                            >
                              <strong>Push</strong> — upload local changes · <strong>Pull</strong> —
                              download from Firebase · Save first!
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Feedback banner */}
                    {feedback && (
                      <div
                        className="flex items-center gap-2 px-3 py-2 border-2 text-xs font-bold animate-brutal-in"
                        style={{
                          borderColor: feedback.ok ? '#059669' : '#dc2626',
                          background: feedback.ok ? '#05966910' : '#dc262610',
                          color: feedback.ok ? '#059669' : '#dc2626'
                        }}
                      >
                        {feedback.ok ? (
                          <CheckCircle className="w-4 h-4 shrink-0" />
                        ) : (
                          <XCircle className="w-4 h-4 shrink-0" />
                        )}
                        <span className="break-all">{feedback.msg}</span>
                      </div>
                    )}

                    {/* Last sync info */}
                    {syncStatus?.lastSyncTime && (
                      <p className="text-[9px] font-bold" style={{ color: 'var(--color-muted)' }}>
                        Last sync: {new Date(syncStatus.lastSyncTime).toLocaleTimeString()}
                        {syncStatus.lastSyncResult && ` — ${syncStatus.lastSyncResult.message}`}
                      </p>
                    )}
                  </div>
                </div>

                {/* ── SERVER SYNC ── */}
                <div
                  className="aero-panel"
                  style={{
                    borderColor: 'var(--color-border)',
                    boxShadow: 'var(--shadow-brutal-sm)'
                  }}
                >
                  <div
                    className="flex items-center justify-between px-4 py-3 border-b-2"
                    style={{
                      borderColor: 'var(--color-border)',
                      background: 'var(--color-background)'
                    }}
                  >
                    <h3
                      className="font-black text-[10px] uppercase tracking-widest flex items-center gap-2"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      <Server className="w-3.5 h-3.5" />
                      Server Sync
                    </h3>

                    <div className="flex items-center gap-2">
                      {serverHealth && (
                        <span
                          className="text-[9px] font-black uppercase tracking-wider px-2 py-1 border"
                          style={{
                            borderColor:
                              serverHealth.status === 'ok' ? 'var(--color-primary)' : '#dc2626',
                            color:
                              serverHealth.status === 'ok' ? 'var(--color-primary)' : '#dc2626',
                            background:
                              serverHealth.status === 'ok'
                                ? 'color-mix(in oklab, var(--color-primary) 6%, transparent)'
                                : '#dc262610'
                          }}
                        >
                          {serverHealth.status || 'unknown'}
                        </span>
                      )}
                      {syncStatus?.unsyncedCount > 0 && (
                        <span
                          className="text-[9px] font-black px-1.5 py-0.5 border"
                          style={{
                            borderColor: '#d97706',
                            color: '#d97706',
                            background: '#d9770615'
                          }}
                        >
                          {syncStatus.unsyncedCount} pending
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="p-4 space-y-3">
                    <div className="space-y-1">
                      <label
                        className="text-[10px] font-black uppercase tracking-widest"
                        style={{ color: 'var(--color-muted)' }}
                      >
                        Server URL
                      </label>
                      <input
                        value={serverUrl}
                        onChange={(e) => setServerUrl(e.target.value)}
                        placeholder="https://sync.example.com"
                        className="aero-input w-full px-3 py-2 text-xs font-semibold outline-none"
                        style={{
                          borderColor: 'var(--color-border)',
                          background: 'var(--color-background)',
                          color: 'var(--color-text)'
                        }}
                      />
                    </div>

                    <label className="flex items-center gap-3 cursor-pointer">
                      <Toggle
                        value={serverSyncEnabled}
                        onChange={() => setServerSyncEnabled(!serverSyncEnabled)}
                      />
                      <div>
                        <span className="font-black text-xs uppercase tracking-wider">
                          Enable server sync
                        </span>
                        <p
                          className="text-[10px] font-bold mt-0.5"
                          style={{ color: 'var(--color-muted)' }}
                        >
                          Use your HTTP server (Postgres + Redis) instead of Firebase
                        </p>
                      </div>
                    </label>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={handleCheckServer}
                        disabled={isServerBusy || !serverUrl}
                        className="flex items-center justify-center gap-2 px-3 py-3 border-2 text-xs font-black uppercase tracking-wider transition-all duration-100 disabled:opacity-40"
                        style={{
                          borderColor: 'var(--color-cyan)',
                          color: 'var(--color-cyan)',
                          background: 'color-mix(in oklab, var(--color-cyan) 6%, transparent)',
                          boxShadow: 'var(--shadow-control)'
                        }}
                        onMouseOver={(e) => {
                          if (!isServerBusy) e.currentTarget.style.filter = 'brightness(1.06)'
                        }}
                        onMouseOut={(e) => {
                          e.currentTarget.style.filter = ''
                        }}
                      >
                        {serverOp === 'health' ? (
                          <Loader className="w-4 h-4 animate-spin" />
                        ) : (
                          <Activity className="w-4 h-4" />
                        )}
                        Check health
                      </button>

                      <button
                        onClick={handleServerSync}
                        disabled={isServerBusy || !serverUrl || !serverSyncEnabled}
                        className="flex items-center justify-center gap-2 px-3 py-3 border-2 text-xs font-black uppercase tracking-wider transition-all duration-100 disabled:opacity-40"
                        style={{
                          borderColor: 'var(--color-primary)',
                          color: 'var(--color-primary)',
                          background: 'color-mix(in oklab, var(--color-primary) 6%, transparent)',
                          boxShadow: 'var(--shadow-control)'
                        }}
                        onMouseOver={(e) => {
                          if (!isServerBusy) e.currentTarget.style.filter = 'brightness(1.06)'
                        }}
                        onMouseOut={(e) => {
                          e.currentTarget.style.filter = ''
                        }}
                      >
                        {serverOp === 'syncing' ? (
                          <Loader className="w-4 h-4 animate-spin" />
                        ) : (
                          <RefreshCw className="w-4 h-4" />
                        )}
                        Sync now
                      </button>
                    </div>

                    <div
                      className="grid grid-cols-2 gap-2 text-[10px] font-bold"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      <div>Local pending: {syncStatus?.unsyncedCount ?? 0}</div>
                      <div>
                        Last push:{' '}
                        {lastServerSyncAt ? new Date(lastServerSyncAt).toLocaleString() : '—'}
                      </div>
                      <div>
                        Server last sync:{' '}
                        {serverStatus?.lastSyncAt
                          ? new Date(serverStatus.lastSyncAt).toLocaleString()
                          : '—'}
                      </div>
                      <div>Total events on server: {serverStatus?.totalEvents ?? 0}</div>
                    </div>

                    {serverHealth && (
                      <div
                        className="text-[10px] font-bold"
                        style={{ color: 'var(--color-muted)' }}
                      >
                        <p>DB: {serverHealth.db || 'unknown'}</p>
                        <p>Redis: {serverHealth.redis || 'unknown'}</p>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex justify-end gap-3 px-5 py-3 border-t shrink-0"
          style={{
            borderColor: 'var(--color-border-strong)',
            background: 'var(--color-background)'
          }}
        >
          <button onClick={onClose} className="btn-secondary text-xs uppercase tracking-wider">
            {saved ? 'Close' : 'Cancel'}
          </button>
          <button
            onClick={handleSave}
            disabled={isLoading}
            className="btn-primary text-xs uppercase tracking-wider disabled:opacity-40 flex items-center gap-2"
          >
            {op === 'saving' ? <Loader className="w-3.5 h-3.5 animate-spin" /> : null}
            Save Settings
          </button>
        </div>

        <ResizeHandle onMouseDown={handleResizeStart} onDoubleClick={resetSize} />
      </div>

      {showExportModal && <ExportModal onClose={() => setShowExportModal(false)} />}
      {showKeyboardShortcuts && (
        <KeyboardShortcutsModal
          value={keyboardShortcuts}
          onChange={setKeyboardShortcuts}
          onClose={() => setShowKeyboardShortcuts(false)}
        />
      )}
    </div>
  )
}
