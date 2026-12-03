import { useEffect, useState } from 'react'
import {
  CircleDot,
  ExternalLink,
  FileWarning,
  GitCommitHorizontal,
  GitPullRequest,
  Github
} from 'lucide-react'
import { backend } from '@/bridge'
import { FileIcon, fileKind, IMAGE_EXT } from '@/components/FileIcon'
import { Markdown } from '@/components/Markdown'
import { TaskChips } from '@/components/TaskChips'
import type { CanvasNode, FileNode, LinkNode } from '@/lib/canvas'
import { googleKindLabel, parseGoogleDoc } from '@/lib/gdocs'
import { GitHub, findRefs, normalizeRepo, type GhIssue, type GhRepo } from '@/lib/github'
import { basename, extname, stem } from '@/lib/links'
import { parseBoard } from '@/lib/kanban'
import { taskByBlock, toggleTask } from '@/lib/taskOps'
import { useUi } from '@/store/ui'
import { useVault } from '@/store/vault'

export function NodeContent({
  node,
  onTextToggle
}: {
  node: CanvasNode
  onTextToggle: (line: number) => void
}) {
  switch (node.type) {
    case 'text':
      return (
        <div className="node-scroll">
          <Markdown text={node.text} onToggleLine={onTextToggle} />
        </div>
      )
    case 'file':
      return <FileContent node={node} />
    case 'link':
      return <LinkContent node={node} />
    case 'group':
      return null
  }
}

function FileContent({ node }: { node: FileNode }) {
  const index = useVault((s) => s.index)
  const text = useVault((s) => s.contents.get(node.file))
  const exists = index.paths.includes(node.file)
  const sub = node.subpath?.replace(/^#/, '')

  if (!exists)
    return (
      <div className="node-file missing">
        <FileWarning size={16} />
        <div>
          <strong>{basename(node.file)}</strong>
          <p>This file was moved or deleted.</p>
        </div>
      </div>
    )

  if (sub?.startsWith('^') && index.boards.has(node.file)) {
    const task = taskByBlock(index.tasks, node.file, sub.slice(1))
    if (!task)
      return (
        <div className="node-file missing">
          <FileWarning size={16} />
          <div>
            <strong>Task not found</strong>
            <p>It was removed from {stem(node.file)}.</p>
          </div>
        </div>
      )
    return (
      <div className={`node-task${task.checked || task.laneComplete ? ' done' : ''}`}>
        <div className="node-task-head">
          <input
            type="checkbox"
            checked={task.checked}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={() => toggleTask(task)}
            aria-label="Done"
          />
          <button
            className="node-task-title"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() =>
              useUi.getState().openTask({ path: task.path, lane: task.lane, card: task.card })
            }
          >
            {task.meta.title || 'Untitled task'}
          </button>
        </div>
        <TaskChips task={task} showLane />
      </div>
    )
  }

  const kind = fileKind(node.file, index.boards.has(node.file))
  if (kind === 'board' && text !== undefined) {
    const board = parseBoard(text)
    return (
      <div className="node-file">
        <div className="node-file-title">
          <FileIcon kind="board" /> {stem(node.file)}
        </div>
        <div className="mini-board">
          {board.lanes.map((l, i) => (
            <div key={i} className="mini-lane">
              <span>{l.title}</span>
              <b>{l.cards.length}</b>
            </div>
          ))}
        </div>
      </div>
    )
  }
  if (kind === 'note' && text !== undefined) {
    let body = text
    if (sub && !sub.startsWith('^')) {
      // Show only the linked section.
      const lines = text.split('\n')
      const start = lines.findIndex(
        (l) => /^#+\s/.test(l) && l.replace(/^#+\s+/, '').trim() === sub
      )
      if (start >= 0) {
        const level = /^#+/.exec(lines[start])![0].length
        const end = lines.findIndex(
          (l, i) => i > start && /^#+\s/.test(l) && /^#+/.exec(l)![0].length <= level
        )
        body = lines.slice(start, end < 0 ? undefined : end).join('\n')
      }
    }
    return (
      <div className="node-file">
        <div className="node-file-title">
          <FileIcon kind="note" /> {stem(node.file)}
          {sub && <span className="muted"> › {sub}</span>}
        </div>
        <div className="node-scroll">
          <Markdown text={body} sourcePath={node.file} />
        </div>
      </div>
    )
  }
  if (IMAGE_EXT.has(extname(node.file))) return <ImageContent path={node.file} />
  return (
    <div className="node-file">
      <div className="node-file-title">
        <FileIcon kind={kind} /> {basename(node.file)}
      </div>
      <p className="muted">{node.file}</p>
    </div>
  )
}

