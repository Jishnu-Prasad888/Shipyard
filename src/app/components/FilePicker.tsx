import { useMemo, useState } from 'react'
import { extname, stem } from '@/lib/links'
import { useVault } from '@/store/vault'
import { FileIcon, fileKind } from './FileIcon'
import { Modal, showDialog } from './overlays'
import { fuzzyScore } from './Palette'

function Picker({
  title,
  filter,
  onPick,
  close
}: {
  title: string
  filter?: (path: string) => boolean
  onPick: (path: string) => void
  close: () => void
}) {
  const index = useVault((s) => s.index)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const results = useMemo(() => {
    const files = index.paths.filter((p) => !filter || filter(p))
    if (!q.trim()) return files.slice(0, 50)
    return files
      .map((p) => ({ p, s: fuzzyScore(q, p) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 50)
      .map((x) => x.p)
  }, [index.paths, q, filter])
  const pick = (p?: string) => {
    if (!p) return
    close()
    onPick(p)
  }
  return (
    <Modal title={title} onClose={close} width={520}>
      <input
        autoFocus
        className="input"
        placeholder="Type to search the vault"
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setSel(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, results.length - 1))
          if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0))
          if (e.key === 'Enter') pick(results[sel])
        }}
      />
      <div className="picker-list">
        {results.map((p, i) => (
          <button
            key={p}
            className={`palette-item${i === sel ? ' sel' : ''}`}
            aria-selected={i === sel}
            onMouseMove={() => setSel(i)}
            onClick={() => pick(p)}
          >
            <span className="palette-icon">
              <FileIcon kind={fileKind(p, index.boards.has(p))} />
            </span>
            <span className="palette-title">
              {['md', 'canvas'].includes(extname(p)) ? stem(p) : p.split('/').pop()}
            </span>
            <span className="palette-detail">{p}</span>
          </button>
        ))}
        {!results.length && (
          <p className="muted" style={{ padding: 12 }}>
            No files match.
          </p>
        )}
      </div>
    </Modal>
  )
}

export function pickFile(
  title: string,
  filter?: (path: string) => boolean
): Promise<string | null> {
  return new Promise((resolve) => {
    let picked: string | null = null
    showDialog((close) => (
      <Picker title={title} filter={filter} onPick={(p) => (picked = p)} close={close} />
    )).then(() => resolve(picked))
  })
}
