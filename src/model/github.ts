/**
 * GitHub: finding issue, pull request and commit references in text, and
 * reading repositories through the REST API (which allows browser calls).
 *
 *   https://github.com/owner/repo/issues/12   (also /pull/12, /commit/<sha>)
 *   owner/repo#12      issue or pull request
 *   owner/repo@1a2b3c4 commit
 *   #12                in the project's own repository
 */

export interface GitRef {
  kind: 'issue' | 'commit'
  repo: string
  number?: number
  sha?: string
}

const REPO = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}'
const REPO_RE = new RegExp(`^${REPO}$`)

export function normalizeRepo(value: string | undefined | null): string | null {
  if (!value) return null
  let v = String(value).trim()
  v = v.replace(/^git@github\.com:/i, '').replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '')
  v = v
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
  const [owner, repo] = v.split('/')
  if (!owner || !repo) return null
  const out = `${owner}/${repo}`
  return REPO_RE.test(out) ? out : null
}

export function findRefs(text: string, defaultRepo?: string | null): GitRef[] {
  const out: GitRef[] = []
  const seen = new Set<string>()
  const add = (r: GitRef) => {
    const key = `${r.kind}:${r.repo.toLowerCase()}:${r.number ?? r.sha}`
    if (!seen.has(key)) {
      seen.add(key)
      out.push(r)
    }
  }
  const urlRe = new RegExp(
    `https?://(?:www\\.)?github\\.com/(${REPO})/(issues|pull|commit)/([0-9a-f]+)`,
    'gi'
  )
  let stripped = text.replace(urlRe, (_m, repo: string, kind: string, id: string) => {
    if (kind === 'commit') add({ kind: 'commit', repo, sha: id })
    else add({ kind: 'issue', repo, number: Number(id) })
    return ' '
  })
  const shortRe = new RegExp(`(^|[\\s(])(${REPO})(#\\d+|@[0-9a-f]{7,40})\\b`, 'g')
  stripped = stripped.replace(shortRe, (_m, pre: string, repo: string, tail: string) => {
    if (tail.startsWith('#')) add({ kind: 'issue', repo, number: Number(tail.slice(1)) })
    else add({ kind: 'commit', repo, sha: tail.slice(1) })
    return pre
  })
  if (defaultRepo) {
    for (const m of stripped.matchAll(/(^|[\s(])#(\d+)\b/g))
      add({ kind: 'issue', repo: defaultRepo, number: Number(m[2]) })
  }
  return out
}

export const refUrl = (r: GitRef) =>
  r.kind === 'commit'
    ? `https://github.com/${r.repo}/commit/${r.sha}`
    : `https://github.com/${r.repo}/issues/${r.number}`

export const refLabel = (r: GitRef, defaultRepo?: string | null) => {
  const same = defaultRepo && defaultRepo.toLowerCase() === r.repo.toLowerCase()
  return r.kind === 'commit'
    ? `${same ? '' : r.repo + '@'}${r.sha?.slice(0, 7)}`
    : `${same ? '' : r.repo}#${r.number}`
}

// ── API ──

export class GitHubError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message)
  }
}

export class GitHub {
  constructor(private token?: string) {}

  private cache = new Map<string, { at: number; data: unknown }>()

  async get<T>(path: string, ttl = 60_000): Promise<T> {
    const hit = this.cache.get(path)
    if (hit && Date.now() - hit.at < ttl) return hit.data as T
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json' }
    if (this.token) headers.Authorization = `Bearer ${this.token}`
    const res = await fetch(`https://api.github.com${path}`, { headers })
    if (!res.ok) {
      let message = `GitHub answered ${res.status}`
      if (res.status === 404)
        message = 'Not found. Check the repository name, or add a token for private repositories.'
      if (res.status === 401) message = 'The GitHub token was rejected. Update it in Settings.'
      if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')
        message = 'GitHub rate limit reached. Add a token in Settings to raise it.'
      throw new GitHubError(message, res.status)
    }
    const data = (await res.json()) as T
    this.cache.set(path, { at: Date.now(), data })
    return data
  }

  repo(repo: string) {
    return this.get<GhRepo>(`/repos/${repo}`)
  }
  issues(repo: string, state: 'open' | 'closed' | 'all' = 'open') {
    return this.get<GhIssue[]>(`/repos/${repo}/issues?state=${state}&per_page=50`)
  }
  issue(repo: string, n: number) {
    return this.get<GhIssue>(`/repos/${repo}/issues/${n}`, 300_000)
  }
  commits(repo: string) {
    return this.get<GhCommit[]>(`/repos/${repo}/commits?per_page=30`)
  }
  commit(repo: string, sha: string) {
    return this.get<GhCommit>(`/repos/${repo}/commits/${sha}`, 3_600_000)
  }
  tree(repo: string, ref: string) {
    return this.get<{ tree: GhTreeEntry[]; truncated: boolean }>(
      `/repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
      300_000
    )
  }
  async file(repo: string, path: string, ref: string): Promise<string> {
    const data = await this.get<{ content?: string; encoding?: string; size: number }>(
      `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`,
      300_000
    )
    if (!data.content) throw new GitHubError('This file is too large to show here.', 413)
    const bin = atob(data.content.replace(/\n/g, ''))
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  }
}

export interface GhRepo {
  full_name: string
  description: string | null
  default_branch: string
  html_url: string
  stargazers_count: number
  open_issues_count: number
  private: boolean
}
export interface GhIssue {
  number: number
  title: string
  state: 'open' | 'closed'
  html_url: string
  user: { login: string } | null
  labels: { name: string; color: string }[]
  pull_request?: unknown
  updated_at: string
  comments: number
  body?: string | null
}
export interface GhCommit {
  sha: string
  html_url: string
  commit: { message: string; author: { name: string; date: string } | null }
  author: { login: string } | null
}
export interface GhTreeEntry {
  path: string
  type: 'blob' | 'tree' | 'commit'
  size?: number
}
