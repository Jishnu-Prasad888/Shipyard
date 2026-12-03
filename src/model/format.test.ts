import { describe, expect, it } from 'vitest'
import { parseCanvas, serializeCanvas } from './canvas'
import { hasFrontmatterKey } from './frontmatter'
import { findRefs, normalizeRepo } from './github'
import { csvToMarkdown, parseGoogleDoc } from './gdocs'
import { addCard, isBoardText, moveCard, newBoard, parseBoard, serializeBoard } from './kanban'
import { wikiLinks } from './links'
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
  it('finds top-level keys', () => {
    expect(hasFrontmatterKey('---\n\nkanban-plugin: board\n\n---\n## A', 'kanban-plugin')).toBe(
      true
    )
    expect(hasFrontmatterKey('---\ntitle: x\n---\nkanban-plugin: board', 'kanban-plugin')).toBe(
      false
    )
    expect(hasFrontmatterKey('no front matter', 'title')).toBe(false)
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
  it('finds wiki links', () => {
    expect(wikiLinks('See [[A#Head|alias]] and ![[pic.png]]')).toEqual([
      { embed: false, target: 'A', subpath: 'Head', alias: 'alias' },
      { embed: true, target: 'pic.png', subpath: undefined, alias: undefined }
    ])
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
