export type Permission = 'read' | 'plan' | 'edit' | 'full'

export const PERMISSIONS: { id: Permission; label: string; desc: string }[] = [
  {
    id: 'read',
    label: 'Read only',
    desc: 'Read and search files, use the canvas tools. No file edits, no commands.'
  },
  { id: 'plan', label: 'Plan only', desc: 'Explore and propose plans; no changes.' },
  {
    id: 'edit',
    label: 'Can edit files',
    desc: 'May edit and create files in the allowed folders (no shell commands).'
  },
  {
    id: 'full',
    label: 'Full access',
    desc: 'Edits and shell commands without asking. Only for folders you trust.'
  }
]

export interface AgentDef {
  id: string
  name: string
  enabled: boolean
  command: string
  /** One argument per line. */
  args: string
  resumeArgs: string
  output: 'text' | 'claude-json'
  icon: string
  emoji: string
  color: string
  dirArg: string
  permissionArgs: Record<Permission, string>
}

export interface CanvasAccess {
  cwd?: string
  dirs?: string[]
  includeVault?: boolean
  permission?: Permission
}

export interface CardChatState {
  agent: string
  session?: string
  status: 'waiting-user' | 'agent-working' | 'resolved' | 'error'
  updated: string
}

export interface ShipyardSettings {
  // Projects
  projectsFolder: string
  defaultDomain: string
  githubToken: string
  /** Open Kanban board files in Shipyard's board view. */
  boardView: 'auto' | 'always' | 'never'
  // Agents (from Agent Canvas)
  defaultAgent: string
  agents: AgentDef[]
  userName: string
  threadsFolder: string
  decisionsFolder: string
  notesFolder: string
  sendMode: 'button' | 'connect'
  chatMode: 'card' | 'note'
  cardChats: Record<string, CardChatState>
  hideThreads: 'none' | 'resolved' | 'all'
  autoColor: boolean
  decorate: boolean
  mcpEnabled: boolean
  mcpPort: number
  mcpToken: string
  defaultCwd: string
  defaultPermission: Permission
  defaultIncludeVault: boolean
  canvasConfig: Record<string, CanvasAccess>
  timeoutMinutes: number
  extraPath: string
  maxContextChars: number
  /** Set once settings from the Agent Canvas plugin have been brought over. */
  importedAgentCanvas: boolean
}

export const MCP_NAME = 'shipyard'

export const DEFAULT_AGENTS: AgentDef[] = [
  {
    id: 'claude',
    name: 'Claude',
    enabled: true,
    command: 'claude',
    args: [
      '-p',
      '--output-format',
      'json',
      '--mcp-config',
      '{mcpConfig}',
      '--allowedTools',
      `mcp__${MCP_NAME}`,
      '--append-system-prompt',
      '{systemPrompt}'
    ].join('\n'),
    resumeArgs: ['--resume', '{session}'].join('\n'),
    output: 'claude-json',
    icon: 'claude',
    emoji: '🦀',
    dirArg: '--add-dir',
    permissionArgs: {
      read: '',
      plan: '--permission-mode\nplan',
      edit: '--permission-mode\nacceptEdits',
      full: '--dangerously-skip-permissions'
    },
    color: '2'
  },
  {
    id: 'codex',
    name: 'Codex',
    enabled: true,
    command: 'codex',
    args: ['exec', '--skip-git-repo-check', '-'].join('\n'),
    resumeArgs: '',
    output: 'text',
    icon: 'codex',
    emoji: '🤖',
    dirArg: '--add-dir',
    permissionArgs: {
      read: '--sandbox\nread-only',
      plan: '--sandbox\nread-only',
      edit: '--sandbox\nworkspace-write',
      full: '--dangerously-bypass-approvals-and-sandbox'
    },
    color: ''
  },
  {
    id: 'gemini',
    name: 'Gemini',
    enabled: true,
    command: 'gemini',
    args: ['-p', '{prompt}'].join('\n'),
    resumeArgs: '',
    output: 'text',
    icon: 'gemini',
    emoji: '✨',
    dirArg: '--include-directories',
    permissionArgs: {
      read: '',
      plan: '',
      edit: '--approval-mode\nauto_edit',
      full: '--approval-mode\nyolo'
    },
    color: '5'
  }
]

export function emptyPermissionArgs(): Record<Permission, string> {
  return { read: '', plan: '', edit: '', full: '' }
}

export function randomToken(): string {
  const a = new Uint8Array(24)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function defaultSettings(): ShipyardSettings {
  return {
    projectsFolder: 'Projects',
    defaultDomain: 'software',
    githubToken: '',
    boardView: 'auto',
    defaultAgent: 'claude',
    agents: DEFAULT_AGENTS.map((a) => ({ ...a, permissionArgs: { ...a.permissionArgs } })),
    userName: 'You',
    threadsFolder: 'Shipyard/Threads',
    decisionsFolder: 'Shipyard/Decisions',
    notesFolder: 'Shipyard/Notes',
    sendMode: 'button',
    chatMode: 'card',
    cardChats: {},
    hideThreads: 'none',
    autoColor: true,
    decorate: true,
    mcpEnabled: true,
    mcpPort: 27183,
    mcpToken: randomToken(),
    defaultCwd: '',
    defaultPermission: 'read',
    defaultIncludeVault: true,
    canvasConfig: {},
    timeoutMinutes: 15,
    extraPath: '',
    maxContextChars: 6000,
    importedAgentCanvas: false
  }
}

/** Brings settings over from the Agent Canvas plugin, keeping its folders and history. */
export function importAgentCanvas(s: ShipyardSettings, old: Record<string, any>): ShipyardSettings {
  const keep = [
    'defaultAgent',
    'userName',
    'threadsFolder',
    'decisionsFolder',
    'notesFolder',
    'sendMode',
    'chatMode',
    'hideThreads',
    'autoColor',
    'decorate',
    'mcpEnabled',
    'mcpPort',
    'mcpToken',
    'defaultCwd',
    'defaultPermission',
    'defaultIncludeVault',
    'timeoutMinutes',
    'extraPath',
    'maxContextChars'
  ] as const
  const next: ShipyardSettings = { ...s }
  for (const k of keep) if (old[k] !== undefined) (next as any)[k] = old[k]
  next.cardChats = { ...(old.cardChats ?? {}), ...s.cardChats }
  next.canvasConfig = { ...(old.canvasConfig ?? {}), ...s.canvasConfig }
  if (Array.isArray(old.agents) && old.agents.length) {
    next.agents = old.agents.map((a: AgentDef) => ({
      ...a,
      // The MCP server is now called "shipyard".
      args: String(a.args ?? '').replace(/mcp__agent-canvas\b/g, `mcp__${MCP_NAME}`),
      permissionArgs: a.permissionArgs ?? emptyPermissionArgs()
    }))
  }
  next.importedAgentCanvas = true
  return next
}
