import { useCallback, useEffect, useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { backend } from '@/bridge'
import { CodeEditor } from '@/components/CodeEditor'
import { fileKind, IMAGE_EXT } from '@/components/FileIcon'
import { basename, extname } from '@/lib/links'
import { reportError } from '@/store/ui'
import { useVault } from '@/store/vault'
import { BoardView } from './BoardView'
import { CanvasView } from './canvas/CanvasView'
import { NoteView } from './NoteView'

const MAX_TEXT = 2 * 1024 * 1024

export function FileView({ path, focus }: { path: string; focus?: string }) {
  const isBoard = useVault((s) => s.index.boards.has(path))
  const kind = fileKind(path, isBoard)
  if (kind === 'board') return <BoardView path={path} />
  if (kind === 'canvas') return <CanvasView path={path} />
  if (kind === 'note') return <NoteView path={path} focus={focus} />
  if (kind === 'image') return <ImageView path={path} />
  if (kind === 'code') return <VaultTextFile path={path} />
  return <OtherFile path={path} />
}

function absolutePath(path: string): string | null {
  const active = useVault.getState().source?.active
  return active?.kind === 'local' ? `${active.path}/${path}` : null
}

function OtherFile({ path }: { path: string }) {
  const abs = absolutePath(path)
  return (
    <div className="empty">
      <h3>{basename(path)}</h3>
      <p>Shipyard does not show {extname(path).toUpperCase() || 'this kind of'} files.</p>
      {abs && (
        <button className="btn" onClick={() => backend.openExternal(abs)}>
          <ExternalLink size={14} /> Open with default app
        </button>
      )}
    </div>
  )
}

function ImageView({ path }: { path: string }) {
  const [src, setSrc] = useState<string | null>(null)
  const mtime = useVault((s) => s.entries.find((e) => e.path === path)?.mtime)
  useEffect(() => {
    let live = true
    backend
      .call<string>({ op: 'readBinary', path })
      .then((b64) => {
        const ext = extname(path)
        if (live)
          setSrc(
            `data:${ext === 'svg' ? 'image/svg+xml' : `image/${ext === 'jpg' ? 'jpeg' : ext}`};base64,${b64}`
          )
      })
      .catch((e) => reportError(e, 'Could not open the image'))
    return () => {
      live = false
    }
  }, [path, mtime])
  return (
    <div className="image-view">
      {src && IMAGE_EXT.has(extname(path)) && <img src={src} alt={basename(path)} />}
    </div>
  )
}

/** Code and other text files inside the vault: shown with highlighting, editable. */
function VaultTextFile({ path }: { path: string }) {
  const entry = useVault((s) => s.entries.find((e) => e.path === path))
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const saved = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const draft = useRef<string | null>(null)

  useEffect(() => {
    if (!entry) return
    if (entry.size > MAX_TEXT) return setError('This file is larger than 2 MB and is not shown.')
    if (timer.current) return
    backend
      .call<string>({ op: 'read', path })
      .then((t) => {
        if (t === saved.current) return
        if (t.slice(0, 8000).includes('\u0000')) return setError('This looks like a binary file.')
        saved.current = t
        setText(t)
      })
      .catch((e) => setError(String(e)))
  }, [path, entry?.mtime, entry])

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (draft.current === null || draft.current === saved.current) return
    saved.current = draft.current
    try {
      await useVault.getState().write(path, draft.current)
    } catch (e) {
      reportError(e, 'Could not save')
    }
  }, [path])
  useEffect(() => () => void flush(), [flush])

  if (error)
    return (
      <div className="empty">
        <h3>{basename(path)}</h3>
        <p>{error}</p>
      </div>
    )
  if (text === null) return null
  return (
    <div className="code-view">
      <header className="doc-head">
        <div className="crumbs">
          <span className="doc-title static">{path}</span>
        </div>
      </header>
      <div className="code-body">
        <CodeEditor
          value={text}
          filename={path}
          onChange={(v) => {
            draft.current = v
            setText(v)
            if (timer.current) clearTimeout(timer.current)
            timer.current = setTimeout(flush, 600)
          }}
        />
      </div>
    </div>
  )
}
