import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Link2, MoreHorizontal, PenLine, Shapes } from 'lucide-react'
import { CodeEditor } from '@/components/CodeEditor'
import { Markdown } from '@/components/Markdown'
import { showMenu } from '@/components/overlays'
import { deletePath, openPath, renamePath } from '@/lib/actions'
import { tagColor } from '@/lib/colors'
import { parseFrontmatter } from '@/lib/frontmatter'
import { dirname, stem } from '@/lib/links'
import { reportError } from '@/store/ui'
import { useVault } from '@/store/vault'

const MODE_KEY = 'shipyard.noteMode'
const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

/** Splits a note into its front matter block (kept verbatim) and body. */
function splitNote(text: string) {
  const m = FM_RE.exec(text)
  return m
    ? { prefix: m[0], yaml: m[1], body: text.slice(m[0].length) }
    : { prefix: '', yaml: null, body: text }
}

function Properties({ yaml, onChange }: { yaml: string; onChange: (yaml: string | null) => void }) {
  const [editing, setEditing] = useState(false)
  const data = useMemo(() => parseFrontmatter(`---\n${yaml}\n---\n`).data, [yaml])
  const entries = Object.entries(data)
  const show = (v: unknown): string =>
    Array.isArray(v)
      ? v.map(show).join(', ')
      : v instanceof Date
        ? v.toISOString().slice(0, 10)
        : typeof v === 'object' && v
          ? JSON.stringify(v)
          : String(v)
  if (editing)
    return (
      <div className="props-panel">
        <textarea
          className="textarea mono"
          autoFocus
          rows={Math.min(12, yaml.split('\n').length + 1)}
          defaultValue={yaml}
          onBlur={(e) => {
            setEditing(false)
            const v = e.target.value.trim()
            onChange(v ? v : null)
          }}
          aria-label="Properties (YAML)"
        />
      </div>
    )
  return (
    <button
      className="props-panel props-summary"
      onClick={() => setEditing(true)}
      title="Edit properties"
    >
      {entries.length ? (
        entries.slice(0, 8).map(([k, v]) => (
          <span key={k} className="prop-pill">
            <span className="muted">{k}</span> {show(v)}
          </span>
        ))
      ) : (
        <span className="muted">Properties</span>
      )}
    </button>
  )
}

