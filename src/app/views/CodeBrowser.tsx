import { useEffect, useMemo, useState } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { backend } from '@/bridge'
import { CodeEditor } from '@/components/CodeEditor'
import { FileIcon, fileKind } from '@/components/FileIcon'
import { Markdown } from '@/components/Markdown'
import { GitHub } from '@/lib/github'
import { basename, extname } from '@/lib/links'
import { useUi } from '@/store/ui'

interface Item {
  path: string
  kind: 'file' | 'dir'
  size?: number
}

/**
 * A read-only file browser for code: a tree on the left, the file on the
 * right. Used for a code folder on this computer and for GitHub repos.
 */
export function RepoBrowser({
  items,
  load,
  selected,
  onSelect,
  loading,
  error
}: {
  items: Item[]
  load: (path: string) => Promise<string>
  selected?: string
  onSelect: (path: string) => void
  loading?: boolean
  error?: string | null
}) {
  const [open, setOpen] = useState<Set<string>>(() => {
    const s = new Set<string>()
    if (selected) {
      const parts = selected.split('/')
      for (let i = 1; i < parts.length; i++) s.add(parts.slice(0, i).join('/'))
    }
    return s
  })
  const [filter, setFilter] = useState('')
  const [content, setContent] = useState<{ path: string; text?: string; error?: string } | null>(
    null
  )
  const [rendered, setRendered] = useState(true)

  useEffect(() => {
    if (!selected) return setContent(null)
    let live = true
    setContent({ path: selected })
    load(selected)
      .then((text) => live && setContent({ path: selected, text }))
      .catch((e) => live && setContent({ path: selected, error: String(e?.message ?? e) }))
    return () => {
      live = false
    }
  }, [selected, load])

  // Show a README when nothing is selected.
  useEffect(() => {
    if (selected || !items.length) return
    const readme = items.find((i) => i.kind === 'file' && /^readme(\.md)?$/i.test(i.path))
    if (readme) onSelect(readme.path)
  }, [items, selected, onSelect])

  const children = useMemo(() => {
    const map = new Map<string, Item[]>()
    for (const i of items) {
      const parent = i.path.includes('/') ? i.path.slice(0, i.path.lastIndexOf('/')) : ''
      if (!map.has(parent)) map.set(parent, [])
      map.get(parent)!.push(i)
    }
    for (const list of map.values())
      list.sort((a, b) =>
        a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === 'dir' ? -1 : 1
      )
    return map
  }, [items])

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return null
    return items.filter((i) => i.kind === 'file' && i.path.toLowerCase().includes(q)).slice(0, 200)
  }, [filter, items])

  const renderDir = (dir: string, depth: number): React.ReactNode =>
    (children.get(dir) ?? []).map((i) => {
      if (i.kind === 'dir') {
        const isOpen = open.has(i.path)
        return (
          <div key={i.path}>
            <button
              className="tree-row"
              style={{ paddingLeft: 8 + depth * 14 }}
              onClick={() => {
                const n = new Set(open)
                if (isOpen) n.delete(i.path)
                else n.add(i.path)
                setOpen(n)
              }}
            >
              <ChevronRight size={13} className={isOpen ? 'chev open' : 'chev'} />
              <FileIcon kind="dir" open={isOpen} />
              <span className="tree-name">{basename(i.path)}</span>
            </button>
            {isOpen && renderDir(i.path, depth + 1)}
          </div>
        )
      }
      return (
        <button
          key={i.path}
          className={`tree-row${selected === i.path ? ' active' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 + 17 }}
          onClick={() => onSelect(i.path)}
        >
          <FileIcon kind={fileKind(i.path)} />
          <span className="tree-name">{basename(i.path)}</span>
        </button>
      )
    })

  const isMd = content && extname(content.path) === 'md'

  return (
    <div className="repo">
      <aside className="repo-tree">
        <label className="board-filter">
          <Search size={14} />
          <input
            placeholder="Find a file"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <div className="repo-tree-scroll">
          {loading && <p className="muted pad">Loading files…</p>}
          {error && <p className="muted pad">{error}</p>}
          {filtered
            ? filtered.map((i) => (
                <button
                  key={i.path}
                  className={`tree-row${selected === i.path ? ' active' : ''}`}
                  onClick={() => onSelect(i.path)}
                  title={i.path}
                >
                  <FileIcon kind={fileKind(i.path)} />
                  <span className="tree-name">{i.path}</span>
                </button>
              ))
            : renderDir('', 0)}
        </div>
      </aside>
      <section className="repo-file">
        {!content ? (
          <div className="empty">
            <h3>Pick a file</h3>
            <p>Files open read-only here, with syntax highlighting.</p>
          </div>
        ) : (
          <>
            <header className="doc-head">
              <div className="crumbs">
                <span className="doc-title static">{content.path}</span>
              </div>
              {isMd && (
                <div className="segmented">
                  <button className={rendered ? 'on' : ''} onClick={() => setRendered(true)}>
                    Rendered
                  </button>
                  <button className={!rendered ? 'on' : ''} onClick={() => setRendered(false)}>
                    Source
                  </button>
                </div>
              )}
            </header>
            <div className="code-body">
              {content.error ? (
                <div className="empty">
                  <p>{content.error}</p>
                </div>
              ) : content.text === undefined ? (
                <p className="muted pad">Loading…</p>
              ) : isMd && rendered ? (
                <div className="read-scroll">
                  <article className="read-col">
                    <Markdown text={content.text} />
                  </article>
                </div>
              ) : (
                <CodeEditor
                  key={content.path}
                  value={content.text}
                  filename={content.path}
                  readOnly
                />
              )}
            </div>
          </>
        )}
      </section>
    </div>
  )
}

/** A code folder on this computer, linked from a project's `code:` field. */
export function LocalCode({ root, path }: { root: string; path?: string }) {
  const [items, setItems] = useState<Item[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(path)
  useEffect(() => {
    setLoading(true)
    backend
      .codeList(root)
      .then((list) => setItems(list))
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false))
  }, [root])
  const load = useMemo(() => (p: string) => backend.codeRead(root, p), [root])
  return (
    <RepoBrowser
      items={items}
      load={load}
      selected={selected}
      onSelect={setSelected}
      loading={loading}
      error={error}
    />
  )
}

/** Files of a GitHub repository at its default branch. */
export function GitHubCode({ repo, path }: { repo: string; path?: string }) {
  const token = useUi((s) => s.settings.githubToken)
  const gh = useMemo(() => new GitHub(token || undefined), [token])
  const [items, setItems] = useState<Item[]>([])
  const [branch, setBranch] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(path)
  useEffect(() => {
    let live = true
    setLoading(true)
    gh.repo(repo)
      .then(async (r) => {
        const tree = await gh.tree(repo, r.default_branch)
        if (!live) return
        setBranch(r.default_branch)
        setItems(
          tree.tree
            .filter((t) => t.type !== 'commit')
            .map((t) => ({
              path: t.path,
              kind: t.type === 'tree' ? ('dir' as const) : ('file' as const),
              size: t.size
            }))
        )
        if (tree.truncated) setError('This repository is large; only part of it is listed.')
      })
      .catch((e) => live && setError(String(e.message ?? e)))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [gh, repo])
  const load = useMemo(
    () => (p: string) =>
      branch ? gh.file(repo, p, branch) : Promise.reject(new Error('Loading…')),
    [gh, repo, branch]
  )
  return (
    <RepoBrowser
      items={items}
      load={load}
      selected={selected}
      onSelect={setSelected}
      loading={loading}
      error={error}
    />
  )
}
