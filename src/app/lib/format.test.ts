import { describe, expect, it } from 'vitest'
import { parseCanvas, serializeCanvas } from './canvas'
import { parseFrontmatter, stringifyFrontmatter, updateFrontmatter } from './frontmatter'
import { findRefs, normalizeRepo } from './github'
import { csvToMarkdown, parseGoogleDoc } from './gdocs'
import { addCard, isBoardText, moveCard, newBoard, parseBoard, serializeBoard } from './kanban'
import { LinkResolver, linkTextFor, wikiLinks } from './links'
import {
  buildBody,
  ensureBlockId,
  notesTooLong,
  parseTask,
  setDue,
  setTags,
  setTitle,
  subtasks
} from './task'
import { buildIndex, projectProgress, type FileEntry } from './vaultIndex'

const OBSIDIAN_BOARD = `---

kanban-plugin: board

---

## To do

- [ ] Fix login bug #bug @{2026-12-10} ^k3x9
	- [ ] Reproduce on Safari
	- [x] Check logs

	Seen on two accounts.
- [ ] Write release notes [[Release 2.0]]


## Done

**Complete**
- [x] Ship spec


***

## Archive

- [x] Old thing

%% kanban:settings
\`\`\`
{"kanban-plugin":"board","list-collapse":[false,false]}
\`\`\`
%%`

describe('kanban', () => {
  it('reads an Obsidian Kanban board', () => {
    expect(isBoardText(OBSIDIAN_BOARD)).toBe(true)
    const b = parseBoard(OBSIDIAN_BOARD)
    expect(b.lanes.map((l) => l.title)).toEqual(['To do', 'Done'])
    expect(b.lanes[1].complete).toBe(true)
    expect(b.lanes[0].cards).toHaveLength(2)
    expect(b.lanes[0].cards[0].body).toEqual([
      '- [ ] Reproduce on Safari',
      '- [x] Check logs',
      '',
      'Seen on two accounts.'
    ])
    expect(b.archive).toContain('Old thing')
    expect(b.settings).toContain('list-collapse')
  })

  it('writes back what it read, and stays stable', () => {
    const once = serializeBoard(parseBoard(OBSIDIAN_BOARD))
    const twice = serializeBoard(parseBoard(once))
    expect(twice).toBe(once)
    for (const piece of ['^k3x9', '[[Release 2.0]]', '**Complete**', '## Archive', 'list-collapse'])
      expect(once).toContain(piece)
  })

  it('moves cards and ticks them in complete lanes', () => {
    const b = parseBoard(OBSIDIAN_BOARD)
    const moved = moveCard(b, { lane: 0, card: 1 }, { lane: 1, index: 0 })
    expect(moved.lanes[0].cards).toHaveLength(1)
    expect(moved.lanes[1].cards[0].text).toContain('release notes')
    expect(moved.lanes[1].cards[0].checked).toBe(true)
    // Same-lane reorder
    const reordered = moveCard(b, { lane: 0, card: 0 }, { lane: 0, index: 2 })
    expect(reordered.lanes[0].cards[1].text).toContain('Fix login')
    // The input is unchanged
    expect(b.lanes[0].cards).toHaveLength(2)
  })

  it('creates new boards that read back', () => {
    const b = addCard(newBoard(), 0, 'First')
    const text = serializeBoard(b)
    expect(isBoardText(text)).toBe(true)
    expect(parseBoard(text).lanes[0].cards[0].text).toBe('First')
  })

  it('keeps lines it does not understand', () => {
    const text = '---\nkanban-plugin: board\n---\n\n## A\n\nSome note in the lane\n- [ ] Card\n'
    const out = serializeBoard(parseBoard(text))
    expect(out).toContain('Some note in the lane')
    expect(out).toContain('- [ ] Card')
  })
})