export function NoteView({ path, focus }: { path: string; focus?: string }) {
  const stored = useVault((s) => s.contents.get(path))
  const backlinks = useVault((s) => s.index.backlinks.get(path))
  const index = useVault((s) => s.index)
  const [draft, setDraft] = useState(stored ?? '')
  const [mode, setMode] = useState<'edit' | 'read'>(
    () => (localStorage.getItem(MODE_KEY) as 'edit' | 'read') ?? 'edit'
  )
  const lastSaved = useRef(stored)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const readRef = useRef<HTMLDivElement>(null)

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const text = draftRef.current
    if (text === lastSaved.current) return
    lastSaved.current = text
    try {
      await useVault.getState().write(path, text)
    } catch (e) {
      reportError(e, 'Could not save')
    }
  }, [path])

  useEffect(() => () => void flush(), [flush])

  // Edits from outside (Obsidian, sync) replace the draft when we have none pending.
  useEffect(() => {
    if (stored === undefined || stored === lastSaved.current) return
    if (timer.current) return
    lastSaved.current = stored
    setDraft(stored)
  }, [stored])

  const onChange = (text: string) => {
    setDraft(text)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(flush, 500)
  }

  const toggleMode = useCallback(() => {
    setMode((m) => {
      const next = m === 'edit' ? 'read' : 'edit'
      localStorage.setItem(MODE_KEY, next)
      return next
    })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        flush()
        toggleMode()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [flush, toggleMode])

  // Jump to a heading when opened from a link like [[Note#Heading]].
  useEffect(() => {
    if (!focus || mode !== 'read') return
    const el = readRef.current
    const h = [...(el?.querySelectorAll('h1,h2,h3,h4,h5,h6') ?? [])].find(
      (x) => x.textContent?.trim() === focus
    )
    h?.scrollIntoView({ block: 'start' })
  }, [focus, mode])

  const toggleLine = (line: number) => {
    const lines = draft.split('\n')
    if (lines[line] === undefined) return
    lines[line] = lines[line].replace(/\[([ xX])\]/, (_m, c: string) => (c === ' ' ? '[x]' : '[ ]'))
    onChange(lines.join('\n'))
  }

  const mentions = useMemo(() => [...(backlinks ?? [])].sort(), [backlinks])
  const parts = useMemo(() => splitNote(draft), [draft])
  const note = index.notes.get(path)

  if (stored === undefined)
    return (
      <div className="empty">
        <h3>This note is missing</h3>
        <p>It may have been moved or deleted.</p>
      </div>
    )

  return (
    <div className="note-view">
      <header className="doc-head">
        <div className="crumbs">
          {dirname(path)
            .split('/')
            .filter(Boolean)
            .map((part, i) => (
              <span key={i}>{part} /</span>
            ))}
          <button className="doc-title" onClick={() => renamePath(path)} title="Rename">
            {stem(path)}
          </button>
        </div>
        <div className="doc-actions">
          <div className="segmented" role="tablist">
            <button
              role="tab"
              aria-selected={mode === 'edit'}
              className={mode === 'edit' ? 'on' : ''}
              onClick={() => mode !== 'edit' && toggleMode()}
            >
              <PenLine size={14} /> Write
            </button>
            <button
              role="tab"
              aria-selected={mode === 'read'}
              className={mode === 'read' ? 'on' : ''}
              onClick={() => {
                flush()
                if (mode !== 'read') toggleMode()
              }}
            >
              <BookOpen size={14} /> Read
            </button>
          </div>
          <button
            className="icon-btn"
            aria-label="More"
            onClick={(e) =>
              showMenu(e, [
                { label: 'Open in new tab', run: () => openPath(path, { newTab: true }) },
                {
                  label: 'Copy link',
                  run: () => navigator.clipboard?.writeText(`[[${stem(path)}]]`)
                },
                ...(parts.yaml === null
                  ? [
                      {
                        label: 'Add properties',
                        run: () => onChange(`---\ntags: []\n---\n` + draftRef.current)
                      }
                    ]
                  : []),
                { label: 'Rename', run: () => renamePath(path), divider: true },
                { label: 'Delete', danger: true, run: () => deletePath(path) }
              ])
            }
          >
            <MoreHorizontal size={16} />
          </button>
        </div>
      </header>

      <div className="note-body">
        {mode === 'edit' ? (
          <div className="note-edit">
            {parts.yaml !== null && (
              <Properties
                yaml={parts.yaml}
                onChange={(yaml) =>
                  onChange((yaml === null ? '' : `---\n${yaml}\n---\n`) + parts.body)
                }
              />
            )}
            <div className="note-editor-host">
              <CodeEditor
                value={parts.body}
                filename={path}
                onChange={(body) => onChange(splitNote(draftRef.current).prefix + body)}
                prose
                placeholder="Start writing. Type [[ to link a note."
              />
            </div>
          </div>
        ) : (
          <div className="read-scroll" ref={readRef}>
            <article className="read-col">
              {note && note.tags.length > 0 && (
                <div className="chips">
                  {note.tags.map((t) => (
                    <span key={t} className="chip tag" style={{ ['--tag' as string]: tagColor(t) }}>
                      #{t}
                    </span>
                  ))}
                </div>
              )}
              {draft.trim() ? (
                <Markdown text={draft} sourcePath={path} onToggleLine={toggleLine} />
              ) : (
                <p className="muted">This note is empty. Switch to Write to add something.</p>
              )}
            </article>
          </div>
        )}
      </div>

      {mentions.length > 0 && (
        <footer className="backlinks">
          <h4>
            <Link2 size={13} /> Linked from
          </h4>
          <div className="backlink-list">
            {mentions.map((p) => (
              <button
                key={p}
                className="backlink"
                onClick={(e) => openPath(p, { newTab: e.ctrlKey || e.metaKey })}
              >
                {p.endsWith('.canvas') ? <Shapes size={13} /> : null}
                {stem(p)}
              </button>
            ))}
          </div>
        </footer>
      )}
    </div>
  )
}
