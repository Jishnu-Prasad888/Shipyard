import { useMemo } from 'react'
import { formatDistanceToNow, parseISO, differenceInCalendarDays } from 'date-fns'
import { FilePlus2, Network, Plus, Sparkles } from 'lucide-react'
import { FileIcon, fileKind } from '@/components/FileIcon'
import { TaskChips } from '@/components/TaskChips'
import { addExampleProject, createProject, newNote, openPath, openProject } from '@/lib/actions'
import { resolveColor } from '@/lib/canvas'
import { dueLabel } from '@/lib/dates'
import { extname, stem } from '@/lib/links'
import { toggleTask } from '@/lib/taskOps'
import { projectProgress, type TaskItem } from '@/lib/vaultIndex'
import { useUi } from '@/store/ui'
import { useVault } from '@/store/vault'

export function HomeView() {
  const index = useVault((s) => s.index)
  const entries = useVault((s) => s.entries)
  const source = useVault((s) => s.source)

  const { late, today, week } = useMemo(() => {
    const now = new Date()
    const open = index.tasks.filter((t) => t.meta.due && !t.checked && !t.laneComplete)
    const diff = (t: TaskItem) => differenceInCalendarDays(parseISO(t.meta.due!), now)
    const sort = (a: TaskItem, b: TaskItem) => a.meta.due!.localeCompare(b.meta.due!)
    return {
      late: open.filter((t) => diff(t) < 0).sort(sort),
      today: open.filter((t) => diff(t) === 0).sort(sort),
      week: open.filter((t) => diff(t) > 0 && diff(t) <= 7).sort(sort)
    }
  }, [index.tasks])

  const recent = useMemo(
    () =>
      entries
        .filter((e) => e.kind === 'file' && ['md', 'canvas'].includes(extname(e.path)))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 8),
    [entries]
  )

  const openTask = (t: TaskItem) =>
    t.source === 'board'
      ? useUi.getState().openTask({ path: t.path, lane: t.lane, card: t.card })
      : openPath(t.path)

  const projectName = (t: TaskItem) => index.projects.find((p) => p.path === t.project)?.name

  const empty = index.projects.length === 0 && entries.filter((e) => e.kind === 'file').length === 0

  if (empty)
    return (
      <div className="home">
        <div className="welcome">
          <h1>{source?.active?.label ?? 'Your vault'} is empty</h1>
          <p>
            Projects live as plain files here: a note, a board and a canvas map per project,
            readable in Obsidian or any editor.
          </p>
          <div className="row">
            <button className="btn primary" onClick={() => createProject()}>
              <Plus size={14} /> New project
            </button>
            <button className="btn" onClick={addExampleProject}>
              <Sparkles size={14} /> Add an example project
            </button>
            <button className="btn ghost" onClick={() => newNote('')}>
              <FilePlus2 size={14} /> New note
            </button>
          </div>
        </div>
      </div>
    )

  const taskRow = (t: TaskItem) => (
    <li key={t.key} className="home-task">
      <input type="checkbox" checked={t.checked} onChange={() => toggleTask(t)} aria-label="Done" />
      <button className="home-task-title" onClick={() => openTask(t)}>
        {t.meta.title}
      </button>
      <span className="muted home-task-where">{projectName(t) ?? stem(t.path)}</span>
      <TaskChips task={{ ...t, meta: { ...t.meta, tags: [] } }} />
    </li>
  )

  return (
    <div className="home">
      <div className="home-col">
        <section className="home-section">
          <header>
            <h2>Due</h2>
          </header>
          {!late.length && !today.length && !week.length ? (
            <p className="muted">Nothing due in the next week.</p>
          ) : (
            <>
              {late.length > 0 && (
                <>
                  <h3 className="home-sub late">Overdue</h3>
                  <ul className="home-tasks">{late.map(taskRow)}</ul>
                </>
              )}
              {today.length > 0 && (
                <>
                  <h3 className="home-sub">Today</h3>
                  <ul className="home-tasks">{today.map(taskRow)}</ul>
                </>
              )}
              {week.length > 0 && (
                <>
                  <h3 className="home-sub">Next 7 days</h3>
                  <ul className="home-tasks">{week.map(taskRow)}</ul>
                </>
              )}
            </>
          )}
        </section>

        <section className="home-section">
          <header>
            <h2>Projects</h2>
            <button className="btn small" onClick={() => createProject()}>
              <Plus size={13} /> New project
            </button>
          </header>
          <div className="project-cards">
            {index.projects.map((p) => {
              const { done, total } = projectProgress(index, p)
              const next = index.tasks
                .filter((t) => t.project === p.path && t.meta.due && !t.checked && !t.laneComplete)
                .sort((a, b) => a.meta.due!.localeCompare(b.meta.due!))[0]
              const color = resolveColor(p.color) ?? 'var(--hull)'
              return (
                <button
                  key={p.path}
                  className="project-card"
                  style={{ ['--proj' as string]: color }}
                  onClick={(e) => openProject(p.path, 'map', e.ctrlKey || e.metaKey)}
                >
                  <span className="project-card-name">{p.name}</span>
                  <span className="project-card-desc">
                    {p.description.split('\n')[0] || 'No description yet'}
                  </span>
                  <span className="progress">
                    <i style={{ width: total ? `${(done / total) * 100}%` : 0 }} />
                  </span>
                  <span className="project-card-meta">
                    <span>{total ? `${done} of ${total} done` : 'No tasks yet'}</span>
                    {next && <span>Next: {dueLabel(next.meta.due!)}</span>}
                  </span>
                </button>
              )
            })}
            {!index.projects.length && (
              <p className="muted">
                No projects yet.{' '}
                <button className="link-btn" onClick={addExampleProject}>
                  Add an example
                </button>{' '}
                to see how one is laid out.
              </p>
            )}
          </div>
        </section>
      </div>

      <aside className="home-side">
        <section className="home-section">
          <header>
            <h2>Recent</h2>
          </header>
          <ul className="recent">
            {recent.map((e) => (
              <li key={e.path}>
                <button
                  onClick={(ev) =>
                    useUi
                      .getState()
                      .open({ kind: 'file', path: e.path }, { newTab: ev.ctrlKey || ev.metaKey })
                  }
                >
                  <FileIcon kind={fileKind(e.path, index.boards.has(e.path))} />
                  <span className="tree-name">{stem(e.path)}</span>
                  <span className="muted">{formatDistanceToNow(e.mtime)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <button className="graph-teaser" onClick={() => useUi.getState().open({ kind: 'graph' })}>
          <Network size={18} />
          <span>
            <strong>Graph</strong>
            <span className="muted">
              {index.graph.nodes.length} notes, {index.graph.edges.length} links
            </span>
          </span>
        </button>
      </aside>
    </div>
  )
}