describe('task lines', () => {
  it('reads dates, tags, links and block ids', () => {
    const m = parseTask('Fix login #bug #ui/web @{2026-12-10} @@{9:30} [[Login notes|notes]] ^k3x9')
    expect(m).toMatchObject({
      title: 'Fix login',
      tags: ['bug', 'ui/web'],
      due: '2026-12-10',
      time: '09:30',
      blockId: 'k3x9'
    })
    expect(parseTask('Pay rent 📅 2026-12-01').due).toBe('2026-12-01')
    expect(parseTask('Issue #12 is not a tag').tags).toEqual([])
    expect(parseTask('Review [[Spec]] with design').title).toBe('Review Spec with design')
    expect(parseTask('[[Only a link]]').title).toBe('Only a link')
  })

  it('edits dates, titles and tags in place', () => {
    expect(setDue('Fix it ^ab1', '2026-01-02')).toBe('Fix it @{2026-01-02} ^ab1')
    expect(setDue('Fix it @{2026-01-02}', null)).toBe('Fix it')
    expect(setTitle('Old #bug @{2026-01-02} ^x1', 'New')).toBe('New #bug @{2026-01-02} ^x1')
    expect(setTags('Thing #a ^q', ['b', 'c d'])).toBe('Thing #b #c-d ^q')
    const { text, id } = ensureBlockId('Thing')
    expect(text).toBe(`Thing ^${id}`)
    expect(ensureBlockId(text).id).toBe(id)
  })

  it('splits subtasks from notes', () => {
    const body = buildBody(
      [
        { checked: true, text: 'a' },
        { checked: false, text: 'b' }
      ],
      'note'
    )
    expect(body).toEqual(['- [x] a', '- [ ] b', '', 'note'])
    expect(subtasks(body).map((s) => s.checked)).toEqual([true, false])
    expect(notesTooLong('short')).toBe(false)
    expect(notesTooLong('x\n'.repeat(20))).toBe(true)
  })
})

describe('front matter', () => {
  it('parses and updates', () => {
    const text = '---\ntitle: A\ntags: [x]\n---\n\nBody'
    expect(parseFrontmatter(text)).toMatchObject({ data: { title: 'A' }, body: '\nBody' })
    const updated = updateFrontmatter(text, { github: 'o/r' })
    expect(parseFrontmatter(updated).data).toMatchObject({ title: 'A', github: 'o/r' })
    expect(updated.endsWith('Body')).toBe(true)
    expect(stringifyFrontmatter({}, 'Just body')).toBe('Just body')
    expect(parseFrontmatter('---\n: bad: yaml: [\n---\nx').data).toEqual({})
  })
})

describe('canvas', () => {
  it('keeps unknown fields and drops broken edges', () => {
    const text = JSON.stringify({
      nodes: [
        { id: 'a', type: 'text', text: 'Hi', x: 0, y: 0, width: 100, height: 50, custom: 1 },
        { id: 'b', type: 'file', file: 'X.md', x: 200, y: 0, width: 100, height: 50 },
        { id: 'c', type: 'bogus' }
      ],
      edges: [
        { id: 'e1', fromNode: 'a', toNode: 'b', label: 'uses' },
        { id: 'e2', fromNode: 'a', toNode: 'zzz' }
      ]
    })
    const c = parseCanvas(text)
    expect(c.nodes.map((n) => n.id)).toEqual(['a', 'b'])
    expect(c.edges.map((e) => e.id)).toEqual(['e1'])
    expect(c.nodes[0].custom).toBe(1)
    expect(parseCanvas(serializeCanvas(c))).toEqual(c)
    expect(parseCanvas('not json')).toEqual({ nodes: [], edges: [] })
  })
})

describe('links', () => {
  it('finds and resolves wiki links like Obsidian', () => {
    expect(wikiLinks('See [[A#Head|alias]] and ![[pic.png]]')).toEqual([
      { embed: false, target: 'A', subpath: 'Head', alias: 'alias' },
      { embed: true, target: 'pic.png', subpath: undefined, alias: undefined }
    ])
    const paths = ['Web/Notes.md', 'App/Notes.md', 'App/Spec.md', 'img/pic.png']
    const r = new LinkResolver(paths)
    expect(r.resolve('Spec', 'Web/x.md')).toBe('App/Spec.md')
    expect(r.resolve('Notes', 'App/Spec.md')).toBe('App/Notes.md')
    expect(r.resolve('Web/Notes')).toBe('Web/Notes.md')
    expect(r.resolve('pic.png')).toBe('img/pic.png')
    expect(r.resolve('Nope')).toBeNull()
    expect(linkTextFor('App/Spec.md', paths)).toBe('Spec')
    expect(linkTextFor('App/Notes.md', paths)).toBe('App/Notes')
  })
})

