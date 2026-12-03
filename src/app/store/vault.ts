import { create } from 'zustand'
import { backend, type SourceStatus } from '@/bridge'
import { parseCanvas, serializeCanvas } from '@/lib/canvas'
import { basename, dirname, extname, joinPath, stem } from '@/lib/links'
import { buildIndex, type FileEntry, type VaultIndex } from '@/lib/vaultIndex'

/** Files read into memory and indexed. Everything else is read on demand. */
export const isIndexed = (path: string) => ['md', 'canvas'].includes(extname(path))

type Status = 'starting' | 'none' | 'loading' | 'ready' | 'error'

interface VaultState {
  status: Status
  source: SourceStatus | null
  error: string | null
  entries: FileEntry[]
  contents: Map<string, string>
  index: VaultIndex
  /** Bumped on every change, for views that cache derived data. */
  version: number

  start(): Promise<void>
  load(): Promise<void>
  refresh(paths?: string[]): Promise<void>
  read(path: string): Promise<string>
  write(path: string, content: string): Promise<void>
  /** Creates a file, adding " 2", " 3"… to the name if it is taken. */
  create(path: string, content: string): Promise<string>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<string>
  remove(path: string): Promise<void>
  exists(path: string): boolean
}

const empty = buildIndex([], new Map())
const CONCURRENCY = 12

