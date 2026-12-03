import { useEffect, useMemo, useRef } from 'react'
import MarkdownIt from 'markdown-it'
import hljs from 'highlight.js/lib/common'
import { backend } from '@/bridge'
import { newNote, openPath } from '@/lib/actions'
import { tagColor } from '@/lib/colors'
import { dirname, extname } from '@/lib/links'
import { useUi } from '@/store/ui'
import { useVault } from '@/store/vault'
import { IMAGE_EXT } from './FileIcon'

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  )

function createRenderer() {
  const md: MarkdownIt = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
    highlight(code, lang) {
      try {
        const out =
          lang && hljs.getLanguage(lang)
            ? hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
            : escapeHtml(code)
        return `<pre class="code"><code class="hljs">${out}</code></pre>`
      } catch {
        return ''
      }
    }
  })

  // [[target#sub|alias]] and ![[embed]]
  md.inline.ruler.before('link', 'wikilink', (state, silent) => {
    const src = state.src
    let pos = state.pos
    const embed = src.charCodeAt(pos) === 0x21 /* ! */
    if (embed) pos++
    if (src.slice(pos, pos + 2) !== '[[') return false
    const end = src.indexOf(']]', pos + 2)
    if (end < 0) return false
    const inner = src.slice(pos + 2, end)
    if (inner.includes('\n') || !inner.trim()) return false
    if (!silent) {
      const [targetPart, alias] = inner.split('|')
      const token = state.push(embed ? 'wiki_embed' : 'wikilink', '', 0)
      token.meta = { target: targetPart.trim(), alias: alias?.trim() }
    }
    state.pos = end + 2
    return true
  })
  md.renderer.rules.wikilink = (tokens, i) => {
    const { target, alias } = tokens[i].meta
    const label = alias || target.replace(/#\^?/, ' › ')
    return `<a href="#" class="wikilink" data-target="${escapeHtml(target)}">${escapeHtml(label)}</a>`
  }
  md.renderer.rules.wiki_embed = (tokens, i) => {
    const { target, alias } = tokens[i].meta
    const ext = extname(target.split('#')[0])
    if (IMAGE_EXT.has(ext))
      return `<img class="embed-img" data-embed="${escapeHtml(target)}" alt="${escapeHtml(alias ?? target)}"/>`
    return `<a href="#" class="wikilink embed" data-target="${escapeHtml(target)}">${escapeHtml(alias || target)}</a>`
  }

  // #tags
  md.inline.ruler.after('wikilink', 'tag', (state, silent) => {
    const src = state.src
    const pos = state.pos
    if (src.charCodeAt(pos) !== 0x23) return false
    if (pos > 0 && !/\s|\(/.test(src[pos - 1])) return false
    const m = /^#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/u.exec(src.slice(pos))
    if (!m) return false
    if (!silent) {
      const t = state.push('tag', '', 0)
      t.content = m[1]
    }
    state.pos += m[0].length
    return true
  })
  md.renderer.rules.tag = (tokens, i) =>
    `<span class="md-tag" style="--tag:${tagColor(tokens[i].content)}">#${escapeHtml(tokens[i].content)}</span>`

  // Board/task metadata shown as chips instead of raw syntax.
  md.inline.ruler.after('tag', 'kanban_date', (state, silent) => {
    const m = /^@\{(\d{4}-\d{2}-\d{2})\}/.exec(state.src.slice(state.pos))
    if (!m) return false
    if (!silent) state.push('kdate', '', 0).content = m[1]
    state.pos += m[0].length
    return true
  })
  md.renderer.rules.kdate = (tokens, i) => `<span class="md-date">${tokens[i].content}</span>`

  // - [ ] task lists, with the source line for toggling.
  md.core.ruler.after('inline', 'tasklist', (state) => {
    const tokens = state.tokens
    for (let i = 2; i < tokens.length; i++) {
      const inline = tokens[i]
      if (
        inline.type !== 'inline' ||
        tokens[i - 1].type !== 'paragraph_open' ||
        tokens[i - 2].type !== 'list_item_open'
      )
        continue
      const m = /^\[([ xX])\]\s/.exec(inline.content)
      if (!m) continue
      const first = inline.children?.[0]
      if (!first || first.type !== 'text') continue
      first.content = first.content.replace(/^\[([ xX])\]\s/, '')
      const box = new state.Token('html_inline', '', 0)
      const line = tokens[i - 2].map?.[0] ?? -1
      box.content = `<input type="checkbox" class="md-check" data-line="${line}" ${m[1] !== ' ' ? 'checked' : ''}/>`
      inline.children!.unshift(box)
      tokens[i - 2].attrJoin('class', 'task-item')
    }
  })

  // Strip front matter and block ids from display.
  const render = (text: string) => {
    let body = text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, (m) =>
      '\n'.repeat(m.split('\n').length - 1)
    )
    body = body.replace(/\s\^[A-Za-z0-9-]+\s*$/gm, '')
    return md.render(body)
  }
  return render
}

