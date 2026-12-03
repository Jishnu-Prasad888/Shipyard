import { useEffect, useMemo, useState } from 'react'
import {
  CircleDot,
  ExternalLink,
  FileText,
  GitCommitHorizontal,
  Plus,
  Shapes,
  Trash2,
  X
} from 'lucide-react'
import { backend } from '@/bridge'
import { confirm } from '@/components/overlays'
import { Markdown } from '@/components/Markdown'
import { openPath } from '@/lib/actions'
import { findRefs, GitHub, refLabel, refUrl, type GitRef } from '@/lib/github'
import { moveCard, parseBoard, removeCard, updateCard } from '@/lib/kanban'
import { dirname, joinPath, stem } from '@/lib/links'
import {
  appendText,
  bodyNotes,
  buildBody,
  notesTooLong,
  parseTask,
  setDue,
  setTags,
  setTitle,
  subtasks as readSubtasks
} from '@/lib/task'
import { editBoard } from '@/lib/taskOps'
import { useUi } from '@/store/ui'
import { safeName, useVault } from '@/store/vault'

export function TaskDrawer() {
  const target = useUi((s) => s.task)
  const close = () => useUi.getState().openTask(null)
  useEffect(() => {
    if (!target) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.scrim')) close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [target])
  if (!target || target.lane === undefined || target.card === undefined) return null
  return (
    <TaskPanel
      key={`${target.path}:${target.lane}:${target.card}`}
      path={target.path}
      lane={target.lane}
      card={target.card}
      onClose={close}
    />
  )
}

function TaskPanel({
  path,
  lane,
  card,
  onClose
}: {
  path: string
  lane: number
  card: number
  onClose: () => void
}) {
  const text = useVault((s) => s.contents.get(path))
  const index = useVault((s) => s.index)
  const token = useUi((s) => s.settings.githubToken)
  const board = useMemo(() => (text ? parseBoard(text) : null), [text])
  const c = board?.lanes[lane]?.cards[card]
  const meta = useMemo(() => (c ? parseTask(c.text) : null), [c])
  const [title, setTitleDraft] = useState(meta?.title ?? '')
  const [tags, setTagsDraft] = useState(meta?.tags.join(', ') ?? '')
  const [notes, setNotes] = useState(c ? bodyNotes(c.body) : '')
  const [newSub, setNewSub] = useState('')

  useEffect(() => {
    if (!c || !meta) return
    setTitleDraft(meta.title)
    setTagsDraft(meta.tags.join(', '))
    setNotes(bodyNotes(c.body))
    // Only when the card itself changes underneath us.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c?.text, c?.body.join('\n')])

  const project = index.projectOf(path)
  const repo = project?.github ?? null
  const ownNote =
    meta?.links.map((l) => index.resolver.resolve(l.target, path)).find(Boolean) ?? null
  const ownNoteText = useVault((s) => (ownNote ? s.contents.get(ownNote) : undefined))
  const refs = useMemo(
    () => (c ? findRefs([c.text, ...c.body, ownNoteText ?? ''].join('\n'), repo) : []),
    [c, ownNoteText, repo]
  )
  const onCanvases = useMemo(() => {
    if (!meta?.blockId) return []
    const out: string[] = []
    for (const [p, data] of index.canvases)
      if (
        data.nodes.some(
          (n) => n.type === 'file' && n.file === path && n.subpath === `#^${meta.blockId}`
        )
      )
        out.push(p)
    return out
  }, [index.canvases, meta?.blockId, path])

  if (!board || !c || !meta)
    return (
      <aside className="drawer" aria-label="Task">
        <header className="drawer-head">
          <span />
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <div className="empty">
          <h3>This task moved or was deleted</h3>
        </div>
      </aside>
    )

  const at = { lane, card }
  const save = (patch: Parameters<typeof updateCard>[2]) =>
    editBoard(path, (b) => updateCard(b, at, patch))
  const subs = readSubtasks(c.body)

  const saveNotes = async (value: string) => {
    if (value.trim() === bodyNotes(c.body)) return
    if (notesTooLong(value) && !ownNote) {
      // Long notes get a note of their own, linked from the card.
      const notePath = await useVault
        .getState()
        .create(
          joinPath(dirname(path), `${safeName(meta.title || 'Task notes')}.md`),
          value.trim() + '\n'
        )
      const link = `[[${stem(notePath)}]]`
      await save({ text: appendText(c.text, link), body: buildBody(subs, '') })
      useUi.getState().toast(`Notes moved to “${stem(notePath)}”`)
      return
    }
    await save({ body: buildBody(subs, value) })
  }

  const moveToNote = async () => {
    const notePath = await useVault
      .getState()
      .create(
        joinPath(dirname(path), `${safeName(meta.title || 'Task notes')}.md`),
        notes.trim() + '\n'
      )
    await save({ text: appendText(c.text, `[[${stem(notePath)}]]`), body: buildBody(subs, '') })
    openPath(notePath, { newTab: true })
  }

  return (
    <aside className="drawer" aria-label="Task">
      <header className="drawer-head">
        <span className="muted">
          {stem(path)} · {board.lanes[lane].title}
        </span>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
      </header>
      <div className="drawer-body">
        <div className="drawer-title">
          <input
            type="checkbox"
            checked={c.checked}
            onChange={() => save({ checked: !c.checked })}
            aria-label="Done"
          />
          <textarea
            className="title-input"
            value={title}
            rows={1}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => title.trim() !== meta.title && save({ text: setTitle(c.text, title) })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                ;(e.target as HTMLTextAreaElement).blur()
              }
            }}
            aria-label="Title"
          />
        </div>

        <div className="props">
          <label>Column</label>
          <select
            className="select"
            value={lane}
            onChange={async (e) => {
              const to = Number(e.target.value)
              const next = await editBoard(path, (b) =>
                moveCard(b, at, { lane: to, index: b.lanes[to].cards.length })
              )
              if (next)
                useUi.getState().openTask({ path, lane: to, card: next.lanes[to].cards.length - 1 })
            }}
          >
            {board.lanes.map((l, i) => (
              <option key={i} value={i}>
                {l.title}
              </option>
            ))}
          </select>

          <label>Due</label>
          <span className="prop-row">
            <input
              className="input"
              type="date"
              value={meta.due ?? ''}
              onChange={(e) => save({ text: setDue(c.text, e.target.value || null) })}
            />
            {meta.due && (
              <button
                className="icon-btn"
                title="Clear date"
                onClick={() => save({ text: setDue(c.text, null) })}
              >
                <X size={14} />
              </button>
            )}
          </span>

          <label>Tags</label>
          <input
            className="input"
            placeholder="design, bug"
            value={tags}
            onChange={(e) => setTagsDraft(e.target.value)}
            onBlur={() => {
              const list = tags
                .split(/[,\s]+/)
                .map((t) => t.replace(/^#/, ''))
                .filter(Boolean)
              if (list.join(',') !== meta.tags.join(',')) save({ text: setTags(c.text, list) })
            }}
          />
        </div>

        <section className="drawer-section">
          <h4>
            Checklist
            {subs.length > 0 && (
              <span className="muted">
                {' '}
                {subs.filter((s) => s.checked).length}/{subs.length}
              </span>
            )}
          </h4>
          <ul className="subtasks">
            {subs.map((s, i) => (
              <li key={s.line}>
                <input
                  type="checkbox"
                  checked={s.checked}
                  onChange={() => {
                    const next = subs.map((x, j) => (j === i ? { ...x, checked: !x.checked } : x))
                    save({ body: buildBody(next, bodyNotes(c.body)) })
                  }}
                  aria-label="Done"
                />
                <input
                  className="sub-input"
                  defaultValue={s.text}
                  onBlur={(e) => {
                    if (e.target.value === s.text) return
                    const next = subs.map((x, j) => (j === i ? { ...x, text: e.target.value } : x))
                    save({ body: buildBody(next, bodyNotes(c.body)) })
                  }}
                />
                <button
                  className="icon-btn"
                  aria-label="Remove"
                  onClick={() =>
                    save({
                      body: buildBody(
                        subs.filter((_, j) => j !== i),
                        bodyNotes(c.body)
                      )
                    })
                  }
                >
                  <X size={13} />
                </button>
              </li>
            ))}
          </ul>
          <form
            className="sub-add"
            onSubmit={(e) => {
              e.preventDefault()
              if (!newSub.trim()) return
              save({
                body: buildBody([...subs, { checked: false, text: newSub }], bodyNotes(c.body))
              })
              setNewSub('')
            }}
          >
            <Plus size={14} />
            <input
              placeholder="Add an item"
              value={newSub}
              onChange={(e) => setNewSub(e.target.value)}
            />
          </form>
        </section>

        <section className="drawer-section">
          <h4>Notes</h4>
          {ownNote ? (
            <div className="own-note">
              <button className="own-note-link" onClick={() => openPath(ownNote, { newTab: true })}>
                <FileText size={14} /> {stem(ownNote)}
              </button>
              {ownNoteText !== undefined && (
                <div className="own-note-preview">
                  <Markdown text={ownNoteText} sourcePath={ownNote} />
                </div>
              )}
            </div>
          ) : (
            <>
              <textarea
                className="textarea"
                rows={5}
                placeholder="Short notes stay on the card. Long ones move into a note of their own."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                onBlur={() => saveNotes(notes)}
              />
              {notes.trim() && (
                <button className="btn small ghost" onClick={moveToNote}>
                  <FileText size={13} /> Move to a note
                </button>
              )}
            </>
          )}
        </section>

        {refs.length > 0 && (
          <section className="drawer-section">
            <h4>GitHub</h4>
            <ul className="refs">
              {refs.map((r) => (
                <RefRow key={refUrl(r)} r={r} repo={repo} token={token} />
              ))}
            </ul>
          </section>
        )}

        {onCanvases.length > 0 && (
          <section className="drawer-section">
            <h4>On canvases</h4>
            {onCanvases.map((p) => (
              <button key={p} className="own-note-link" onClick={() => openPath(p)}>
                <Shapes size={14} /> {stem(p)}
              </button>
            ))}
          </section>
        )}

        <p className="drawer-hint muted">
          Mention <code>#12</code> or <code>owner/repo#12</code> in the title or notes to link
          GitHub issues.
        </p>
      </div>
      <footer className="drawer-foot">
        <button
          className="btn ghost danger"
          onClick={async () => {
            if (
              await confirm({
                title: 'Delete this task?',
                body: meta.title,
                confirmLabel: 'Delete',
                danger: true
              })
            ) {
              await editBoard(path, (b) => removeCard(b, at))
              onClose()
            }
          }}
        >
          <Trash2 size={14} /> Delete task
        </button>
      </footer>
    </aside>
  )
}

function RefRow({ r, repo, token }: { r: GitRef; repo: string | null; token: string }) {
  const [info, setInfo] = useState<{ title: string; state?: string } | null>(null)
  useEffect(() => {
    let live = true
    const gh = new GitHub(token || undefined)
    const load =
      r.kind === 'issue'
        ? gh.issue(r.repo, r.number!).then((i) => ({ title: i.title, state: i.state }))
        : gh.commit(r.repo, r.sha!).then((c) => ({ title: c.commit.message.split('\n')[0] }))
    load.then((v) => live && setInfo(v)).catch(() => live && setInfo({ title: 'Could not load' }))
    return () => {
      live = false
    }
  }, [r, token])
  return (
    <li>
      <button className="ref-row" onClick={() => backend.openExternal(refUrl(r))}>
        {r.kind === 'issue' ? (
          <CircleDot size={14} className={info?.state === 'closed' ? 'ref-closed' : 'ref-open'} />
        ) : (
          <GitCommitHorizontal size={14} />
        )}
        <span className="ref-label">{refLabel(r, repo)}</span>
        <span className="ref-title">{info?.title ?? '…'}</span>
        <ExternalLink size={12} className="muted" />
      </button>
    </li>
  )
}
