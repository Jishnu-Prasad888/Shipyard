/**
 * Thread notes: a conversation between the user and an agent, as callouts.
 *
 *   > [!you] You · 2026-12-03 17:12
 *   > What does this module do?
 *
 *   > [!agent|claude] Claude · 2026-12-03 17:13
 *   > It parses…
 */

const CALLOUT_RE = /^>\s*\[!(you|agent)(?:\|([\w.-]+))?\][+-]?\s*(.*)$/i
const COMMENT_LINE_RE = /^\s*%%.*%%\s*$/

export const REPLY_HINT =
  '%% Write your reply below, then click ✉ on the card or run “Shipyard: Send reply” (Ctrl/Cmd+Enter). %%'

export interface ThreadMessage {
  role: 'you' | 'agent'
  agent?: string
  header: string
  body: string
}

export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function quote(body: string): string {
  return body
    .replace(/\s+$/, '')
    .split('\n')
    .map((l) => (l.length ? `> ${l}` : '>'))
    .join('\n')
}

export function formatMessage(
  role: 'you' | 'agent',
  name: string,
  body: string,
  agentId?: string,
  when = new Date()
) {
  const tag = role === 'you' ? '[!you]' : `[!agent|${agentId ?? 'agent'}]`
  return `> ${tag} ${name} · ${stamp(when)}\n${quote(body || '_(empty)_')}`
}

function frontmatterEnd(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return 0
  for (let i = 1; i < lines.length; i++) if (lines[i].trim() === '---') return i + 1
  return 0
}

export function parseThread(md: string) {
  const lines = md.split('\n')
  const fmEnd = frontmatterEnd(lines)
  const messages: ThreadMessage[] = []
  let insertAt = -1
  let i = fmEnd
  while (i < lines.length) {
    const m = CALLOUT_RE.exec(lines[i])
    if (!m) {
      i++
      continue
    }
    const body: string[] = []
    let j = i + 1
    while (j < lines.length && lines[j].startsWith('>')) {
      body.push(lines[j].replace(/^> ?/, ''))
      j++
    }
    messages.push({
      role: m[1].toLowerCase() as 'you' | 'agent',
      agent: m[2]?.toLowerCase(),
      header: m[3].trim(),
      body: body.join('\n').trim()
    })
    insertAt = j
    i = j
  }
  if (insertAt < 0) {
    insertAt = fmEnd
    while (
      insertAt < lines.length &&
      (lines[insertAt].startsWith('#') || lines[insertAt].trim() === '')
    )
      insertAt++
  }
  const pending = lines
    .slice(insertAt)
    .filter((l) => !COMMENT_LINE_RE.test(l))
    .join('\n')
    .trim()
  return { frontmatterEnd: fmEnd, messages, insertAt, pending }
}

export function insertMessage(md: string, message: string): string {
  const p = parseThread(md)
  const lines = md.split('\n')
  const before = lines.slice(0, p.insertAt).join('\n').replace(/\s+$/, '')
  const after = lines.slice(p.insertAt).join('\n').replace(/^\s+/, '')
  return `${before}\n\n${message}\n\n${after || REPLY_HINT + '\n'}`
}

export function commitPending(md: string, userName = 'You', when = new Date()) {
  const p = parseThread(md)
  if (!p.pending) return null
  const lines = md.split('\n')
  const before = lines.slice(0, p.insertAt).join('\n').replace(/\s+$/, '')
  const msg = formatMessage('you', userName, p.pending, undefined, when)
  return { md: `${before}\n\n${msg}\n\n${REPLY_HINT}\n`, text: p.pending }
}

const yamlStr = (s: string) => JSON.stringify(s)

export interface NewThread {
  title: string
  agentId: string
  canvas: string
  node: string
  context: string[]
  userText: string
  userName?: string
  /** What the thread is about outside a canvas: a task, project or issue. */
  about?: string
  when?: Date
}

export function buildThread(t: NewThread): string {
  const when = t.when ?? new Date()
  const fm = [
    '---',
    'shipyard: thread',
    `agent: ${t.agentId}`,
    `canvas: ${yamlStr(t.canvas)}`,
    `node: ${yamlStr(t.node)}`,
    `context: [${t.context.map(yamlStr).join(', ')}]`,
    ...(t.about ? [`about: ${yamlStr(t.about)}`] : []),
    'status: agent-working',
    `created: ${yamlStr(stamp(when))}`,
    '---'
  ].join('\n')
  return `${fm}\n# 💬 ${t.title}\n\n${formatMessage('you', t.userName ?? 'You', t.userText, undefined, when)}\n\n${REPLY_HINT}\n`
}

export function transcript(messages: ThreadMessage[], agentName: (id?: string) => string): string {
  return messages
    .map(
      (m) =>
        `### ${m.role === 'you' ? 'User' : agentName(m.agent)} (${m.header.split('·').pop()?.trim() ?? ''})\n${m.body}`
    )
    .join('\n\n')
}
