import {
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { CalendarDays, Folder, FolderKanban, Home, KanbanSquare } from 'lucide-react'
import { KeyboardShortcutAction, Settings } from '@shared/types'
import { Sidebar } from './components/Layout/Sidebar'
import { TopBar, type Crumb } from './components/Layout/TopBar'
import { ProjectView } from './components/Projects/ProjectView'
import { KanbanBoard } from './components/Board/KanbanBoard'
import { HomeScreen } from './components/Home/HomeScreen'
import { CalendarView } from './components/Calendar/CalendarView'
import { PaneTarget, SplitPane } from './components/Layout/SplitPane'
import { DATA_WRITTEN_EVENT } from './lib/tauri-bridge'
import { loadSplitLayout, saveSplitLayout, clampSplitRatio } from './lib/splitLayout'
import { RootState } from './store'
import { setSettings } from './store/settingsSlice'
import { setGitHubToken } from './lib/github'
import { ink } from './lib/ink'
import {
  boundShortcuts,
  effectiveKeyboardShortcuts,
  plainStroke,
  shortcutStrokeFromEvent,
  shortcutsMatchingPrefix,
  WORKS_WHILE_TYPING
} from './lib/keyboardShortcuts'
import { takeScreenshot } from './lib/screenshot'
import { QuickCreateResult } from './components/QuickCreate/QuickCreateModal'
import { OverlayHost } from './components/Layout/OverlayHost'
import {
  openCommandPalette,
  openQuickCreate,
  openSettings,
  openShortcutsHelp
} from './lib/overlays'
import {
  FOCUS_FILTER_EVENT,
  NAVIGATE_EVENT,
  RUN_ACTION_EVENT,
  moveHistory,
  pushHistory,
  type History,
  type View
} from './lib/navigation'
import { recordRecentView } from './lib/recent'

interface NavIndex {
  workspaces: Map<
    string,
    { id: string; name: string; color?: string; parentWorkspaceId?: string | null }
  >
  projects: Map<string, { id: string; name: string; color?: string; workspaceId?: string | null }>
  boards: Map<string, { id: string; name: string; color?: string; projectId: string }>
}

const SIDEBAR_HIDDEN_KEY = 'shipyard:sidebar-hidden'

function App(): ReactElement {
  const [history, setHistory] = useState<History>({ entries: [{ kind: 'home' }], index: 0 })
  const view = history.entries[history.index]
  const [dataVersion, setDataVersion] = useState(0)
  const [nav, setNav] = useState<NavIndex>({
    workspaces: new Map(),
    projects: new Map(),
    boards: new Map()
  })
  const [sidebarHidden, setSidebarHidden] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_HIDDEN_KEY) === '1'
    } catch {
      return false
    }
  })
  // Split view: the second pane's content (null = closed) and its share of the width.
  const [split, setSplit] = useState<PaneTarget | null>(() => loadSplitLayout().target)
  const [splitRatio, setSplitRatio] = useState(() => loadSplitLayout().ratio)
  const splitContainerRef = useRef<HTMLDivElement>(null)
  const [pendingOpenTaskId, setPendingOpenTaskId] = useState<string | null>(null)
  const dispatch = useDispatch()
  const settings = useSelector((state: RootState) => state.settings)

  const selectedProjectId =
    view.kind === 'project'
      ? view.projectId
      : view.kind === 'board'
        ? view.projectId || nav.boards.get(view.boardId)?.projectId || null
        : null
  const selectedBoardId = view.kind === 'board' ? view.boardId : null
  const showCalendar = view.kind === 'calendar'
  const isHome = view.kind === 'home'
  const homeWorkspace = view.kind === 'home' ? view.workspace || null : null

  const handleDataChange = (): void => setDataVersion((version) => version + 1)

  /** Go somewhere new (adds a history entry). */
  const go = useCallback((next: View): void => {
    setHistory((current) => pushHistory(current, next))
    setPendingOpenTaskId(next.kind === 'board' ? next.taskId || null : null)
  }, [])

  const step = useCallback((direction: -1 | 1): void => {
    setHistory((current) => moveHistory(current, direction))
    setPendingOpenTaskId(null)
  }, [])

  useEffect(() => {
    recordRecentView(view)
  }, [view])

  // Names for breadcrumbs, kept fresh as things are renamed or moved.
  const loadNav = useCallback(async () => {
    try {
      const [workspaces, projects, boards] = await Promise.all([
        window.electron.db.findAll('workspaces'),
        window.electron.db.findAll('projects'),
        window.electron.db.findAll('boards')
      ])
      setNav({
        workspaces: new Map((workspaces || []).map((row: any) => [row.id, row])),
        projects: new Map((projects || []).map((row: any) => [row.id, row])),
        boards: new Map((boards || []).map((row: any) => [row.id, row]))
      })
    } catch {
      // Breadcrumbs fall back to generic labels.
    }
  }, [])

  useEffect(() => {
    void loadNav()
  }, [loadNav, dataVersion])

  useEffect(() => {
    const reload = (): void => void loadNav()
    window.addEventListener('reload-projects', reload)
    window.addEventListener(DATA_WRITTEN_EVENT, reload)
    return () => {
      window.removeEventListener('reload-projects', reload)
      window.removeEventListener(DATA_WRITTEN_EVENT, reload)
    }
  }, [loadNav])

  // If what we're looking at is deleted, fall back to the overview.
  useEffect(() => {
    if (!nav.projects.size && !nav.boards.size) return
    if (view.kind === 'project' && !nav.projects.has(view.projectId)) go({ kind: 'home' })
    if (view.kind === 'board' && !nav.boards.has(view.boardId)) {
      const projectId = view.projectId
      go(
        projectId && nav.projects.has(projectId) ? { kind: 'project', projectId } : { kind: 'home' }
      )
    }
  }, [nav, view, go])

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_HIDDEN_KEY, sidebarHidden ? '1' : '0')
    } catch {
      // Not remembered without storage.
    }
  }, [sidebarHidden])

  // Dropping a file anywhere outside a drop target would make the window
  // navigate to it and replace the app. Drop targets (the notes editor)
  // handle their own drops before this runs.
  useEffect(() => {
    const isFileDrag = (event: DragEvent): boolean =>
      !!event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files')
    const block = (event: DragEvent): void => {
      if (isFileDrag(event)) event.preventDefault()
    }
    window.addEventListener('dragover', block)
    window.addEventListener('drop', block)
    return () => {
      window.removeEventListener('dragover', block)
      window.removeEventListener('drop', block)
    }
  }, [])

  // Navigation requests from anywhere (palette, dashboard, links in notes).
  useEffect(() => {
    const handleNavigate = (event: Event): void => {
      const detail = (event as CustomEvent<View>).detail
      if (detail) go(detail)
    }
    const handleNavigateToTask = (event: Event): void => {
      const detail = (
        event as CustomEvent<{ projectId?: string; boardId?: string; taskId?: string }>
      ).detail
      if (!detail?.boardId || !detail.taskId) return
      go({
        kind: 'board',
        boardId: detail.boardId,
        projectId: detail.projectId || null,
        taskId: detail.taskId
      })
    }
    // Mouse back / forward buttons.
    const handleMouse = (event: MouseEvent): void => {
      if (event.button === 3) {
        event.preventDefault()
        step(-1)
      } else if (event.button === 4) {
        event.preventDefault()
        step(1)
      }
    }
    window.addEventListener(NAVIGATE_EVENT, handleNavigate)
    window.addEventListener('navigate-to-task', handleNavigateToTask)
    window.addEventListener('mouseup', handleMouse)
    return () => {
      window.removeEventListener(NAVIGATE_EVENT, handleNavigate)
      window.removeEventListener('navigate-to-task', handleNavigateToTask)
      window.removeEventListener('mouseup', handleMouse)
    }
  }, [go, step])

  useEffect(() => {
    const defaults: Settings = {
      theme: 'light',
      colorMode: 'light',
      themeStyle: 'brutalist',
      firebaseEnabled: false,
      syncEnabled: false,
      minimizeToTray: true,
      serverUrl: '',
      serverSyncEnabled: false
    }

    window.electron.settings.get().then((loadedSettings: Partial<Settings>) => {
      const colorMode: 'light' | 'dark' =
        loadedSettings.colorMode || (loadedSettings.theme === 'dark' ? 'dark' : 'light')
      const merged: Settings = {
        ...defaults,
        ...loadedSettings,
        theme: colorMode,
        colorMode,
        themeStyle: loadedSettings.themeStyle === 'clay' ? 'clay' : 'brutalist',
        firebaseEnabled: !!loadedSettings.firebaseEnabled,
        syncEnabled: !!loadedSettings.syncEnabled,
        minimizeToTray: loadedSettings.minimizeToTray ?? defaults.minimizeToTray,
        serverSyncEnabled: loadedSettings.serverSyncEnabled ?? defaults.serverSyncEnabled
      }

      dispatch(setSettings(merged))
      document.documentElement.classList.toggle('dark', colorMode === 'dark')
      document.documentElement.classList.toggle('theme-clay', merged.themeStyle === 'clay')
      void window.electron.darkMode.toggle(colorMode === 'dark')

      if (merged.fontFamily) {
        document.documentElement.style.setProperty(
          '--font-ui',
          `'${merged.fontFamily}', system-ui, sans-serif`
        )
      }
    })
  }, [dispatch])

  useEffect(() => {
    setGitHubToken(settings.githubToken)
  }, [settings.githubToken])

  // Entity colours are adjusted for the theme while rendering (lib/ink), so
  // re-render everything whenever dark mode is switched on or off, however
  // the class was changed.
  const [, setThemeRenders] = useState(0)
  useEffect(() => {
    let dark = document.documentElement.classList.contains('dark')
    const observer = new MutationObserver(() => {
      const now = document.documentElement.classList.contains('dark')
      if (now !== dark) {
        dark = now
        setThemeRenders((count) => count + 1)
      }
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const colorMode = settings.colorMode || settings.theme || 'light'
    document.documentElement.classList.toggle('dark', colorMode === 'dark')
    document.documentElement.classList.toggle('theme-clay', settings.themeStyle === 'clay')
    void window.electron.darkMode.toggle(colorMode === 'dark')
  }, [settings.colorMode, settings.theme, settings.themeStyle])

  useEffect(() => {
    saveSplitLayout({ target: split, ratio: splitRatio })
  }, [split, splitRatio])

  // With two panes open, a change in one must show in the other: reload
  // both shortly after any write.
  useEffect(() => {
    if (!split) return
    // Writes come in bursts (a drop saves several task orders), so wait for
    // a quiet moment, and never reload while a button is held (mid-drag),
    // which would snap the dragged item back.
    let timer: number | undefined
    let pointerDown = false
    let pending = false
    const reload = (): void => {
      if (pointerDown) {
        pending = true
        return
      }
      pending = false
      setDataVersion((version) => version + 1)
    }
    const schedule = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(reload, 400)
    }
    const handlePointerDown = (): void => {
      pointerDown = true
    }
    const handlePointerUp = (): void => {
      pointerDown = false
      if (pending) schedule()
    }
    window.addEventListener(DATA_WRITTEN_EVENT, schedule)
    window.addEventListener('pointerdown', handlePointerDown, true)
    window.addEventListener('pointerup', handlePointerUp, true)
    window.addEventListener('pointercancel', handlePointerUp, true)
    return () => {
      window.removeEventListener(DATA_WRITTEN_EVENT, schedule)
      window.removeEventListener('pointerdown', handlePointerDown, true)
      window.removeEventListener('pointerup', handlePointerUp, true)
      window.removeEventListener('pointercancel', handlePointerUp, true)
      window.clearTimeout(timer)
    }
  }, [split])

  const toggleSplit = (): void => setSplit((current) => (current ? null : { kind: 'empty' }))

  const startSplitResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const container = splitContainerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const move = (moveEvent: PointerEvent): void => {
      setSplitRatio(clampSplitRatio((rect.right - moveEvent.clientX) / rect.width))
    }
    const stop = (): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', stop)
      handle.removeEventListener('pointercancel', stop)
      document.body.style.cursor = ''
    }
    document.body.style.cursor = 'col-resize'
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', stop)
    handle.addEventListener('pointercancel', stop)
  }

  const handleSelectProject = (projectId: string): void => go({ kind: 'project', projectId })

  const handleSelectBoard = (boardId: string, projectId?: string | null): void =>
    go({ kind: 'board', boardId, projectId: projectId ?? selectedProjectId })

  /** Opens a board from anywhere; resolves to false if it doesn't exist. */
  const handleHomeSelectBoard = async (boardId: string): Promise<boolean> => {
    const allBoards = (await window.electron.db.findAll('boards')) as Array<{
      id: string
      projectId: string
    }>
    const board = allBoards.find((candidate) => candidate.id === boardId)
    if (!board) return false
    go({ kind: 'board', boardId, projectId: board.projectId })
    return true
  }

  const handleGoHome = (): void => go({ kind: 'home' })
  const handleOpenCalendar = (): void => go({ kind: 'calendar' })

  // What the main pane shows, when it is something the split pane can show too.
  const mainTarget: PaneTarget | null =
    view.kind === 'board'
      ? { kind: 'board', boardId: view.boardId }
      : view.kind === 'project'
        ? { kind: 'project', projectId: view.projectId }
        : null

  const handleSwapPanes = async (): Promise<void> => {
    if (!split || !mainTarget) return
    const previousMain = mainTarget
    if (split.kind === 'board') {
      let opened = false
      try {
        opened = await handleHomeSelectBoard(split.boardId)
      } catch {
        opened = false
      }
      if (!opened) return
    } else if (split.kind === 'project') handleSelectProject(split.projectId)
    else handleGoHome()
    setSplit(previousMain)
  }

  const handleQuickCreateResult = (result: QuickCreateResult): void => {
    handleDataChange()
    window.dispatchEvent(new CustomEvent('reload-projects'))
    if (result.boardId) {
      go({ kind: 'board', boardId: result.boardId, projectId: result.projectId || null })
    } else if (result.projectId) {
      go({ kind: 'project', projectId: result.projectId })
    }
  }

  // The latest values for the action runner, which is registered once.
  const actionStateRef = useRef({ settings, go, step })
  useLayoutEffect(() => {
    actionStateRef.current = { settings, go, step }
  }, [settings, go, step])

  const runAction = useCallback(
    (action: KeyboardShortcutAction): void => {
      const { settings: current, go: goTo, step: stepTo } = actionStateRef.current
      switch (action) {
        case 'quickCreate':
          openQuickCreate(null)
          break
        case 'createWorkspace':
          openQuickCreate('workspace')
          break
        case 'createProject':
          openQuickCreate('project')
          break
        case 'createBoard':
          openQuickCreate('board')
          break
        case 'createColumn':
          openQuickCreate('column')
          break
        case 'createTask':
          openQuickCreate('task')
          break
        case 'openSettings':
          openSettings()
          break
        case 'goHome':
          goTo({ kind: 'home' })
          break
        case 'openCalendar':
          goTo({ kind: 'calendar' })
          break
        case 'goBack':
          stepTo(-1)
          break
        case 'goForward':
          stepTo(1)
          break
        case 'toggleSplit':
          setSplit((value) => (value ? null : { kind: 'empty' }))
          break
        case 'toggleSidebar':
          setSidebarHidden((hidden) => !hidden)
          break
        case 'commandPalette':
          openCommandPalette()
          break
        case 'showShortcuts':
          openShortcutsHelp()
          break
        case 'focusFilter':
          window.dispatchEvent(new Event(FOCUS_FILTER_EVENT))
          break
        case 'screenshotArea':
          void takeScreenshot('area')
          break
        case 'screenshotFull':
          void takeScreenshot('full')
          break
        case 'toggleTheme': {
          const currentMode = current.colorMode || current.theme || 'light'
          const colorMode = currentMode === 'light' ? 'dark' : 'light'
          const updatedSettings = { ...current, theme: colorMode, colorMode } as Settings
          document.documentElement.classList.toggle('dark', colorMode === 'dark')
          void window.electron.darkMode.toggle(colorMode === 'dark')
          void window.electron.settings.save(updatedSettings)
          dispatch(setSettings(updatedSettings))
          break
        }
      }
    },
    [dispatch]
  )

  useEffect(() => {
    const handleRun = (event: Event): void => {
      const action = (event as CustomEvent<KeyboardShortcutAction>).detail
      if (action) runAction(action)
    }
    window.addEventListener(RUN_ACTION_EVENT, handleRun)
    return () => window.removeEventListener(RUN_ACTION_EVENT, handleRun)
  }, [runAction])

  useEffect(() => {
    let sequence: string[] = []
    let resetTimer: number | undefined
    let pendingAction: KeyboardShortcutAction | undefined

    const resetSequenceSoon = (action?: KeyboardShortcutAction): void => {
      window.clearTimeout(resetTimer)
      pendingAction = action
      resetTimer = window.setTimeout(() => {
        if (pendingAction) runAction(pendingAction)
        pendingAction = undefined
        sequence = []
      }, 1200)
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.repeat || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      const shortcuts = effectiveKeyboardShortcuts(settings.keyboardShortcuts)
      const eventStroke = shortcutStrokeFromEvent(event)
      if (!eventStroke) return

      if (target?.matches('input, textarea, select') || target?.isContentEditable) {
        // Only single-stroke shortcuts meant for use while typing.
        const typing = boundShortcuts(shortcuts).find(
          (shortcut) =>
            WORKS_WHILE_TYPING.includes(shortcut.action) &&
            shortcut.strokes.length === 1 &&
            shortcut.strokes[0] === eventStroke
        )
        if (typing) {
          event.preventDefault()
          runAction(typing.action)
        }
        return
      }

      // While a dialog is open, only global shortcuts with a modifier apply,
      // so typing single letters there never jumps around the app.
      const dialogOpen = !!document.querySelector('[aria-modal="true"], .aero-window')
      if (dialogOpen && sequence.length === 0 && !/^(Ctrl|Alt|Meta)\+/.test(eventStroke)) return

      const matchingSequence = (
        stroke: string
      ): { next: string[]; matches: ReturnType<typeof shortcutsMatchingPrefix> } => {
        const next = [...sequence, stroke]
        return { next, matches: shortcutsMatchingPrefix(shortcuts, next) }
      }

      let result = matchingSequence(eventStroke)
      if (result.matches.length === 0 && sequence.length > 0) {
        result = matchingSequence(plainStroke(eventStroke))
      }
      if (result.matches.length === 0) {
        window.clearTimeout(resetTimer)
        if (pendingAction) runAction(pendingAction)
        pendingAction = undefined
        sequence = []
        result = matchingSequence(eventStroke)
      }
      if (result.matches.length === 0) return

      event.preventDefault()
      window.clearTimeout(resetTimer)
      pendingAction = undefined
      sequence = result.next
      const exact = result.matches.find((shortcut) => shortcut.strokes.length === sequence.length)
      const hasLongerMatch = result.matches.some(
        (shortcut) => shortcut.strokes.length > sequence.length
      )
      if (hasLongerMatch) {
        if (exact?.action === 'quickCreate') runAction(exact.action)
        resetSequenceSoon(exact?.action === 'quickCreate' ? undefined : exact?.action)
      } else {
        if (exact) runAction(exact.action)
        sequence = []
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.clearTimeout(resetTimer)
    }
  }, [runAction, settings.keyboardShortcuts])

  // ── Breadcrumbs ──
  const workspaceCrumbs = (workspaceId?: string | null): Crumb[] => {
    const chain: Crumb[] = []
    const seen = new Set<string>()
    let workspace = workspaceId ? nav.workspaces.get(workspaceId) : undefined
    while (workspace && !seen.has(workspace.id)) {
      seen.add(workspace.id)
      const id = workspace.id
      chain.unshift({
        key: `workspace:${id}`,
        label: workspace.name,
        icon: (
          <Folder
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: ink(workspace.color, '#4f46e5') }}
          />
        ),
        onClick: () => go({ kind: 'home', workspace: id })
      })
      workspace = workspace.parentWorkspaceId
        ? nav.workspaces.get(workspace.parentWorkspaceId)
        : undefined
    }
    return chain
  }

  const crumbs = useMemo((): Crumb[] => {
    const overview: Crumb = {
      key: 'home',
      label: 'Overview',
      icon: <Home className="w-3.5 h-3.5 shrink-0" />,
      onClick: () => go({ kind: 'home' })
    }
    if (view.kind === 'calendar') {
      return [
        { key: 'calendar', label: 'Calendar', icon: <CalendarDays className="w-3.5 h-3.5" /> }
      ]
    }
    if (view.kind === 'home') {
      if (!view.workspace) return [overview]
      if (view.workspace === 'unassigned') {
        return [overview, { key: 'unassigned', label: 'Projects without a workspace' }]
      }
      return [overview, ...workspaceCrumbs(view.workspace)]
    }
    const project = selectedProjectId ? nav.projects.get(selectedProjectId) : undefined
    const result: Crumb[] = [...workspaceCrumbs(project?.workspaceId)]
    if (!result.length) result.push(overview)
    if (project) {
      const id = project.id
      result.push({
        key: `project:${id}`,
        label: project.name,
        icon: (
          <FolderKanban
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: ink(project.color, '#4f46e5') }}
          />
        ),
        onClick: () => go({ kind: 'project', projectId: id })
      })
    }
    if (view.kind === 'board') {
      const board = nav.boards.get(view.boardId)
      result.push({
        key: `board:${view.boardId}`,
        label: board?.name || 'Board',
        icon: (
          <KanbanSquare
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: ink(board?.color || project?.color, '#4f46e5') }}
          />
        )
      })
    }
    return result
    // workspaceCrumbs only reads nav and go.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, nav, selectedProjectId, go])

  return (
    <div className="win7-theme aero-shell h-screen flex overflow-hidden">
      {!sidebarHidden && (
        <Sidebar
          onSelectProject={handleSelectProject}
          selectedProjectId={selectedProjectId}
          onSelectBoard={handleSelectBoard}
          selectedBoardId={selectedBoardId}
          onGoHome={handleGoHome}
          isHome={isHome}
          onOpenCalendar={handleOpenCalendar}
          isCalendar={showCalendar}
          onSelectWorkspace={(workspaceId) => go({ kind: 'home', workspace: workspaceId })}
          selectedWorkspaceId={homeWorkspace}
          onCollapse={() => setSidebarHidden(true)}
          onDataChange={handleDataChange}
        />
      )}

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <TopBar
          crumbs={crumbs}
          canGoBack={history.index > 0}
          canGoForward={history.index < history.entries.length - 1}
          onBack={() => step(-1)}
          onForward={() => step(1)}
          sidebarHidden={sidebarHidden}
          onShowSidebar={() => setSidebarHidden(false)}
          isSplit={!!split}
          onToggleSplit={toggleSplit}
        />

        <div ref={splitContainerRef} className="flex-1 flex min-w-0 overflow-hidden">
          <main
            className="@container flex-1 min-w-0 overflow-auto"
            style={{ background: 'var(--color-background)' }}
          >
            {view.kind === 'calendar' ? (
              <CalendarView dataVersion={dataVersion} />
            ) : view.kind === 'board' ? (
              <div className="px-6 pt-5 pb-4 h-full">
                <KanbanBoard
                  key={view.boardId}
                  boardId={view.boardId}
                  dataVersion={dataVersion}
                  onGoBack={() =>
                    selectedProjectId
                      ? go({ kind: 'project', projectId: selectedProjectId })
                      : go({ kind: 'home' })
                  }
                  openTaskId={pendingOpenTaskId}
                  onTaskOpenComplete={() => setPendingOpenTaskId(null)}
                />
              </div>
            ) : view.kind === 'project' ? (
              <ProjectView
                key={view.projectId}
                projectId={view.projectId}
                dataVersion={dataVersion}
                onSelectBoard={(boardId) => handleSelectBoard(boardId, view.projectId)}
              />
            ) : (
              <HomeScreen
                onSelectProject={handleSelectProject}
                onSelectBoard={handleHomeSelectBoard}
                dataVersion={dataVersion}
                onDataChange={handleDataChange}
                workspaceFilter={view.workspace || 'all'}
                onWorkspaceFilterChange={(workspace) =>
                  go({ kind: 'home', workspace: workspace === 'all' ? undefined : workspace })
                }
              />
            )}
          </main>
          {split && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize split view"
                title="Drag to resize. Double-click to reset."
                onPointerDown={startSplitResize}
                onDoubleClick={() => setSplitRatio(0.5)}
                className="split-divider relative w-px shrink-0 cursor-col-resize z-10"
                style={{ touchAction: 'none' }}
              />
              <aside
                className="shrink-0 min-w-0 overflow-hidden"
                style={{ width: `${splitRatio * 100}%` }}
              >
                <SplitPane
                  target={split}
                  onChange={setSplit}
                  onClose={() => setSplit(null)}
                  onSwap={mainTarget ? () => void handleSwapPanes() : undefined}
                  dataVersion={dataVersion}
                  searchQuery=""
                />
              </aside>
            </>
          )}
        </div>
      </div>

      <OverlayHost onQuickCreated={handleQuickCreateResult} />
    </div>
  )
}

export default App
