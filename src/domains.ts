/**
 * Domain packs: what a project in a given field starts with. Each pack sets
 * the board columns, an icon and colour, tag icons, sections of the project
 * note, the Excalidraw icon library offered first, and guidance for agents.
 */

export interface DomainPack {
  id: string
  label: string
  /** Lucide icon name (Obsidian's icon set). */
  icon: string
  /** Obsidian colour preset 1–6. */
  color: string
  description: string
  lanes: string[]
  /** Tag → Lucide icon, shown on cards with that tag. */
  tags: Record<string, string>
  /** Headings the project note starts with. */
  sections: string[]
  /** Excalidraw icon libraries to show first. */
  libraries: string[]
  /** Advice given to agents working on a project in this domain. */
  guide: string
}

export const DOMAINS: DomainPack[] = [
  {
    id: 'general',
    label: 'General',
    icon: 'folder-kanban',
    color: '5',
    description: 'Any project',
    lanes: ['To do', 'Doing', 'Done'],
    tags: {},
    sections: ['Goal', 'Notes', 'Links'],
    libraries: ['general', 'software'],
    guide: 'Keep plans concrete: one card per deliverable, with an owner and a date where it helps.'
  },
  {
    id: 'software',
    label: 'Software',
    icon: 'code-2',
    color: '5',
    description: 'Apps, libraries and tools',
    lanes: ['Backlog', 'To do', 'In progress', 'Review', 'Done'],
    tags: {
      feature: 'sparkles',
      refactor: 'wrench',
      docs: 'book-open',
      perf: 'gauge',
      security: 'shield',
      release: 'rocket'
    },
    sections: [
      'Goal',
      'Architecture',
      'Roles and permissions',
      'Decisions',
      'Release plan',
      'Links'
    ],
    libraries: ['software', 'backend', 'frontend'],
    guide:
      'Read the code before proposing changes. Map modules and their dependencies on the canvas, link tasks to GitHub issues (owner/repo#12), and record architecture decisions with decision_record.'
  },
  {
    id: 'frontend',
    label: 'Frontend',
    icon: 'layout-template',
    color: '6',
    description: 'Web and mobile interfaces',
    lanes: ['Backlog', 'Design', 'Build', 'Review', 'Shipped'],
    tags: {
      ui: 'layout',
      design: 'palette',
      a11y: 'accessibility',
      component: 'component',
      mobile: 'smartphone',
      perf: 'gauge'
    },
    sections: [
      'Goal',
      'Screens and flows',
      'Components',
      'Roles and permissions',
      'Design system',
      'Links'
    ],
    libraries: ['frontend', 'software'],
    guide:
      'Think in screens, components and user flows. Draw flows as connected screen cards, keep a component inventory, and check accessibility (contrast, keyboard, labels) as part of done.'
  },
  {
    id: 'backend',
    label: 'Backend',
    icon: 'server',
    color: '4',
    description: 'APIs, services and data',
    lanes: ['Backlog', 'Design', 'Build', 'Testing', 'Deployed'],
    tags: {
      api: 'plug',
      db: 'database',
      infra: 'server',
      queue: 'list-ordered',
      auth: 'key-round',
      migration: 'arrow-right-left',
      incident: 'siren'
    },
    sections: [
      'Goal',
      'Architecture',
      'APIs',
      'Data model',
      'Roles and permissions',
      'Operations',
      'Links'
    ],
    libraries: ['backend', 'software'],
    guide:
      'Draw services, data stores and queues with labelled edges (calls, reads, writes, publishes). Note failure modes, migrations and rollback plans; record trade-offs as decisions.'
  },
  {
    id: 'electrical',
    label: 'Electrical',
    icon: 'circuit-board',
    color: '2',
    description: 'Circuits, PCBs and power',
    lanes: ['Requirements', 'Schematic', 'PCB layout', 'Fab & assembly', 'Bring-up & test', 'Done'],
    tags: {
      schematic: 'circuit-board',
      pcb: 'cpu',
      bom: 'list',
      power: 'zap',
      rf: 'radio',
      emc: 'shield',
      test: 'flask-conical',
      thermal: 'thermometer'
    },
    sections: [
      'Requirements',
      'Block diagram',
      'Power budget',
      'Bill of materials',
      'Test plan',
      'Links'
    ],
    libraries: ['electrical', 'general'],
    guide:
      'Work from requirements to a block diagram, then schematic, layout and bring-up. Track voltages, currents and tolerances explicitly with units. Use the electrical icon library for schematics, keep a power budget, and turn every bring-up finding into a test or risk card.'
  },
  {
    id: 'mechanical',
    label: 'Mechanical',
    icon: 'cog',
    color: '3',
    description: 'Parts, assemblies and mechanisms',
    lanes: ['Requirements', 'Concept', 'CAD', 'Prototype', 'Testing', 'Released'],
    tags: {
      cad: 'box',
      fea: 'activity',
      tolerance: 'ruler',
      material: 'layers',
      assembly: 'wrench',
      motion: 'cog',
      manufacturing: 'factory'
    },
    sections: [
      'Requirements',
      'Concept sketches',
      'Materials',
      'Tolerances and fits',
      'Test plan',
      'Links'
    ],
    libraries: ['mechanical', 'general'],
    guide:
      'State loads, dimensions and tolerances with units. Sketch concepts with the mechanical icon library, link CAD files and drawings as file cards, and record material and process choices as decisions.'
  },
  {
    id: 'embedded',
    label: 'Embedded',
    icon: 'cpu',
    color: '1',
    description: 'Firmware with hardware',
    lanes: ['Backlog', 'Hardware', 'Firmware', 'Integration', 'Validated'],
    tags: {
      firmware: 'binary',
      driver: 'plug-zap',
      hal: 'layers',
      power: 'zap',
      timing: 'timer',
      debug: 'bug'
    },
    sections: ['Goal', 'Hardware', 'Firmware architecture', 'Interfaces', 'Test plan', 'Links'],
    libraries: ['electrical', 'software'],
    guide:
      'Keep hardware and firmware in step: draw the MCU, peripherals and buses (I2C, SPI, UART), list pins and timing, and pair each firmware task with how it will be verified on the board.'
  },
  {
    id: 'data',
    label: 'Data / ML',
    icon: 'brain-circuit',
    color: '6',
    description: 'Datasets, models and pipelines',
    lanes: ['Backlog', 'Explore', 'Model', 'Evaluate', 'Deployed'],
    tags: {
      dataset: 'database',
      model: 'brain',
      eval: 'bar-chart-3',
      pipeline: 'workflow',
      experiment: 'flask-conical'
    },
    sections: ['Question', 'Data', 'Experiments', 'Results', 'Deployment', 'Links'],
    libraries: ['backend', 'software'],
    guide:
      'Track each experiment as a card with its data, metric and result. Draw the pipeline from sources to serving, and record which model was chosen and why.'
  }
]

/** Tag icons that apply in every domain. */
export const COMMON_TAGS: Record<string, string> = {
  bug: 'bug',
  idea: 'lightbulb',
  question: 'help-circle',
  blocked: 'octagon-x',
  urgent: 'flame',
  research: 'search',
  meeting: 'users',
  review: 'eye',
  test: 'flask-conical',
  docs: 'book-open',
  design: 'pen-tool'
}

export function domain(id?: string | null): DomainPack {
  return DOMAINS.find((d) => d.id === id) ?? DOMAINS[0]
}

/** The icon for a tag, looking at the project's domain first. */
export function tagIcon(tag: string, domainId?: string): string | undefined {
  const t = tag.toLowerCase().split('/')[0]
  return domain(domainId).tags[t] ?? COMMON_TAGS[t] ?? DOMAINS.find((d) => d.tags[t])?.tags[t]
}
