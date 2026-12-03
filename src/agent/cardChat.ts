/**
 * Chat inside a comm: card. Each agent reply is one line starting with the
 * agent's emoji (or "@id"), everything else the user writes:
 *
 *   comm: why is the build slow?
 *   🦀: The test step reinstalls dependencies on every run…
 *   can we cache them?
 */

import type { AgentDef } from '../settings'

export const PLACEHOLDER = '⏳ thinking…'
const COMM_PREFIX = /^\s*comm(?:\s*[@(]\s*([\w.-]+)\s*\)?)?\s*:\s*/i
const VS16 = /️/g

export type LineMatcher = (
  line: string
) => { agent: string; prefixLength: number; text: string } | null

export function makeMatcher(agents: AgentDef[]): LineMatcher {
  const byEmoji = agents
    .filter((a) => a.emoji && a.emoji.trim())
    .map((a) => ({ id: a.id, emoji: a.emoji.trim().replace(VS16, '') }))
    .sort((x, y) => y.emoji.length - x.emoji.length)
  const ids = new Set(agents.map((a) => a.id.toLowerCase()))
  return (line) => {
    const legacy = /^@([\w.-]+):\s?/.exec(line)
    if (legacy && ids.has(legacy[1].toLowerCase()))
      return {
        agent: legacy[1].toLowerCase(),
        prefixLength: legacy[0].length,
        text: line.slice(legacy[0].length)
      }
    const plain = line.replace(VS16, '')
    for (const a of byEmoji) {
      if (!plain.startsWith(a.emoji)) continue
      const rest = /^\s*:\s?/.exec(plain.slice(a.emoji.length))
      if (!rest) continue
      let consumed = 0
      let i = 0
      const want = a.emoji.length + rest[0].length
      while (consumed < want && i < line.length) {
        if (line[i] !== '️') consumed++
        i++
      }
      while (line[i] === '️') i++
      return { agent: a.id, prefixLength: i, text: line.slice(i) }
    }
    return null
  }
}

export function markerFor(a: AgentDef): string {
  return a.emoji && a.emoji.trim() ? a.emoji.trim() : `@${a.id}`
}

export interface CardChat {
  agent?: string
  messages: { role: 'you' | 'agent'; agent?: string; text: string }[]
  pending: string
  busy: boolean
  replies: number
}

export function parseCardChat(text: string, match: LineMatcher): CardChat | null {
  const m = COMM_PREFIX.exec(text)
  if (!m) return null
  const lines = text.slice(m[0].length).split('\n')
  const messages: CardChat['messages'] = []
  let buf: string[] = []
  let busy = false
  const flush = () => {
    const t = buf.join('\n').trim()
    if (t) messages.push({ role: 'you', text: t })
    buf = []
  }
  for (const line of lines) {
    const a = match(line)
    if (a) {
      flush()
      busy = a.text.startsWith('⏳')
      messages.push({ role: 'agent', agent: a.agent, text: a.text.trim() })
    } else {
      buf.push(line)
      if (line.trim()) busy = false
    }
  }
  const pending = buf.join('\n').trim()
  return {
    agent: m[1]?.toLowerCase(),
    messages,
    pending,
    busy: busy && !pending,
    replies: messages.filter((x) => x.role === 'agent' && !x.text.startsWith('⏳')).length
  }
}

export function appendPlaceholder(text: string, marker: string): string {
  return `${text.replace(/\s+$/, '')}\n${marker}: ${PLACEHOLDER}`
}

export function flattenReply(reply: string): string {
  return reply
    .split('\n')
    .map((l) =>
      l
        .trim()
        .replace(/^[-*+]\s+/, '• ')
        .replace(/^#{1,6}\s+/, '')
    )
    .filter(Boolean)
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function replaceAgentLine(
  text: string,
  match: LineMatcher,
  line: string,
  startsWith = '⏳'
): string | null {
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const a = match(lines[i])
    if (a && a.text.startsWith(startsWith)) {
      lines[i] = line
      return lines.join('\n')
    }
  }
  return null
}

export function fillPlaceholder(
  text: string,
  marker: string,
  reply: string,
  match: LineMatcher
): string {
  const line = `${marker}: ${flattenReply(reply) || '_(no reply)_'}`
  return replaceAgentLine(text, match, line) ?? `${text.replace(/\s+$/, '')}\n${line}`
}

export function estimateHeight(text: string, width: number): number {
  const perLine = Math.max(20, Math.floor((width - 40) / 9.5))
  const rows = text
    .split('\n')
    .reduce((acc, l) => acc + Math.max(1, Math.ceil(l.length / perLine)), 0)
  return Math.min(900, Math.max(80, 48 + rows * 28))
}

/** The smallest single edit turning `a` into `b`, so a user's cursor survives. */
export function minimalChange(a: string, b: string) {
  if (a === b) return null
  let s = 0
  while (s < a.length && s < b.length && a[s] === b[s]) s++
  let ea = a.length
  let eb = b.length
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--
    eb--
  }
  return { from: s, to: ea, insert: b.slice(s, eb) }
}
