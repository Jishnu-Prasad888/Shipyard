/**
 * An in-memory vault for running the interface in a plain browser (preview
 * and screenshots). Nothing is saved.
 */

import type { FileEntry } from '@/lib/vaultIndex'
import { demoVault } from './demo'
import type { Backend, ShareStatus, SourceDescriptor, VaultOp } from './types'

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function memoryBackend(seed: Record<string, string> = demoVault()): Backend {
  const files = new Map<string, { content: string; mtime: number }>()
  const dirs = new Set<string>()
  const addDirs = (path: string) => {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }
  for (const [p, c] of Object.entries(seed)) {
    files.set(p, { content: c, mtime: Date.now() })
    addDirs(p)
  }
  const listeners = new Set<(paths: string[]) => void>()
  let open = true
  const settings: Record<string, unknown> = { theme: 'system' }
  const entry = (path: string): FileEntry => {
    const f = files.get(path)
    return f
      ? { path, kind: 'file', size: f.content.length, mtime: f.mtime }
      : { path, kind: 'dir', size: 0, mtime: 0 }
  }
  const check = (p: string) => {
    if (!p || p.startsWith('/') || p.split('/').some((x) => !x || x === '.' || x === '..'))
      throw new Error(`invalid path: ${JSON.stringify(p)}`)
  }
  const share: ShareStatus = {
    running: false,
    canShare: false,
    port: 7420,
    host: '0.0.0.0',
    token: '',
    readOnly: false,
    address: null,
    error: 'Sharing needs the desktop app.'
  }
  const descriptor: SourceDescriptor = {
    kind: 'local',
    path: '/demo/Example vault',
    label: 'Example vault'
  }

  return {
    native: false,
    async call<T>(op: VaultOp): Promise<T> {
      const out = (v: unknown) => v as T
      switch (op.op) {
        case 'info':
          return out({ name: 'Example vault' })
        case 'list':
          return out(
            [...[...dirs].map(entry), ...[...files.keys()].map(entry)].sort((a, b) =>
              a.path.localeCompare(b.path)
            )
          )
        case 'manifest':
          return out(
            await Promise.all(
              [...files].map(async ([path, f]) => ({
                path,
                size: f.content.length,
                mtime: f.mtime,
                hash: await sha256(f.content)
              }))
            )
          )
        case 'read':
        case 'readBinary': {
          const f = files.get(op.path)
          if (!f) throw new Error(`file error: ${op.path} not found`)
          return out(op.op === 'read' ? f.content : btoa(f.content))
        }
        case 'write':
        case 'writeBinary':
          check(op.path)
          files.set(op.path, {
            content: op.op === 'write' ? op.content : atob(op.data),
            mtime: Date.now()
          })
          addDirs(op.path)
          return out(entry(op.path))
        case 'mkdir':
          check(op.path)
          dirs.add(op.path)
          addDirs(op.path)
          return out(entry(op.path))
        case 'rename': {
          check(op.to)
          if (files.has(op.to)) throw new Error(`${op.to} already exists`)
          for (const [p, f] of [...files]) {
            if (p === op.from || p.startsWith(op.from + '/')) {
              files.delete(p)
              const np = op.to + p.slice(op.from.length)
              files.set(np, f)
              addDirs(np)
            }
          }
          for (const d of [...dirs])
            if (d === op.from || d.startsWith(op.from + '/')) {
              dirs.delete(d)
              dirs.add(op.to + d.slice(op.from.length))
            }
          addDirs(op.to)
          return out(entry(op.to))
        }
        case 'delete': {
          let hit = false
          for (const p of [...files.keys()])
            if (p === op.path || p.startsWith(op.path + '/')) {
              files.delete(p)
              hit = true
            }
          for (const d of [...dirs])
            if (d === op.path || d.startsWith(op.path + '/')) {
              dirs.delete(d)
              hit = true
            }
          return out(hit)
        }
      }
    },
    status: async () => ({
      active: open ? descriptor : null,
      reachable: open,
      error: null,
      recent: [descriptor],
      portable: false
    }),
    pickFolder: async () => '/demo/Example vault',
    openLocal: async () => {
      open = true
      return descriptor
    },
    openRemote: async () => {
      throw new Error('Connecting to a shared vault needs the desktop app.')
    },
    close: async () => {
      open = false
    },
    forget: async () => {},
    shareStatus: async () => share,
    shareStart: async () => share,
    shareStop: async () => share,
    settingsGet: async () => ({ ...settings }),
    settingsSave: async (s) => Object.assign(settings, s),
    codeList: async () => {
      throw new Error('Reading code folders needs the desktop app.')
    },
    codeRead: async () => {
      throw new Error('Reading code folders needs the desktop app.')
    },
    fetchText: async () => {
      throw new Error('Importing Google Docs needs the desktop app.')
    },
    openExternal: async (target) => {
      window.open(target, '_blank', 'noopener')
    },
    onChanged: (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    }
  }
}
