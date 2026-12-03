import { useMemo, useState } from 'react'
import {
  CalendarDays,
  Code2,
  Columns3,
  FilePlus2,
  FileText,
  Github,
  Link2,
  Plus,
  Settings2,
  Shapes,
  X
} from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { backend } from '@/bridge'
import { Modal, showDialog } from '@/components/overlays'
import { openUrl } from '@/components/Markdown'
import { newBoardFile, newCanvasFile, newNote } from '@/lib/actions'
import { PRESET_COLORS, resolveColor, serializeCanvas } from '@/lib/canvas'
import { updateFrontmatter, parseFrontmatter } from '@/lib/frontmatter'
import { googleKindLabel, parseGoogleDoc } from '@/lib/gdocs'
import { normalizeRepo } from '@/lib/github'
import { joinPath, stem } from '@/lib/links'
import { projectProgress, type Project } from '@/lib/vaultIndex'
import { reportError, useUi, type ProjectSection } from '@/store/ui'
import { useVault } from '@/store/vault'
import { BoardView } from './BoardView'
import { CalendarView } from './CalendarView'
import { CanvasView } from './canvas/CanvasView'
import { GitHubCode, LocalCode } from './CodeBrowser'
import { GitHubPanel } from './GitHubView'

const SECTIONS: { id: ProjectSection; label: string; icon: React.ReactNode }[] = [
  { id: 'map', label: 'Map', icon: <Shapes size={14} /> },
  { id: 'board', label: 'Board', icon: <Columns3 size={14} /> },
  { id: 'calendar', label: 'Calendar', icon: <CalendarDays size={14} /> },
  { id: 'notes', label: 'Notes', icon: <FileText size={14} /> },
  { id: 'code', label: 'Code', icon: <Code2 size={14} /> },
  { id: 'github', label: 'GitHub', icon: <Github size={14} /> }
]

export function ProjectView({ path, section }: { path: string; section: ProjectSection }) {
  const project = useVault((s) => s.index.projects.find((p) => p.path === path))
  const index = useVault((s) => s.index)
  const [boardPick, setBoardPick] = useState<string | null>(null)
  const [canvasPick, setCanvasPick] = useState<string | null>(null)

  if (!project)
    return (
      <div className="empty">
        <h3>This project is gone</h3>
        <p>Its folder or overview note was moved or deleted.</p>
      </div>
    )

  const go = (s: ProjectSection) => useUi.getState().open({ kind: 'project', path, section: s })
  const { done, total } = projectProgress(index, project)
  const board = boardPick && project.boards.includes(boardPick) ? boardPick : project.boards[0]
  const canvas =
    canvasPick && project.canvases.includes(canvasPick) ? canvasPick : project.canvases[0]
  const color = resolveColor(project.color) ?? 'var(--hull)'

  return (
    <div className="project" style={{ ['--proj' as string]: color }}>
      <header className="project-head">
        <div className="project-title">
          <span className="dot big" style={{ background: color }} />
          <h1>{project.name}</h1>
          {total > 0 && (
            <span className="project-progress" title={`${done} of ${total} tasks done`}>
              <span className="progress">
                <i style={{ width: `${(done / total) * 100}%` }} />
              </span>
              {done}/{total}
            </span>
          )}
        </div>
        <nav className="segmented project-nav" role="tablist">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              role="tab"
              aria-selected={section === s.id}
              className={section === s.id ? 'on' : ''}
              onClick={() => go(s.id)}
            >
              {s.icon}
              {s.label}
            </button>
          ))}
        </nav>
        <div className="project-links">
          {project.links.map((l) => {
            const g = parseGoogleDoc(l.url)
            return (
              <button
                key={l.url}
                className="link-chip"
                onClick={() => openUrl(l.url)}
                title={l.url}
              >
                {g ? <span className={`g-dot g-${g.kind}`} /> : <Link2 size={12} />}
                {l.title}
              </button>
            )
          })}
          <button
            className="icon-btn"
            title="Project settings"
            onClick={() => editProject(project)}
          >
            <Settings2 size={16} />
          </button>
        </div>
      </header>

      <div className="project-body">
        {section === 'map' &&
          (canvas ? (
            <>
              {project.canvases.length > 1 && (
                <Switcher
                  items={project.canvases}
                  value={canvas}
                  onChange={setCanvasPick}
                  onAdd={() => newCanvasFile(project.folder)}
                />
              )}
              <CanvasView key={canvas} path={canvas} />
            </>
          ) : (
            <div className="empty">
              <h3>No map yet</h3>
              <p>A map is a canvas for the plan: tasks, notes, links and how they connect.</p>
              <button
                className="btn primary"
                onClick={async () => {
                  const p = joinPath(project.folder, 'Map.canvas')
                  await useVault.getState().write(p, serializeCanvas({ nodes: [], edges: [] }))
                }}
              >
                <Shapes size={14} /> Create map
              </button>
            </div>
          ))}

        {section === 'board' &&
          (board ? (
            <>
              {project.boards.length > 1 && (
                <Switcher
                  items={project.boards}
                  value={board}
                  onChange={setBoardPick}
                  onAdd={() => newBoardFile(project.folder)}
                />
              )}
              <BoardView key={board} path={board} />
            </>
          ) : (
            <div className="empty">
              <h3>No board yet</h3>
              <button className="btn primary" onClick={() => newBoardFile(project.folder)}>
                <Columns3 size={14} /> Create board
              </button>
            </div>
          ))}

        {section === 'calendar' && <CalendarView projectPath={project.path} />}
        {section === 'notes' && <ProjectNotes project={project} />}
        {section === 'code' && <ProjectCode project={project} />}
        {section === 'github' &&
          (project.github && normalizeRepo(project.github) ? (
            <GitHubPanel repo={normalizeRepo(project.github)!} projectPath={project.path} />
          ) : (
            <ConnectRepo project={project} />
          ))}
      </div>
    </div>
  )
}

