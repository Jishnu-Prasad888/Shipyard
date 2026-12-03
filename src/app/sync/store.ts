import { create } from 'zustand'
import { backend, type ManifestEntry } from '@/bridge'
import { useUi, type Settings } from '@/store/ui'
import { useVault } from '@/store/vault'
import { setVaultId, syncVault, vaultId, type SyncFs, type Transport } from './engine'
import { firebaseTransport, serverTransport } from './transports'

/** The open vault, as the sync engine sees it. */
export const vaultFs: SyncFs = {
  manifest: () => backend.call<ManifestEntry[]>({ op: 'manifest' }),
  readText: (path) => backend.call<string>({ op: 'read', path }),
  readBase64: (path) => backend.call<string>({ op: 'readBinary', path }),
  writeText: async (path, content) => void (await backend.call({ op: 'write', path, content })),
  writeBase64: async (path, data) => void (await backend.call({ op: 'writeBinary', path, data })),
  remove: async (path) => void (await backend.call({ op: 'delete', path })),
  readState: async (path) => {
    try {
      return await backend.call<string>({ op: 'read', path })
    } catch {
      return null
    }
  },
  writeState: async (path, content) => void (await backend.call({ op: 'write', path, content }))
}

export async function makeTransport(settings: Settings['sync']): Promise<Transport | null> {
  const id = await vaultId(vaultFs)
  if (settings.mode === 'server' && settings.serverUrl)
    return serverTransport(settings.serverUrl, settings.serverToken, id)
  if (settings.mode === 'firebase' && settings.firebase?.projectId)
    return firebaseTransport(settings.firebase, id)
  return null
}

interface SyncState {
  status: 'off' | 'idle' | 'syncing' | 'ok' | 'error'
  message: string | null
  lastSync: number | null
  run(): Promise<void>
  test(settings: Settings['sync']): Promise<string>
  getVaultId(): Promise<string>
  setVaultId(id: string): Promise<void>
}

export const useSync = create<SyncState>((set, get) => ({
  status: 'off',
  message: null,
  lastSync: null,

  async run() {
    const { settings } = useUi.getState()
    if (settings.sync.mode === 'off') return set({ status: 'off', message: null })
    if (get().status === 'syncing') return
    if (useVault.getState().source?.active?.kind !== 'local')
      return set({ status: 'error', message: 'Sync works on vaults opened from this computer.' })
    set({ status: 'syncing', message: null })
    try {
      const transport = await makeTransport(settings.sync)
      if (!transport)
        return set({ status: 'error', message: 'Sync is not set up. Finish it in Settings.' })
      const r = await syncVault(vaultFs, transport)
      await useVault.getState().refresh()
      const parts = []
      if (r.pulled) parts.push(`${r.pulled} received`)
      if (r.pushed) parts.push(`${r.pushed} sent`)
      if (r.deleted) parts.push(`${r.deleted} deleted`)
      set({ status: 'ok', lastSync: Date.now(), message: parts.join(', ') || 'Up to date' })
      if (r.conflicts.length)
        useUi
          .getState()
          .toast(
            `${r.conflicts.length} file${r.conflicts.length === 1 ? ' was' : 's were'} changed on two devices. The other version is saved as a “conflict” copy.`
          )
      if (r.skipped.length)
        useUi
          .getState()
          .toast(
            `${r.skipped.length} large file${r.skipped.length === 1 ? ' was' : 's were'} not synced.`
          )
    } catch (e) {
      set({ status: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  },

  async test(settings) {
    const transport = await makeTransport(settings)
    if (!transport) throw new Error('Fill in the connection details first.')
    await transport.test()
    return 'Connected.'
  },

  getVaultId: () => vaultId(vaultFs),
  setVaultId: (id) => setVaultId(vaultFs, id)
}))

let timer: ReturnType<typeof setInterval> | null = null

/** Starts or stops automatic sync to match the settings. */
export function scheduleSync() {
  if (timer) clearInterval(timer)
  timer = null
  const { sync } = useUi.getState().settings
  if (sync.mode === 'off') {
    useSync.setState({ status: 'off', message: null })
    return
  }
  if (useSync.getState().status === 'off') useSync.setState({ status: 'idle' })
  const every = sync.every ?? 5
  if (every > 0) timer = setInterval(() => useSync.getState().run(), every * 60_000)
  // Sync once soon after opening.
  setTimeout(() => useSync.getState().run(), 1500)
}
