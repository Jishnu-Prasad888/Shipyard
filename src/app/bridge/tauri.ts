import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import type { Backend, CodeEntry, ShareStatus, SourceDescriptor, SourceStatus } from './types'

export const tauriBackend: Backend = {
  native: true,
  call: (op) => invoke('vault_call', { op }),
  status: () => invoke<SourceStatus>('source_status'),
  pickFolder: async () => {
    const selected = await openDialog({ directory: true, multiple: false })
    return typeof selected === 'string' ? selected : null
  },
  openLocal: (path) => invoke<SourceDescriptor>('source_open_local', { path }),
  openRemote: (address, token) =>
    invoke<SourceDescriptor>('source_open_remote', { address, token }),
  close: () => invoke('source_close'),
  forget: (descriptor) => invoke('source_forget', { descriptor }),
  shareStatus: () => invoke<ShareStatus>('share_status'),
  shareStart: (args) => invoke<ShareStatus>('share_start', { args }),
  shareStop: () => invoke<ShareStatus>('share_stop'),
  settingsGet: () => invoke('settings_get'),
  settingsSave: (settings) => invoke('settings_save', { settings }),
  codeList: (root) => invoke<CodeEntry[]>('code_list', { root }),
  codeRead: (root, path) => invoke<string>('code_read', { root, path }),
  fetchText: (url) => invoke<string>('fetch_text', { url }),
  openExternal: (target) => invoke('open_external', { target }),
  onChanged: (cb) => {
    let stop: (() => void) | null = null
    let cancelled = false
    listen<string[]>('vault-changed', (e) => cb(e.payload)).then((un) => {
      if (cancelled) un()
      else stop = un
    })
    return () => {
      cancelled = true
      stop?.()
    }
  }
}
