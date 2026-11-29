export interface Project {
  id: string
  name: string
  description?: string
  workspaceId?: string
  tags: string[]
  createdAt: number
  updatedAt: number
  color?: string
  boardIds: string[]
  /** Linked GitHub repository as owner/repo. */
  githubRepo?: string
}

export interface Workspace {
  id: string
  name: string
  color?: string
  parentWorkspaceId?: string
  createdAt: number
}

export interface Board {
  id: string
  name: string
  description?: string
  projectId: string
  columns: Column[]
  connections: Connection[]
  color?: string
  tags: string[]
  createdAt: number
  updatedAt: number
}

export interface Column {
  id: string
  name: string
  boardId: string
  tasks: Task[]
  order: number
  color?: string
  createdAt: number
  updatedAt: number
}

export interface Task {
  id: string
  title: string
  description?: string
  columnId: string
  boardId?: string
  order: number
  color?: string
  tags: Tag[]
  deadline?: number
  status: Status
  notes?: string
  subtasks: Subtask[]
  connectedTaskIds: string[]
  connectedColumnIds: string[]
  /** GitHub issues, pull requests and commits linked to the task. */
  githubLinks?: { kind: 'issue' | 'commit'; repo: string; number?: number; sha?: string }[]
  createdAt: number
  updatedAt: number
}

export interface Subtask {
  id: string
  title: string
  completed: boolean
  taskId: string
  createdAt: number
}

export interface Tag {
  id: string
  name: string
  color: string
}

export interface Status {
  id: string
  name: string
  color: string
  boardId: string
}

export interface Connection {
  id: string
  fromId: string
  toId: string
  type: 'task-to-task' | 'column-to-column'
  points?: { x: number; y: number }[]
}

export interface FirebaseConfig {
  apiKey: string
  authDomain: string
  projectId: string
  storageBucket: string
  messagingSenderId: string
  appId: string
}

export type KeyboardShortcutAction =
  | 'quickCreate'
  | 'createWorkspace'
  | 'createProject'
  | 'createBoard'
  | 'createColumn'
  | 'createTask'
  | 'openSettings'
  | 'goHome'
  | 'openCalendar'
  | 'toggleTheme'
  | 'toggleSplit'
  | 'screenshotArea'
  | 'screenshotFull'
  | 'commandPalette'
  | 'showShortcuts'
  | 'toggleSidebar'
  | 'goBack'
  | 'goForward'
  | 'focusFilter'

export interface KeyboardShortcut {
  action: KeyboardShortcutAction
  strokes: string[]
}

export interface Settings {
  /** @deprecated use colorMode + themeStyle */
  theme?: 'light' | 'dark'
  colorMode?: 'light' | 'dark'
  themeStyle?: 'brutalist' | 'clay'
  firebaseEnabled: boolean
  firebaseConfig?: FirebaseConfig
  syncEnabled: boolean
  fontFamily?: string
  minimizeToTray: boolean
  serverUrl?: string
  serverSyncEnabled?: boolean
  lastServerSyncAt?: number
  keyboardShortcuts?: KeyboardShortcut[]
  /** GitHub personal access token for this device. */
  githubToken?: string
  /** Overview dashboard widgets and their positions (validated on load). */
  dashboardLayout?: unknown[]
}
