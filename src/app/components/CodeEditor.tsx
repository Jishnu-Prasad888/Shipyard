import { useEffect, useRef } from 'react'
import { autocompletion, type CompletionContext } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import {
  HighlightStyle,
  LanguageDescription,
  bracketMatching,
  foldGutter,
  indentOnInput,
  syntaxHighlighting
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as placeholderExt
} from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { extname, stem } from '@/lib/links'
import { useVault } from '@/store/vault'

const theme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: 'var(--text)',
    backgroundColor: 'transparent',
    color: 'var(--ink)'
  },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6' },
  '&.prose .cm-scroller': {
    fontFamily: 'var(--font)',
    fontSize: 'var(--text-md)',
    lineHeight: '1.7'
  },
  '&.prose .cm-content': { maxWidth: '760px', margin: '0 auto', padding: '32px 40px 40vh' },
  '.cm-content': { caretColor: 'var(--ink)', padding: '12px 0' },
  '.cm-cursor': { borderLeftColor: 'var(--ink)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--buoy-soft) !important'
  },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--surface-2) 60%, transparent)' },
  '&.prose .cm-activeLine': { backgroundColor: 'transparent' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--ink-3)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ink)' },
  '.cm-tooltip': {
    border: '1px solid var(--line)',
    background: 'var(--surface)',
    borderRadius: '8px',
    boxShadow: 'var(--shadow-pop)'
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    background: 'var(--hull-soft)',
    color: 'var(--ink)'
  },
  '.cm-placeholder': { color: 'var(--ink-3)' },
  '.cm-foldGutter span': { color: 'var(--ink-3)' }
})

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.6em', fontWeight: '650', color: 'var(--h1-color, inherit)' },
  { tag: t.heading2, fontSize: '1.3em', fontWeight: '650', color: 'var(--h2-color, inherit)' },
  { tag: t.heading3, fontSize: '1.12em', fontWeight: '650', color: 'var(--h3-color, inherit)' },
  {
    tag: [t.heading4, t.heading5, t.heading6],
    fontWeight: '650',
    color: 'var(--h4-color, inherit)'
  },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--ink-3)' },
  { tag: [t.link, t.url], color: 'var(--link-color, var(--hull))' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--ink-3)' },
  { tag: t.monospace, fontFamily: 'var(--mono)', fontSize: '0.92em', color: 'var(--c2)' },
  { tag: t.quote, color: 'var(--ink-2)', fontStyle: 'italic' },
  { tag: t.list, color: 'var(--bullet-color, var(--ink-2))' },
  {
    tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword],
    color: 'var(--code-keyword, var(--c6))'
  },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--code-string, var(--c4))' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--code-value, var(--c2))' },
  {
    tag: [t.comment, t.lineComment, t.blockComment],
    color: 'var(--code-comment, var(--ink-3))',
    fontStyle: 'italic'
  },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName)],
    color: 'var(--code-function, var(--c5))'
  },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--code-type, var(--c3))' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--code-property, var(--hull))' },
  { tag: [t.tagName], color: 'var(--code-tag, var(--c1))' },
  { tag: t.invalid, color: 'var(--danger)' }
])

/** [[ completes note names from the vault. */
function wikiCompletion(context: CompletionContext) {
  const before = context.matchBefore(/\[\[[^\]\n|#]*/)
  if (!before) return null
  const query = before.text.slice(2).toLowerCase()
  const { paths } = useVault.getState().index
  const options = paths
    .filter((p) => ['md', 'canvas'].includes(extname(p)) || !p.includes('.'))
    .map((p) => ({ p, name: extname(p) === 'md' ? stem(p) : p.split('/').pop()! }))
    .filter((x) => x.name.toLowerCase().includes(query))
    .slice(0, 50)
    .map((x) => ({ label: x.name, detail: x.p, apply: `${x.name}]]` }))
  return { from: before.from + 2, options, validFor: /^[^\]\n|#]*$/ }
}

export function languageFor(filename: string): Promise<Extension | null> {
  if (extname(filename) === 'md')
    return Promise.resolve(markdown({ base: markdownLanguage, codeLanguages: languages }))
  const desc = LanguageDescription.matchFilename(languages, filename.split('/').pop() ?? filename)
  return desc ? desc.load().then((l) => l as Extension) : Promise.resolve(null)
}

export function CodeEditor({
  value,
  filename,
  onChange,
  readOnly = false,
  prose = false,
  placeholder,
  onReady
}: {
  value: string
  filename: string
  onChange?: (value: string) => void
  readOnly?: boolean
  /** Note-style layout: proportional font, centred column, no gutters. */
  prose?: boolean
  placeholder?: string
  onReady?: (view: EditorView) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const lang = useRef(new Compartment())
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    const exts: Extension[] = [
      theme,
      syntaxHighlighting(highlight),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      highlightSelectionMatches(),
      highlightActiveLine(),
      EditorView.lineWrapping,
      keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
      lang.current.of([]),
      EditorState.readOnly.of(readOnly),
      EditorView.editable.of(!readOnly),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) onChangeRef.current?.(u.state.doc.toString())
      })
    ]
    if (!prose) exts.push(lineNumbers(), highlightActiveLineGutter(), foldGutter())
    if (prose) exts.push(EditorView.editorAttributes.of({ class: 'prose' }))
    if (placeholder) exts.push(placeholderExt(placeholder))
    if (extname(filename) === 'md' && !readOnly)
      exts.push(autocompletion({ override: [wikiCompletion] }))
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({ doc: value, extensions: exts })
    })
    view.current = v
    onReady?.(v)
    let live = true
    languageFor(filename).then((l) => {
      if (live && l) v.dispatch({ effects: lang.current.reconfigure(l) })
    })
    return () => {
      live = false
      v.destroy()
      view.current = null
    }
    // The editor is rebuilt only when the file or mode changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filename, readOnly, prose])

  // Outside changes (sync, Obsidian) replace the text when it differs.
  useEffect(() => {
    const v = view.current
    if (!v) return
    const current = v.state.doc.toString()
    if (current !== value) {
      const sel = v.state.selection.main
      v.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        selection: { anchor: Math.min(sel.anchor, value.length) }
      })
    }
  }, [value])

  return <div ref={host} className="code-editor" />
}
