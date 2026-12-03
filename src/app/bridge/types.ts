export type SourceDescriptor =
  | { kind: 'local'; path: string; label?: string }
  | { kind: 'remote'; address: string; token: string; label?: string }

export interface SourceStatus {
  active: SourceDescriptor | null
  reachable: boolean
  error: string | null
  recent: SourceDescriptor[]
  portable: boolean
}

export interface ShareStatus {
  running: boolean
  canShare: boolean
  port: number
  host: string
  token: string
  readOnly: boolean
  address: string | null
  error: string | null
}

export interface ManifestEntry {
  path: string
  size: number
  mtime: number
  hash: string
}

export type VaultOp =
  | { op: 'info' }
  | { op: 'list' }
  | { op: 'manifest' }
  | { op: 'read'; path: string }
  | { op: 'readBinary'; path: string }
  | { op: 'write'; path: string; content: string }
  | { op: 'writeBinary'; path: string; data: string }
  | { op: 'mkdir'; path: string }
  | { op: 'rename'; from: string; to: string }
  | { op: 'delete'; path: string }

export interface CodeEntry {
  path: string
  kind: 'file' | 'dir'
  size: number
}

export interface Backend {
  /** True in the desktop app; false for the in-browser demo. */
  native: boolean
  call<T = unknown>(op: VaultOp): Promise<T>
  status(): Promise<SourceStatus>
  pickFolder(): Promise<string | null>
  openLocal(path: string): Promise<SourceDescriptor>
  openRemote(address: string, token: string): Promise<SourceDescriptor>
  close(): Promise<void>
  forget(d: SourceDescriptor): Promise<void>
  shareStatus(): Promise<ShareStatus>
  shareStart(args: { port?: number; token?: string; readOnly?: boolean }): Promise<ShareStatus>
  shareStop(): Promise<ShareStatus>
  settingsGet(): Promise<Record<string, unknown>>
  settingsSave(s: Record<string, unknown>): Promise<Record<string, unknown>>
  codeList(root: string): Promise<CodeEntry[]>
  codeRead(root: string, path: string): Promise<string>
  fetchText(url: string): Promise<string>
  openExternal(target: string): Promise<void>
  /** Called with vault-relative paths that changed on disk. */
  onChanged(cb: (paths: string[]) => void): () => void
}
