/**
 * File sync for a vault, shared by the Firebase and server backends.
 *
 * Each device remembers, per backend, the hash every file had at its last
 * sync (the "base") and a cursor into the backend's change feed. A sync:
 *
 *   1. pulls remote changes since the cursor and applies those the device
 *      has not also changed. When both sides changed a file, the local
 *      file stays and the remote version is saved next to it as
 *      "Name (conflict 2026-12-03 1712).md", so nothing is lost;
 *   2. pushes local files whose hash differs from the base, and deletions;
 *   3. saves the new base and cursor in `.shipyard/sync.json`.
 *
 * Deletions on either side move files to the vault's `.trash` folder.
 */

import { CODE_EXT } from '@/components/FileIcon'
import { extname } from '@/lib/links'
import type { ManifestEntry } from '@/bridge/types'

export interface RemoteChange {
  path: string
  hash: string
  deleted: boolean
  content?: string
  encoding?: 'utf8' | 'base64'
}

export interface Transport {
  /** Identifies the backend, so switching backends starts a fresh base. */
  id: string
  /** Largest file the backend accepts, in bytes. */
  maxFileSize: number
  pull(since: string | null): Promise<{ changes: RemoteChange[]; cursor: string | null }>
  push(changes: RemoteChange[]): Promise<void>
  test(): Promise<void>
}

export interface SyncFs {
  manifest(): Promise<ManifestEntry[]>
  readText(path: string): Promise<string>
  readBase64(path: string): Promise<string>
  writeText(path: string, content: string): Promise<void>
  writeBase64(path: string, data: string): Promise<void>
  remove(path: string): Promise<void>
  /** Reads a small state file, or null when it does not exist. */
  readState(path: string): Promise<string | null>
  writeState(path: string, content: string): Promise<void>
}

export interface SyncResult {
  pulled: number
  pushed: number
  deleted: number
  conflicts: string[]
  skipped: string[]
}

interface BackendState {
  cursor: string | null
  base: Record<string, string>
}

interface StateFile {
  vaultId?: string
  backends: Record<string, BackendState>
}

export const STATE_PATH = '.shipyard/sync.json'
export const VAULT_FILE = '.shipyard/vault.json'

export const isTextPath = (path: string) => {
  const ext = extname(path)
  return ext === 'md' || ext === 'canvas' || CODE_EXT.has(ext)
}

export function conflictPath(path: string, when = new Date()): string {
  const stamp = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')} ${String(when.getHours()).padStart(2, '0')}${String(when.getMinutes()).padStart(2, '0')}`
  const slash = path.lastIndexOf('/')
  const dir = slash >= 0 ? path.slice(0, slash + 1) : ''
  const name = path.slice(slash + 1)
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  return `${dir}${base} (conflict ${stamp})${ext}`
}

async function loadState(fs: SyncFs): Promise<StateFile> {
  try {
    const raw = await fs.readState(STATE_PATH)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && parsed.backends) return parsed
    }
  } catch {
    /* start over */
  }
  return { backends: {} }
}

/** The id that ties copies of one vault together across devices. */
export async function vaultId(fs: SyncFs): Promise<string> {
  try {
    const raw = await fs.readState(VAULT_FILE)
    const id = raw ? JSON.parse(raw).id : null
    if (typeof id === 'string' && id) return id
  } catch {
    /* create one */
  }
  const id = crypto.randomUUID()
  await fs.writeState(VAULT_FILE, JSON.stringify({ id }, null, 2))
  return id
}

export async function setVaultId(fs: SyncFs, id: string) {
  await fs.writeState(VAULT_FILE, JSON.stringify({ id: id.trim() }, null, 2))
  // A different vault id means a different change feed: forget old bases.
  await fs.writeState(STATE_PATH, JSON.stringify({ backends: {} }, null, 2))
}

export async function syncVault(
  fs: SyncFs,
  transport: Transport,
  now = new Date()
): Promise<SyncResult> {
  const state = await loadState(fs)
  const st: BackendState = state.backends[transport.id] ?? { cursor: null, base: {} }
  const base = { ...st.base }
  const result: SyncResult = { pulled: 0, pushed: 0, deleted: 0, conflicts: [], skipped: [] }

  const toMap = (m: ManifestEntry[]) => new Map(m.map((e) => [e.path, e]))
  let local = toMap(await fs.manifest())

  // ── 1. Pull ──
  const { changes, cursor } = await transport.pull(st.cursor)
  const latest = new Map<string, RemoteChange>()
  for (const c of changes) latest.set(c.path, c)

  for (const remote of latest.values()) {
    const mine = local.get(remote.path)?.hash
    const before = base[remote.path]
    if (remote.deleted) {
      if (mine === undefined) delete base[remote.path]
      else if (mine === before) {
        await fs.remove(remote.path)
        delete base[remote.path]
        result.deleted++
      }
      // Changed here since the last sync: keep it; it is pushed below.
      continue
    }
    if (mine === remote.hash) {
      base[remote.path] = remote.hash
      continue
    }
    if (remote.content === undefined) continue
    const write = (p: string) =>
      remote.encoding === 'base64'
        ? fs.writeBase64(p, remote.content!)
        : fs.writeText(p, remote.content!)
    const changedHere = mine !== undefined && mine !== before
    if (changedHere) {
      const copy = conflictPath(remote.path, now)
      await write(copy)
      result.conflicts.push(copy)
    } else {
      await write(remote.path)
      base[remote.path] = remote.hash
      result.pulled++
    }
  }

  // ── 2. Push ──
  local = toMap(await fs.manifest())
  const outgoing: RemoteChange[] = []
  for (const entry of local.values()) {
    if (base[entry.path] === entry.hash) continue
    if (entry.size > transport.maxFileSize) {
      result.skipped.push(entry.path)
      continue
    }
    const text = isTextPath(entry.path)
    outgoing.push({
      path: entry.path,
      hash: entry.hash,
      deleted: false,
      encoding: text ? 'utf8' : 'base64',
      content: text ? await fs.readText(entry.path) : await fs.readBase64(entry.path)
    })
  }
  for (const path of Object.keys(base)) {
    if (!local.has(path)) outgoing.push({ path, hash: '', deleted: true })
  }
  for (let i = 0; i < outgoing.length; i += 50) await transport.push(outgoing.slice(i, i + 50))
  for (const c of outgoing) {
    if (c.deleted) delete base[c.path]
    else base[c.path] = c.hash
  }
  result.pushed = outgoing.length

  state.backends[transport.id] = { cursor, base }
  await fs.writeState(STATE_PATH, JSON.stringify(state, null, 2))
  return result
}
