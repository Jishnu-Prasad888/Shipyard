/**
 * An example project, written into a vault when someone asks for one and
 * used as the vault of the in-browser preview.
 */

import { serializeCanvas, type CanvasData } from '@/lib/canvas'

const today = new Date()
const day = (offset: number) => {
  const d = new Date(today)
  d.setDate(d.getDate() + offset)
  return d.toISOString().slice(0, 10)
}

export function exampleProject(folder = 'Website relaunch'): Record<string, string> {
  const f = (name: string) => `${folder}/${name}`
  const map: CanvasData = {
    nodes: [
      {
        id: 'g-launch',
        type: 'group',
        label: 'Launch path',
        x: -40,
        y: -60,
        width: 1000,
        height: 400,
        color: '5'
      },
      {
        id: 'n-goal',
        type: 'text',
        text: '## Goal\nShip the new marketing site before the January campaign.',
        x: 0,
        y: 0,
        width: 280,
        height: 120
      },
      {
        id: 'n-design',
        type: 'file',
        file: f('Board.md'),
        subpath: '#^design1',
        x: 340,
        y: 0,
        width: 280,
        height: 110
      },
      {
        id: 'n-build',
        type: 'file',
        file: f('Board.md'),
        subpath: '#^build1',
        x: 340,
        y: 170,
        width: 280,
        height: 110
      },
      {
        id: 'n-launch',
        type: 'file',
        file: f('Board.md'),
        subpath: '#^launch1',
        x: 660,
        y: 80,
        width: 260,
        height: 110,
        color: '4'
      },
      {
        id: 'n-spec',
        type: 'file',
        file: f('Content plan.md'),
        x: 0,
        y: 420,
        width: 300,
        height: 220
      },
      {
        id: 'n-repo',
        type: 'link',
        url: 'https://github.com/Jishnu-Prasad888/Shipyard',
        x: 360,
        y: 420,
        width: 280,
        height: 100
      },
      {
        id: 'n-doc',
        type: 'link',
        url: 'https://docs.google.com/document/d/1ExampleExampleExampleExample0/edit',
        x: 360,
        y: 560,
        width: 280,
        height: 100
      },
      {
        id: 'n-risk',
        type: 'text',
        text: 'Risk: copy is late.\nBlocks the launch if not in by **' + day(10) + '**.',
        x: 700,
        y: 430,
        width: 240,
        height: 110,
        color: '1'
      }
    ],
    edges: [
      {
        id: 'e1',
        fromNode: 'n-goal',
        fromSide: 'right',
        toNode: 'n-design',
        toSide: 'left',
        toEnd: 'arrow'
      },
      {
        id: 'e2',
        fromNode: 'n-design',
        fromSide: 'bottom',
        toNode: 'n-build',
        toSide: 'top',
        toEnd: 'arrow'
      },
      {
        id: 'e3',
        fromNode: 'n-build',
        fromSide: 'right',
        toNode: 'n-launch',
        toSide: 'left',
        toEnd: 'arrow'
      },
      {
        id: 'e4',
        fromNode: 'n-design',
        fromSide: 'right',
        toNode: 'n-launch',
        toSide: 'left',
        toEnd: 'arrow'
      },
      {
        id: 'e5',
        fromNode: 'n-risk',
        fromSide: 'top',
        toNode: 'n-launch',
        toSide: 'bottom',
        toEnd: 'arrow',
        label: 'blocks',
        color: '1'
      },
      {
        id: 'e6',
        fromNode: 'n-spec',
        fromSide: 'right',
        toNode: 'n-repo',
        toSide: 'left',
        toEnd: 'arrow',
        label: 'built in'
      }
    ]
  }

  return {
    [f(`${folder}.md`)]: `---
shipyard: project
color: '5'
github: Jishnu-Prasad888/Shipyard
links:
  - title: Brand guidelines
    url: https://docs.google.com/document/d/1ExampleExampleExampleExample0/edit
---

Rebuild the marketing site on the new design system, move the blog over and launch alongside the January campaign.

- Owner: web team
- Content plan: [[Content plan]]
`,
    [f('Board.md')]: `---

kanban-plugin: board

---

## Backlog

- [ ] Pick analytics provider #research
- [ ] Redirect map for old blog URLs #seo @{${day(14)}}


## In progress

- [ ] Homepage design review #design @{${day(2)}} ^design1
\t- [x] Hero options
\t- [x] Pricing table
\t- [ ] Footer
- [ ] Build page templates #dev @{${day(6)}} [[Page templates]] ^build1
\t- [ ] Landing
\t- [ ] Article


## Review

- [ ] Content plan sign-off #content @{${day(-1)}}


## Done

**Complete**
- [x] Kick-off with marketing
- [x] Audit current site #seo


## Launch

- [ ] Launch day checklist #launch @{${day(21)}} ^launch1




%% kanban:settings
\`\`\`
{"kanban-plugin":"board"}
\`\`\`
%%
`,
    [f('Map.canvas')]: serializeCanvas(map),
    [f('Content plan.md')]: `---
date: ${day(9)}
tags: [content]
---

# Content plan

Pages to rewrite before launch, in order:

1. Home
2. Pricing
3. Docs landing

Blog posts move as they are, with redirects from the old URLs. See [[Page templates]] for layout.

- [ ] Send copy deck to legal 📅 ${day(4)}
`,
    [f('Page templates.md')]: `# Page templates

Two templates cover every page on the new site.

## Landing

Hero, three feature rows, social proof, call to action.

## Article

Title, reading time, body, related posts.

\`\`\`ts
export const templates = ['landing', 'article'] as const
\`\`\`
`
  }
}

export function demoVault(): Record<string, string> {
  return {
    ...exampleProject(),
    'Mobile app/Mobile app.md': `---
shipyard: project
color: '6'
---

Offline-first companion app.
`,
    'Mobile app/Board.md': `---

kanban-plugin: board

---

## To do

- [ ] Offline sync spike #dev @{${day(3)}}
- [ ] App store screenshots #design


## Doing

- [ ] Push notifications #dev @{${day(1)}}


## Done

**Complete**
- [x] Pick framework
`,
    'Mobile app/Map.canvas': serializeCanvas({
      nodes: [
        {
          id: 'a',
          type: 'text',
          text: '# Mobile app\nStart here',
          x: 0,
          y: 0,
          width: 240,
          height: 100
        }
      ],
      edges: []
    }),
    'Notes/Weekly review.md': `---
date: ${day(5)}
---

Look at [[Content plan]] and the [[Mobile app]] board.

- [ ] Book design review room 📅 ${day(5)}
`,
    'Notes/Ideas.md':
      '# Ideas\n\n- Public roadmap page\n- Changelog in the app\n\nRelated: [[Roadmap]]\n'
  }
}
