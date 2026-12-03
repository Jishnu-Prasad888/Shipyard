import { describe, expect, it } from 'vitest'
import { conflictPath, syncVault, type RemoteChange, type SyncFs, type Transport } from './engine'

async function sha(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** A device: a map of files plus hidden state files. */
function device(files: Record<string, string> = {}) {
  const f = new Map(Object.entries(files))
  const state = new Map<string, string>()
  const fs: SyncFs = {
    manifest: async () =>
      Promise.all(
        [...f].map(async ([path, c]) => ({ path, size: c.length, mtime: 0, hash: await sha(c) }))
      ),
    readText: async (p) => f.get(p)!,
    readBase64: async (p) => btoa(f.get(p)!),
    writeText: async (p, c) => void f.set(p, c),
    writeBase64: async (p, d) => void f.set(p, atob(d)),
    remove: async (p) => void f.delete(p),
    readState: async (p) => state.get(p) ?? null,
    writeState: async (p, c) => void state.set(p, c)
  }
  return { files: f, fs }
}

/** A server keeping a change feed with sequence numbers. */
function server(): Transport & { log: (RemoteChange & { seq: number })[] } {
  const log: (RemoteChange & { seq: number })[] = []
  return {
    id: 'test',
    maxFileSize: 1000,
    log,
    async pull(since) {
      const from = Number(since ?? 0)
      const changes = log.filter((c) => c.seq > from)
      return { changes, cursor: String(log.length ? log[log.length - 1].seq : from) }
    },
    async push(changes) {
      for (const c of changes) log.push({ ...c, seq: log.length + 1 })
    },
    test: () => Promise.resolve()
  }
}

describe('vault sync', () => {
  it('copies new files both ways', async () => {
    const s = server()
    const a = device({ 'A.md': 'from a' })
    const b = device({ 'B.md': 'from b' })
    await syncVault(a.fs, s)
    await syncVault(b.fs, s)
    await syncVault(a.fs, s)
    expect([...a.files.keys()].sort()).toEqual(['A.md', 'B.md'])
    expect([...b.files.keys()].sort()).toEqual(['A.md', 'B.md'])
    // Nothing left to send once both are in step.
    const again = await syncVault(a.fs, s)
    expect(again.pushed).toBe(0)
  })

  it('applies edits and deletions made on one device', async () => {
    const s = server()
    const a = device({ 'Note.md': 'v1', 'Old.md': 'x' })
    const b = device()
    await syncVault(a.fs, s)
    await syncVault(b.fs, s)
    b.files.set('Note.md', 'v2')
    b.files.delete('Old.md')
    await syncVault(b.fs, s)
    const r = await syncVault(a.fs, s)
    expect(a.files.get('Note.md')).toBe('v2')
    expect(a.files.has('Old.md')).toBe(false)
    expect(r).toMatchObject({ pulled: 1, deleted: 1, conflicts: [] })
  })

  it('keeps both versions when a file changed on two devices', async () => {
    const s = server()
    const a = device({ 'Plan.md': 'base' })
    const b = device()
    await syncVault(a.fs, s)
    await syncVault(b.fs, s)
    a.files.set('Plan.md', 'edited on a')
    b.files.set('Plan.md', 'edited on b')
    await syncVault(a.fs, s)
    const when = new Date(2026, 11, 3, 17, 12)
    const r = await syncVault(b.fs, s, when)
    expect(r.conflicts).toEqual(['Plan (conflict 2026-12-03 1712).md'])
    expect(b.files.get('Plan.md')).toBe('edited on b')
    expect(b.files.get('Plan (conflict 2026-12-03 1712).md')).toBe('edited on a')
    // a then receives b's version and the conflict copy.
    await syncVault(a.fs, s)
    expect(a.files.get('Plan.md')).toBe('edited on b')
    expect(a.files.has('Plan (conflict 2026-12-03 1712).md')).toBe(true)
  })

  it('does not delete a file that was edited locally', async () => {
    const s = server()
    const a = device({ 'Keep.md': 'v1' })
    const b = device()
    await syncVault(a.fs, s)
    await syncVault(b.fs, s)
    b.files.delete('Keep.md')
    await syncVault(b.fs, s)
    a.files.set('Keep.md', 'v2')
    await syncVault(a.fs, s)
    expect(a.files.get('Keep.md')).toBe('v2')
    await syncVault(b.fs, s)
    expect(b.files.get('Keep.md')).toBe('v2')
  })

  it('skips files larger than the backend allows', async () => {
    const s = server()
    const a = device({ 'big.md': 'x'.repeat(2000), 'small.md': 'ok' })
    const r = await syncVault(a.fs, s)
    expect(r.skipped).toEqual(['big.md'])
    expect(s.log.map((c) => c.path)).toEqual(['small.md'])
  })

  it('names conflict copies next to the original', () => {
    expect(conflictPath('a/b/Note.md', new Date(2026, 0, 2, 3, 4))).toBe(
      'a/b/Note (conflict 2026-01-02 0304).md'
    )
    expect(conflictPath('README', new Date(2026, 0, 2, 3, 4))).toBe(
      'README (conflict 2026-01-02 0304)'
    )
  })
})
