import { useEffect, useMemo, useState } from 'react'
import {
  CircleDot,
  ExternalLink,
  GitCommitHorizontal,
  GitPullRequest,
  Plus,
  Star
} from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { backend } from '@/bridge'
import { GitHub, type GhCommit, type GhIssue, type GhRepo } from '@/lib/github'
import { addTask, projectBoard } from '@/lib/taskOps'
import { useUi } from '@/store/ui'
import { useVault } from '@/store/vault'
import { GitHubCode } from './CodeBrowser'

type Tab = 'issues' | 'pulls' | 'commits' | 'code'

export function GitHubPanel({ repo, projectPath }: { repo: string; projectPath?: string }) {
  const token = useUi((s) => s.settings.githubToken)
  const gh = useMemo(() => new GitHub(token || undefined), [token])
  const [tab, setTab] = useState<Tab>('issues')
  const [info, setInfo] = useState<GhRepo | null>(null)
  const [issues, setIssues] = useState<GhIssue[] | null>(null)
  const [commits, setCommits] = useState<GhCommit[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const tasks = useVault((s) => s.index.tasks)

  useEffect(() => {
    let live = true
    setError(null)
    gh.repo(repo)
      .then((r) => live && setInfo(r))
      .catch((e) => live && setError(e.message))
    gh.issues(repo, 'open')
      .then((i) => live && setIssues(i))
      .catch((e) => live && setError(e.message))
    gh.commits(repo)
      .then((c) => live && setCommits(c))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [gh, repo])

  const tracked = useMemo(() => {
    const s = new Set<string>()
    const re = new RegExp(`(?:${repo.replace('/', '\\/')})?#(\\d+)`, 'gi')
    for (const t of tasks)
      if (!projectPath || t.project === projectPath)
        for (const m of t.text.matchAll(re)) s.add(m[1])
    return s
  }, [tasks, repo, projectPath])

  const makeTask = async (i: GhIssue) => {
    const board = await projectBoard(projectPath, projectPath ?? '')
    const added = await addTask(board, `${i.title} ${repo}#${i.number}`)
    if (added) useUi.getState().toast(`Added “${i.title}” to the board`)
  }

  const list = (issues ?? []).filter((i) => (tab === 'pulls' ? !!i.pull_request : !i.pull_request))

  return (
    <div className="gh">
      <header className="gh-head">
        <div>
          <h2>
            <button
              className="link-btn"
              onClick={() => backend.openExternal(`https://github.com/${repo}`)}
            >
              {repo}
            </button>
          </h2>
          {info?.description && <p className="muted">{info.description}</p>}
        </div>
        {info && (
          <div className="gh-stats">
            <span>
              <Star size={13} /> {info.stargazers_count}
            </span>
            <span>{info.default_branch}</span>
            {info.private && <span className="chip">Private</span>}
          </div>
        )}
      </header>
      <nav className="segmented gh-tabs">
        {(['issues', 'pulls', 'commits', 'code'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'issues'
              ? 'Issues'
              : t === 'pulls'
                ? 'Pull requests'
                : t === 'commits'
                  ? 'Commits'
                  : 'Code'}
          </button>
        ))}
      </nav>
      {error && tab !== 'code' && (
        <div className="notice">
          {error}{' '}
          <button className="link-btn" onClick={() => useUi.getState().open({ kind: 'settings' })}>
            Open settings
          </button>
        </div>
      )}
      {tab === 'code' ? (
        <div className="gh-code">
          <GitHubCode repo={repo} />
        </div>
      ) : tab === 'commits' ? (
        <ul className="gh-list">
          {(commits ?? []).map((c) => (
            <li key={c.sha}>
              <GitCommitHorizontal size={15} className="muted" />
              <div className="gh-item">
                <button className="gh-title" onClick={() => backend.openExternal(c.html_url)}>
                  {c.commit.message.split('\n')[0]}
                </button>
                <span className="muted">
                  {c.sha.slice(0, 7)} · {c.author?.login ?? c.commit.author?.name}
                  {c.commit.author?.date &&
                    ` · ${formatDistanceToNow(new Date(c.commit.author.date))} ago`}
                </span>
              </div>
            </li>
          ))}
          {commits && !commits.length && <p className="muted pad">No commits.</p>}
        </ul>
      ) : (
        <ul className="gh-list">
          {issues === null && !error && <p className="muted pad">Loading…</p>}
          {issues && !list.length && (
            <p className="muted pad">No open {tab === 'pulls' ? 'pull requests' : 'issues'}.</p>
          )}
          {list.map((i) => (
            <li key={i.number}>
              {i.pull_request ? (
                <GitPullRequest size={15} className="ref-open" />
              ) : (
                <CircleDot size={15} className="ref-open" />
              )}
              <div className="gh-item">
                <button className="gh-title" onClick={() => backend.openExternal(i.html_url)}>
                  {i.title}
                </button>
                <span className="muted">
                  #{i.number} · {i.user?.login} · updated{' '}
                  {formatDistanceToNow(new Date(i.updated_at))} ago
                </span>
                {i.labels.length > 0 && (
                  <div className="chips">
                    {i.labels.map((l) => (
                      <span
                        key={l.name}
                        className="chip"
                        style={{ boxShadow: `inset 3px 0 0 #${l.color}` }}
                      >
                        {l.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              {tracked.has(String(i.number)) ? (
                <span className="chip tag">On the board</span>
              ) : (
                <button
                  className="btn small"
                  onClick={() => makeTask(i)}
                  title="Add as a card on the board"
                >
                  <Plus size={13} /> Task
                </button>
              )}
              <button
                className="icon-btn"
                onClick={() => backend.openExternal(i.html_url)}
                aria-label="Open on GitHub"
              >
                <ExternalLink size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