function ImageContent({ path }: { path: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    backend
      .call<string>({ op: 'readBinary', path })
      .then((b64) => {
        const ext = extname(path)
        const mime = ext === 'svg' ? 'image/svg+xml' : `image/${ext === 'jpg' ? 'jpeg' : ext}`
        if (live) setSrc(`data:${mime};base64,${b64}`)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [path])
  return src ? (
    <img className="node-image" src={src} alt={basename(path)} draggable={false} />
  ) : null
}

function useGitHub<T>(load: (gh: GitHub) => Promise<T>, key: string | null) {
  const token = useUi((s) => s.settings.githubToken)
  const [state, setState] = useState<{ data?: T; error?: string }>({})
  useEffect(() => {
    if (!key) return
    let live = true
    load(new GitHub(token || undefined))
      .then((data) => live && setState({ data }))
      .catch((e) => live && setState({ error: String(e.message ?? e) }))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, token])
  return state
}

function LinkContent({ node }: { node: LinkNode }) {
  const url = node.url
  const gdoc = parseGoogleDoc(url)
  const ghRef = /github\.com/.test(url) ? findRefs(url)[0] : undefined
  const ghRepo =
    !ghRef && /^https?:\/\/(www\.)?github\.com\/[^/]+\/[^/]+\/?$/.test(url)
      ? normalizeRepo(url)
      : null

  if (gdoc)
    return (
      <div className="node-link">
        <div className={`node-link-badge g-${gdoc.kind}`}>{googleKindLabel[gdoc.kind]}</div>
        <strong className="node-link-title">Open in Shipyard to read or import</strong>
        <span className="node-link-url">{url.replace(/^https:\/\//, '').slice(0, 60)}</span>
      </div>
    )
  if (ghRef?.kind === 'issue')
    return <IssueContent repo={ghRef.repo} number={ghRef.number!} url={url} />
  if (ghRef?.kind === 'commit')
    return (
      <div className="node-link">
        <div className="node-link-badge">
          <GitCommitHorizontal size={13} /> Commit
        </div>
        <strong className="node-link-title">
          {ghRef.repo}@{ghRef.sha?.slice(0, 7)}
        </strong>
      </div>
    )
  if (ghRepo) return <RepoContent repo={ghRepo} />
  let host = url
  try {
    host = new URL(url).host
  } catch {
    /* keep raw */
  }
  return (
    <div className="node-link">
      <div className="node-link-badge">
        <ExternalLink size={12} /> {host}
      </div>
      <span className="node-link-url">{url}</span>
    </div>
  )
}

function RepoContent({ repo }: { repo: string }) {
  const { data, error } = useGitHub<GhRepo>((gh) => gh.repo(repo), repo)
  return (
    <div className="node-link">
      <div className="node-link-badge">
        <Github size={12} /> Repository
      </div>
      <strong className="node-link-title">{repo}</strong>
      {data && <span className="muted">{data.description ?? 'No description'}</span>}
      {data && (
        <span className="node-link-url">
          {data.open_issues_count} open issues · {data.default_branch}
        </span>
      )}
      {error && <span className="muted">{error}</span>}
    </div>
  )
}

function IssueContent({ repo, number, url }: { repo: string; number: number; url: string }) {
  const { data, error } = useGitHub<GhIssue>((gh) => gh.issue(repo, number), `${repo}#${number}`)
  const isPr = /\/pull\//.test(url) || !!data?.pull_request
  return (
    <div className="node-link">
      <div className={`node-link-badge ${data?.state === 'closed' ? 'closed' : 'open'}`}>
        {isPr ? <GitPullRequest size={12} /> : <CircleDot size={12} />} {repo}#{number}
      </div>
      <strong className="node-link-title">
        {data?.title ?? (error ? 'Could not load' : 'Loading…')}
      </strong>
      {data && (
        <span className="muted">
          {data.state === 'open' ? 'Open' : 'Closed'} · {data.comments} comments
        </span>
      )}
    </div>
  )
}