async function readAll(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  let i = 0
  const worker = async () => {
    while (i < paths.length) {
      const p = paths[i++]
      try {
        out.set(p, await backend.call<string>({ op: 'read', path: p }))
      } catch (e) {
        console.warn('could not read', p, e)
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  return out
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const useVault = create<VaultState>((set, get) => {
  const commit = (entries: FileEntry[], contents: Map<string, string>) =>
    set((s) => ({
      entries,
      contents,
      index: buildIndex(entries, contents),
      version: s.version + 1
    }))

  const upsertEntry = (entries: FileEntry[], e: FileEntry) => {
    const next = entries.filter((x) => x.path !== e.path)
    // Make sure parent folders are listed.
    const parts = e.path.split('/')
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/')
      if (!next.some((x) => x.path === dir))
        next.push({ path: dir, kind: 'dir', size: 0, mtime: Date.now() })
    }
    next.push(e)
    return next.sort((a, b) => a.path.localeCompare(b.path))
  }

  return {
    status: 'starting',
    source: null,
    error: null,
    entries: [],
    contents: new Map(),
    index: empty,
    version: 0,

    async start() {
      try {
        const source = await backend.status()
        set({ source })
        if (source.active && source.reachable) await get().load()
        else
          set({
            status: source.active && source.error ? 'error' : 'none',
            error: source.error
          })
      } catch (e) {
        set({ status: 'error', error: String(e) })
      }
    },

    async load() {
      set({ status: 'loading', error: null })
      try {
        const entries = await backend.call<FileEntry[]>({ op: 'list' })
        const contents = await readAll(
          entries.filter((e) => e.kind === 'file' && isIndexed(e.path)).map((e) => e.path)
        )
        const source = await backend.status()
        set({ source, status: 'ready' })
        commit(entries, contents)
      } catch (e) {
        set({ status: 'error', error: String(e) })
      }
    },

    async refresh(paths) {
      if (get().status !== 'ready') return
      const before = new Map(get().entries.map((e) => [e.path, e]))
      let entries: FileEntry[]
      try {
        entries = await backend.call<FileEntry[]>({ op: 'list' })
      } catch {
        return
      }
      const wanted = new Set(paths ?? [])
      const toRead = entries
        .filter((e) => e.kind === 'file' && isIndexed(e.path))
        .filter((e) => {
          const old = before.get(e.path)
          return !old || old.mtime !== e.mtime || old.size !== e.size || wanted.has(e.path)
        })
        .map((e) => e.path)
      const fresh = await readAll(toRead)
      const contents = new Map<string, string>()
      for (const e of entries) {
        if (e.kind !== 'file' || !isIndexed(e.path)) continue
        const v = fresh.get(e.path) ?? get().contents.get(e.path)
        if (v !== undefined) contents.set(e.path, v)
      }
      const same =
        entries.length === get().entries.length &&
        toRead.every((p) => fresh.get(p) === get().contents.get(p)) &&
        entries.every((e) => before.has(e.path))
      if (same) {
        set({ entries })
        return
      }
      commit(entries, contents)
    },

    async read(path) {
      const cached = get().contents.get(path)
      if (cached !== undefined) return cached
      return backend.call<string>({ op: 'read', path })
    },

    async write(path, content) {
      if (get().contents.get(path) === content && get().exists(path)) return
      const entry = await backend.call<FileEntry>({ op: 'write', path, content })
      const contents = new Map(get().contents)
      if (isIndexed(path)) contents.set(path, content)
      commit(upsertEntry(get().entries, entry), contents)
    },

    async create(path, content) {
      const ext = extname(path)
      const base = ext ? path.slice(0, -(ext.length + 1)) : path
      let candidate = path
      for (let n = 2; get().exists(candidate); n++)
        candidate = `${base} ${n}${ext ? '.' + ext : ''}`
      await get().write(candidate, content)
      return candidate
    },

    async mkdir(path) {
      const entry = await backend.call<FileEntry>({ op: 'mkdir', path })
      commit(upsertEntry(get().entries, entry), get().contents)
    },

    async rename(from, to) {
      if (from === to) return to
      await backend.call({ op: 'rename', from, to })
      const movePath = (p: string) =>
        p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p

      // Update links in other files, as Obsidian does.
      const updates = new Map<string, string>()
      const renamed = get()
        .entries.filter(
          (e) => e.kind === 'file' && (e.path === from || e.path.startsWith(from + '/'))
        )
        .map((e) => [e.path, movePath(e.path)] as const)
      for (const [path, text] of get().contents) {
        let next = text
        for (const [oldP, newP] of renamed) {
          if (extname(path) === 'canvas') {
            if (next.includes(oldP)) {
              const data = parseCanvas(next)
              let changed = false
              for (const n of data.nodes)
                if (n.type === 'file' && n.file === oldP) {
                  n.file = newP
                  changed = true
                }
              if (changed) next = serializeCanvas(data)
            }
          } else if (extname(oldP) === 'md') {
            const oldName = stem(oldP)
            const newName = stem(newP)
            if (oldName !== newName) {
              const re = new RegExp(`\\[\\[${escapeRe(oldName)}(?=[\\]|#])`, 'g')
              next = next.replace(re, `[[${newName}`)
            }
            const oldFull = oldP.replace(/\.md$/, '')
            if (next.includes(`[[${oldFull}`))
              next = next.split(`[[${oldFull}`).join(`[[${newP.replace(/\.md$/, '')}`)
          }
        }
        if (next !== text) updates.set(movePath(path), next)
      }

      const entries = get()
        .entries.map((e) => ({ ...e, path: movePath(e.path) }))
        .sort((a, b) => a.path.localeCompare(b.path))
      const contents = new Map<string, string>()
      for (const [p, c] of get().contents) contents.set(movePath(p), c)
      commit(entries, contents)
      for (const [p, c] of updates) await get().write(p, c)
      return to
    },

    async remove(path) {
      await backend.call({ op: 'delete', path })
      const gone = (p: string) => p === path || p.startsWith(path + '/')
      const contents = new Map([...get().contents].filter(([p]) => !gone(p)))
      commit(
        get().entries.filter((e) => !gone(e.path)),
        contents
      )
    },

    exists(path) {
      const lower = path.toLowerCase()
      return get().entries.some((e) => e.path.toLowerCase() === lower)
    }
  }
})

/** A file name that is safe on every platform. */
export function safeName(name: string): string {
  return (
    name
      .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || 'Untitled'
  )
}

export const newNotePath = (folder: string, title: string) =>
  joinPath(folder, `${safeName(title)}.md`)

export { basename, dirname }