let renderer: ((text: string) => string) | null = null
export function renderMarkdown(text: string): string {
  renderer ??= createRenderer()
  return renderer(text)
}

const imageCache = new Map<string, string>()

export function Markdown({
  text,
  sourcePath = '',
  className = '',
  onToggleLine
}: {
  text: string
  sourcePath?: string
  className?: string
  /** Called with the 0-based source line of a clicked checkbox. */
  onToggleLine?: (line: number) => void
}) {
  const html = useMemo(() => renderMarkdown(text), [text])
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const { resolver } = useVault.getState().index
    el.querySelectorAll<HTMLAnchorElement>('a.wikilink').forEach((a) => {
      const target = (a.dataset.target ?? '').split('#')[0]
      if (target && !resolver.resolve(target, sourcePath)) a.classList.add('unresolved')
    })
    el.querySelectorAll<HTMLImageElement>('img[data-embed]').forEach(async (img) => {
      const path = resolver.resolve(img.dataset.embed!.split('#')[0], sourcePath)
      if (!path) return
      if (!imageCache.has(path)) {
        try {
          const b64 = await backend.call<string>({ op: 'readBinary', path })
          const ext = extname(path)
          const mime = ext === 'svg' ? 'image/svg+xml' : `image/${ext === 'jpg' ? 'jpeg' : ext}`
          imageCache.set(path, `data:${mime};base64,${b64}`)
        } catch {
          return
        }
      }
      img.src = imageCache.get(path)!
    })
    el.querySelectorAll<HTMLInputElement>('input.md-check').forEach((box) => {
      box.disabled = !onToggleLine
    })
  }, [html, sourcePath, onToggleLine])

  return (
    <div
      ref={ref}
      className={`md ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const target = e.target as HTMLElement
        const box = target.closest('input.md-check') as HTMLInputElement | null
        if (box && onToggleLine) {
          e.preventDefault()
          e.stopPropagation()
          onToggleLine(Number(box.dataset.line))
          return
        }
        const a = target.closest('a') as HTMLAnchorElement | null
        if (!a) return
        e.preventDefault()
        e.stopPropagation()
        if (a.classList.contains('wikilink')) {
          const raw = a.dataset.target ?? ''
          const [file, sub] = raw.split('#')
          const { resolver } = useVault.getState().index
          const path = file ? resolver.resolve(file, sourcePath) : sourcePath
          if (path) openPath(path, { newTab: e.ctrlKey || e.metaKey, focus: sub })
          else if (file) newNote(dirname(sourcePath), file)
          return
        }
        const href = a.getAttribute('href') ?? ''
        if (/^https?:\/\//.test(href)) openUrl(href)
      }}
    />
  )
}

/** Opens Google Docs inside the app and everything else in the browser. */
export function openUrl(url: string) {
  if (/^https:\/\/docs\.google\.com\//.test(url)) useUi.getState().open({ kind: 'link', url })
  else backend.openExternal(url)
}