function Switcher({
  items,
  value,
  onChange,
  onAdd
}: {
  items: string[]
  value: string
  onChange: (p: string) => void
  onAdd: () => void
}) {
  return (
    <div className="switcher">
      {items.map((p) => (
        <button key={p} className={p === value ? 'on' : ''} onClick={() => onChange(p)}>
          {stem(p)}
        </button>
      ))}
      <button className="icon-btn" onClick={onAdd} aria-label="Add">
        <Plus size={14} />
      </button>
    </div>
  )
}

function ProjectNotes({ project }: { project: Project }) {
  const entries = useVault((s) => s.entries)
  const contents = useVault((s) => s.contents)
  const notes = useMemo(() => {
    const mtime = new Map(entries.map((e) => [e.path, e.mtime]))
    return [project.path, ...project.notes]
      .map((p) => ({ p, mtime: mtime.get(p) ?? 0 }))
      .sort((a, b) => (a.p === project.path ? -1 : b.p === project.path ? 1 : b.mtime - a.mtime))
  }, [entries, project])
  return (
    <div className="notes-grid-wrap">
      <div className="notes-toolbar">
        <button className="btn primary" onClick={() => newNote(project.folder)}>
          <FilePlus2 size={14} /> New note
        </button>
      </div>
      <div className="notes-grid">
        {notes.map(({ p, mtime }) => {
          const text = parseFrontmatter(contents.get(p) ?? '').body
          const excerpt = text
            .replace(/[#>*`_[\]]/g, '')
            .trim()
            .slice(0, 220)
          return (
            <button
              key={p}
              className="note-card"
              onClick={(e) =>
                useUi.getState().open({ kind: 'file', path: p }, { newTab: e.ctrlKey || e.metaKey })
              }
            >
              <strong>{p === project.path ? 'Overview' : stem(p)}</strong>
              <p>{excerpt || 'Empty note'}</p>
              <span className="muted">
                {mtime ? `Edited ${formatDistanceToNow(mtime)} ago` : ''}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function ProjectCode({ project }: { project: Project }) {
  const native = backend.native
  if (project.code && native) return <LocalCode root={project.code} />
  const repo = normalizeRepo(project.github)
  if (repo) return <GitHubCode repo={repo} />
  return (
    <div className="empty">
      <h3>Link this project’s code</h3>
      <p>
        Pick a folder on this computer, or connect a GitHub repository, to read the code next to the
        plan.
      </p>
      <div className="row">
        {native && (
          <button
            className="btn primary"
            onClick={async () => {
              const folder = await backend.pickFolder()
              if (folder) await setProjectFields(project, { code: folder })
            }}
          >
            <Code2 size={14} /> Choose code folder
          </button>
        )}
        <button className="btn" onClick={() => editProject(project)}>
          <Github size={14} /> Connect GitHub
        </button>
      </div>
    </div>
  )
}

function ConnectRepo({ project }: { project: Project }) {
  const [value, setValue] = useState('')
  const repo = normalizeRepo(value)
  return (
    <div className="empty">
      <h3>Connect a GitHub repository</h3>
      <p>See issues, pull requests, commits and code here, and turn issues into tasks.</p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          if (repo) setProjectFields(project, { github: repo })
        }}
      >
        <input
          className="input"
          style={{ width: 280 }}
          placeholder="owner/repo or GitHub URL"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button className="btn primary" disabled={!repo}>
          Connect
        </button>
      </form>
    </div>
  )
}

export async function setProjectFields(project: Project, patch: Record<string, unknown>) {
  try {
    const text = await useVault.getState().read(project.path)
    await useVault.getState().write(project.path, updateFrontmatter(text, patch))
  } catch (e) {
    reportError(e, 'Could not update the project')
  }
}

function editProject(project: Project) {
  showDialog((close) => <ProjectSettings project={project} close={close} />)
}

function ProjectSettings({ project, close }: { project: Project; close: () => void }) {
  const [color, setColor] = useState(project.color ?? '5')
  const [github, setGithub] = useState(project.github ?? '')
  const [code, setCode] = useState(project.code ?? '')
  const [links, setLinks] = useState(project.links)
  const [newLink, setNewLink] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const repoOk = !github.trim() || normalizeRepo(github)
  const save = async () => {
    await setProjectFields(project, {
      color,
      github: github.trim() ? normalizeRepo(github) : undefined,
      code: code.trim() || undefined,
      links: links.length ? links : undefined
    })
    close()
  }
  const addLink = () => {
    const url = newLink.trim()
    if (!/^https?:\/\//.test(url)) return
    const g = parseGoogleDoc(url)
    setLinks([
      ...links,
      {
        title: newTitle.trim() || (g ? googleKindLabel[g.kind] : url.replace(/^https?:\/\//, '')),
        url
      }
    ])
    setNewLink('')
    setNewTitle('')
  }
  return (
    <Modal title={`${project.name} settings`} onClose={close} width={520}>
      <div className="field">
        <span>Colour</span>
        <div className="swatches big">
          {Object.keys(PRESET_COLORS).map((c) => (
            <button
              key={c}
              className={`swatch${color === c ? ' on' : ''}`}
              style={{ background: PRESET_COLORS[c] }}
              onClick={() => setColor(c)}
              aria-label={`Colour ${c}`}
            />
          ))}
        </div>
      </div>
      <label className="field">
        <span>GitHub repository</span>
        <input
          className="input"
          placeholder="owner/repo"
          value={github}
          onChange={(e) => setGithub(e.target.value)}
        />
        {!repoOk && (
          <small style={{ color: 'var(--danger)' }}>
            Use the form owner/repo or paste the repository URL.
          </small>
        )}
      </label>
      {backend.native && (
        <label className="field">
          <span>Code folder on this computer</span>
          <div className="row">
            <input
              className="input"
              placeholder="/home/me/src/project"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button
              className="btn"
              type="button"
              onClick={async () => {
                const f = await backend.pickFolder()
                if (f) setCode(f)
              }}
            >
              Browse
            </button>
          </div>
          <small>
            Read-only. Stored in the project note as <code>code:</code>.
          </small>
        </label>
      )}
      <div className="field">
        <span>Links (Google Docs, specs, designs)</span>
        <ul className="link-list">
          {links.map((l, i) => (
            <li key={i}>
              <span className="tree-name">{l.title}</span>
              <span className="muted tree-name">{l.url}</span>
              <button
                className="icon-btn"
                onClick={() => setLinks(links.filter((_, j) => j !== i))}
                aria-label="Remove"
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
        <div className="row">
          <input
            className="input"
            placeholder="https://docs.google.com/…"
            value={newLink}
            onChange={(e) => setNewLink(e.target.value)}
          />
          <input
            className="input"
            style={{ width: 150 }}
            placeholder="Title"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <button
            className="btn"
            type="button"
            onClick={addLink}
            disabled={!/^https?:\/\//.test(newLink.trim())}
          >
            Add
          </button>
        </div>
      </div>
      <div className="modal-actions">
        <button className="btn ghost" onClick={close}>
          Cancel
        </button>
        <button className="btn primary" onClick={save} disabled={!repoOk}>
          Save
        </button>
      </div>
    </Modal>
  )
}