describe('github and google', () => {
  it('finds references', () => {
    const refs = findRefs(
      'Fixes #4, see acme/api#12 and https://github.com/acme/web/pull/7 and acme/web@abcdef1',
      'acme/app'
    )
    expect(refs).toEqual([
      { kind: 'issue', repo: 'acme/web', number: 7 },
      { kind: 'issue', repo: 'acme/api', number: 12 },
      { kind: 'commit', repo: 'acme/web', sha: 'abcdef1' },
      { kind: 'issue', repo: 'acme/app', number: 4 }
    ])
    expect(normalizeRepo('https://github.com/acme/app.git')).toBe('acme/app')
    expect(normalizeRepo('nonsense')).toBeNull()
  })

  it('reads google doc links and converts sheets', () => {
    const ref = parseGoogleDoc(
      'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit'
    )
    expect(ref?.kind).toBe('document')
    expect(csvToMarkdown('a,b\n1,"x, y"\n')).toBe('| a | b |\n| --- | --- |\n| 1 | x, y |')
  })
})

describe('vault index', () => {
  const files: Record<string, string> = {
    'Web/Web.md': '---\nshipyard: project\ngithub: acme/web\n---\nThe website.',
    'Web/Board.md': serializeBoard(
      addCard(
        addCard(newBoard(['To do', 'Done']), 0, 'Login [[Login bug]] @{2026-12-10}'),
        1,
        'Spec'
      )
    ),
    'Web/Login bug.md': 'Long notes. Links to [[Spec doc]] and [[Ghost]]',
    'Web/Map.canvas': JSON.stringify({
      nodes: [{ id: 'n', type: 'file', file: 'Web/Login bug.md', x: 0, y: 0, width: 1, height: 1 }],
      edges: []
    }),
    'Spec doc.md': '---\ndate: 2026-12-20\ntags: [spec]\n---\n#draft',
    'Daily.md': '- [ ] Call bank 📅 2026-12-05\n- [ ] No date'
  }
  const entries: FileEntry[] = Object.keys(files).map((path) => ({
    path,
    kind: 'file',
    size: 1,
    mtime: 0
  }))
  const index = buildIndex(entries, new Map(Object.entries(files)))

  it('finds projects and what belongs to them', () => {
    expect(index.projects).toHaveLength(1)
    const p = index.projects[0]
    expect(p).toMatchObject({ name: 'Web', github: 'acme/web', description: 'The website.' })
    expect(p.boards).toEqual(['Web/Board.md'])
    expect(p.canvases).toEqual(['Web/Map.canvas'])
    expect(p.notes).toEqual(['Web/Login bug.md'])
    expect(projectProgress(index, p)).toEqual({ done: 1, total: 2 })
  })

  it('collects tasks from boards and dated checklist lines', () => {
    const login = index.tasks.find((t) => t.text.startsWith('Login'))!
    expect(login).toMatchObject({ laneTitle: 'To do', notePath: 'Web/Login bug.md' })
    expect(login.meta.due).toBe('2026-12-10')
    const bank = index.tasks.find((t) => t.source === 'note')!
    expect(bank).toMatchObject({ path: 'Daily.md', line: 0, checked: false })
    expect(index.tasks.filter((t) => t.source === 'note')).toHaveLength(1)
  })

  it('links notes, canvases and missing notes in the graph', () => {
    expect(index.backlinks.get('Web/Login bug.md')).toEqual(
      new Set(['Web/Board.md', 'Web/Map.canvas'])
    )
    expect(index.notes.get('Spec doc.md')).toMatchObject({
      date: '2026-12-20',
      tags: ['spec', 'draft']
    })
    expect(index.graph.nodes.find((n) => n.kind === 'missing')?.label).toBe('Ghost')
  })
})
