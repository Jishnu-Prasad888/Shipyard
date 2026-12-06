/**
 * Engineering icon libraries for Excalidraw diagrams. Each icon is a few
 * primitives in its own box (`w` × `h`, usually 100 × 100); the builder
 * scales them, gives them the chosen colours and groups them so they move as
 * one in Excalidraw.
 */

export type Pt = [number, number]

export type Prim =
  | {
      t: 'rect'
      x: number
      y: number
      w: number
      h: number
      round?: boolean
      fill?: boolean
      dashed?: boolean
    }
  | { t: 'ellipse'; x: number; y: number; w: number; h: number; fill?: boolean; dashed?: boolean }
  | { t: 'diamond'; x: number; y: number; w: number; h: number; fill?: boolean }
  | { t: 'line'; pts: Pt[]; closed?: boolean; fill?: boolean; dashed?: boolean }
  | { t: 'arrow'; pts: Pt[] }
  | { t: 'text'; x: number; y: number; s: string; size?: number }

export interface IconDef {
  id: string
  name: string
  library: LibraryId
  /** Words to search by. */
  tags: string
  w: number
  h: number
  prims: Prim[]
}

export type LibraryId =
  'general' | 'software' | 'backend' | 'frontend' | 'electrical' | 'mechanical'

export const LIBRARIES: { id: LibraryId; label: string; icon: string }[] = [
  { id: 'electrical', label: 'Electrical', icon: 'circuit-board' },
  { id: 'mechanical', label: 'Mechanical', icon: 'cog' },
  { id: 'software', label: 'Software', icon: 'code-2' },
  { id: 'backend', label: 'Backend', icon: 'server' },
  { id: 'frontend', label: 'Frontend', icon: 'layout-template' },
  { id: 'general', label: 'General', icon: 'shapes' }
]

// ── Geometry helpers ──

const arc = (cx: number, cy: number, r: number, from: number, to: number, steps = 12): Pt[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180
    return [round(cx + r * Math.cos(a)), round(cy + r * Math.sin(a))]
  })
const round = (n: number) => Math.round(n * 10) / 10
const polygon = (cx: number, cy: number, r: number, n: number, rot = 0): Pt[] =>
  Array.from({ length: n }, (_, i) => {
    const a = ((rot + (360 / n) * i) * Math.PI) / 180
    return [round(cx + r * Math.cos(a)), round(cy + r * Math.sin(a))]
  })
const zigzag = (x0: number, x1: number, y: number, amp: number, peaks: number): Pt[] => {
  const pts: Pt[] = [[x0, y]]
  const step = (x1 - x0) / (peaks * 2)
  for (let i = 1; i < peaks * 2; i++) pts.push([round(x0 + step * i), i % 2 ? y - amp : y + amp])
  pts.push([x1, y])
  return pts
}
const vzigzag = (x: number, y0: number, y1: number, amp: number, peaks: number): Pt[] =>
  zigzag(y0, y1, x, amp, peaks).map(([a, b]) => [b, a] as Pt)
const gearPts = (cx: number, cy: number, r: number, teeth: number, depth: number): Pt[] => {
  const pts: Pt[] = []
  for (let i = 0; i < teeth; i++) {
    const a0 = (360 / teeth) * i
    const s = 360 / teeth
    for (const [da, rr] of [
      [0, r - depth],
      [s * 0.2, r],
      [s * 0.5, r],
      [s * 0.7, r - depth]
    ] as [number, number][]) {
      const a = ((a0 + da) * Math.PI) / 180
      pts.push([round(cx + rr * Math.cos(a)), round(cy + rr * Math.sin(a))])
    }
  }
  return pts
}
const L = (...pts: Pt[]): Prim => ({ t: 'line', pts })
const R = (
  x: number,
  y: number,
  w: number,
  h: number,
  more: Partial<{ round: boolean; fill: boolean; dashed: boolean }> = {}
): Prim => ({ t: 'rect', x, y, w, h, ...more })
const E = (
  x: number,
  y: number,
  w: number,
  h: number,
  more: Partial<{ fill: boolean; dashed: boolean }> = {}
): Prim => ({ t: 'ellipse', x, y, w, h, ...more })
const T = (x: number, y: number, s: string, size = 16): Prim => ({ t: 'text', x, y, s, size })
const A = (...pts: Pt[]): Prim => ({ t: 'arrow', pts })

// Leads on the left and right of a 100 × 40 schematic symbol.
const leads = (a = 30, b = 70): Prim[] => [L([0, 20], [a, 20]), L([b, 20], [100, 20])]

// ── Electrical (schematic symbols, IEC/ANSI style) ──

const electrical: Omit<IconDef, 'library'>[] = [
  {
    id: 'resistor',
    name: 'Resistor',
    tags: 'resistor ohm r',
    w: 100,
    h: 40,
    prims: [L([0, 20], [25, 20]), L(...zigzag(25, 75, 20, 10, 3)), L([75, 20], [100, 20])]
  },
  {
    id: 'capacitor',
    name: 'Capacitor',
    tags: 'capacitor cap c',
    w: 100,
    h: 40,
    prims: [...leads(45, 55), L([45, 4], [45, 36]), L([55, 4], [55, 36])]
  },
  {
    id: 'capacitor-polarized',
    name: 'Electrolytic capacitor',
    tags: 'capacitor polarized electrolytic',
    w: 100,
    h: 40,
    prims: [
      ...leads(45, 55),
      L([45, 4], [45, 36]),
      L(...arc(70, 20, 16, 140, 220, 8)),
      T(30, 0, '+', 14)
    ]
  },
  {
    id: 'inductor',
    name: 'Inductor',
    tags: 'inductor coil l choke',
    w: 100,
    h: 40,
    prims: [
      L([0, 25], [20, 25]),
      L(...arc(27.5, 25, 7.5, 180, 360, 8)),
      L(...arc(42.5, 25, 7.5, 180, 360, 8)),
      L(...arc(57.5, 25, 7.5, 180, 360, 8)),
      L(...arc(72.5, 25, 7.5, 180, 360, 8)),
      L([80, 25], [100, 25])
    ]
  },
  {
    id: 'diode',
    name: 'Diode',
    tags: 'diode rectifier d',
    w: 100,
    h: 40,
    prims: [
      ...leads(35, 65),
      {
        t: 'line',
        pts: [
          [35, 6],
          [35, 34],
          [65, 20]
        ],
        closed: true,
        fill: true
      },
      L([65, 6], [65, 34])
    ]
  },
  {
    id: 'zener',
    name: 'Zener diode',
    tags: 'zener diode regulator',
    w: 100,
    h: 40,
    prims: [
      ...leads(35, 65),
      {
        t: 'line',
        pts: [
          [35, 6],
          [35, 34],
          [65, 20]
        ],
        closed: true
      },
      L([58, 2], [65, 6], [65, 34], [72, 38])
    ]
  },
  {
    id: 'led',
    name: 'LED',
    tags: 'led light diode',
    w: 100,
    h: 50,
    prims: [
      L([0, 30], [35, 30]),
      L([65, 30], [100, 30]),
      {
        t: 'line',
        pts: [
          [35, 16],
          [35, 44],
          [65, 30]
        ],
        closed: true,
        fill: true
      },
      L([65, 16], [65, 44]),
      A([52, 12], [62, 2]),
      A([60, 16], [70, 6])
    ]
  },
  {
    id: 'npn',
    name: 'NPN transistor',
    tags: 'transistor bjt npn',
    w: 80,
    h: 100,
    prims: [
      E(10, 15, 70, 70),
      L([0, 50], [35, 50]),
      L([35, 30], [35, 70]),
      L([35, 42], [60, 20], [60, 0]),
      A([35, 58], [60, 80]),
      L([60, 80], [60, 100])
    ]
  },
  {
    id: 'pnp',
    name: 'PNP transistor',
    tags: 'transistor bjt pnp',
    w: 80,
    h: 100,
    prims: [
      E(10, 15, 70, 70),
      L([0, 50], [35, 50]),
      L([35, 30], [35, 70]),
      A([60, 20], [37, 40]),
      L([60, 20], [60, 0]),
      L([35, 58], [60, 80], [60, 100])
    ]
  },
  {
    id: 'mosfet',
    name: 'N-channel MOSFET',
    tags: 'mosfet fet transistor nmos',
    w: 80,
    h: 100,
    prims: [
      L([0, 60], [28, 60]),
      L([28, 30], [28, 70]),
      L([36, 26], [36, 38]),
      L([36, 44], [36, 56]),
      L([36, 62], [36, 74]),
      L([36, 32], [60, 32], [60, 0]),
      L([36, 68], [60, 68], [60, 100]),
      A([60, 50], [38, 50]),
      L([60, 50], [60, 68])
    ]
  },
  {
    id: 'opamp',
    name: 'Op-amp',
    tags: 'opamp amplifier comparator',
    w: 100,
    h: 90,
    prims: [
      {
        t: 'line',
        pts: [
          [20, 5],
          [20, 85],
          [85, 45]
        ],
        closed: true
      },
      L([0, 25], [20, 25]),
      L([0, 65], [20, 65]),
      L([85, 45], [100, 45]),
      T(25, 14, '−', 16),
      T(25, 54, '+', 16)
    ]
  },
  {
    id: 'ground',
    name: 'Ground',
    tags: 'ground gnd earth',
    w: 60,
    h: 50,
    prims: [
      L([30, 0], [30, 22]),
      L([8, 22], [52, 22]),
      L([16, 32], [44, 32]),
      L([24, 42], [36, 42])
    ]
  },
  {
    id: 'vcc',
    name: 'Supply rail',
    tags: 'vcc vdd supply power rail',
    w: 60,
    h: 50,
    prims: [L([30, 50], [30, 18]), L([10, 18], [50, 18]), T(14, -4, 'VCC', 13)]
  },
  {
    id: 'battery',
    name: 'Battery',
    tags: 'battery cell',
    w: 100,
    h: 50,
    prims: [
      L([0, 25], [40, 25]),
      L([40, 5], [40, 45]),
      L([50, 15], [50, 35]),
      L([60, 5], [60, 45]),
      L([70, 15], [70, 35]),
      L([70, 25], [100, 25]),
      T(30, -6, '+', 14)
    ]
  },
  {
    id: 'dc-source',
    name: 'DC source',
    tags: 'voltage source dc supply',
    w: 80,
    h: 100,
    prims: [
      L([40, 0], [40, 20]),
      E(10, 20, 60, 60),
      L([40, 80], [40, 100]),
      T(34, 26, '+', 16),
      T(35, 56, '−', 16)
    ]
  },
  {
    id: 'ac-source',
    name: 'AC source',
    tags: 'ac source sine mains',
    w: 80,
    h: 100,
    prims: [
      L([40, 0], [40, 20]),
      E(10, 20, 60, 60),
      L([40, 80], [40, 100]),
      L(...arc(30, 50, 10, 180, 360, 8)),
      L(...arc(50, 50, 10, 0, 180, 8))
    ]
  },
  {
    id: 'switch',
    name: 'Switch',
    tags: 'switch spst toggle',
    w: 100,
    h: 40,
    prims: [
      L([0, 30], [30, 30]),
      E(28, 27, 6, 6),
      L([33, 28], [68, 8]),
      E(66, 27, 6, 6),
      L([72, 30], [100, 30])
    ]
  },
  {
    id: 'pushbutton',
    name: 'Push button',
    tags: 'button push momentary',
    w: 100,
    h: 50,
    prims: [
      L([0, 40], [30, 40]),
      E(28, 37, 6, 6),
      E(66, 37, 6, 6),
      L([72, 40], [100, 40]),
      L([25, 26], [75, 26]),
      L([50, 26], [50, 6])
    ]
  },
  {
    id: 'fuse',
    name: 'Fuse',
    tags: 'fuse protection',
    w: 100,
    h: 40,
    prims: [...leads(25, 75), R(25, 10, 50, 20), L([25, 20], [75, 20])]
  },
  {
    id: 'lamp',
    name: 'Lamp',
    tags: 'lamp bulb light',
    w: 100,
    h: 60,
    prims: [
      L([0, 30], [25, 30]),
      E(25, 5, 50, 50),
      L([33, 13], [67, 47]),
      L([67, 13], [33, 47]),
      L([75, 30], [100, 30])
    ]
  },
  {
    id: 'motor-e',
    name: 'Motor',
    tags: 'motor dc electric m',
    w: 100,
    h: 60,
    prims: [L([0, 30], [25, 30]), E(25, 5, 50, 50), T(42, 18, 'M', 20), L([75, 30], [100, 30])]
  },
  {
    id: 'ic',
    name: 'IC / MCU',
    tags: 'ic chip mcu microcontroller integrated',
    w: 100,
    h: 100,
    prims: [
      R(20, 10, 60, 80),
      E(25, 14, 6, 6),
      ...[25, 40, 55, 70].flatMap((y) => [L([0, y], [20, y]), L([80, y], [100, y])])
    ]
  },
  {
    id: 'connector',
    name: 'Connector',
    tags: 'connector header pins jack',
    w: 60,
    h: 100,
    prims: [
      R(20, 5, 30, 90),
      ...[20, 40, 60, 80].flatMap((y) => [E(30, y - 5, 10, 10), L([0, y], [20, y])])
    ]
  },
  {
    id: 'crystal',
    name: 'Crystal',
    tags: 'crystal oscillator xtal clock',
    w: 100,
    h: 50,
    prims: [...leads(35, 65), L([35, 8], [35, 42]), R(42, 12, 16, 26), L([65, 8], [65, 42])]
  },
  {
    id: 'transformer',
    name: 'Transformer',
    tags: 'transformer isolation',
    w: 100,
    h: 100,
    prims: [
      L(...arc(30, 20, 8, 270, 450, 6)),
      L(...arc(30, 36, 8, 270, 450, 6)),
      L(...arc(30, 52, 8, 270, 450, 6)),
      L(...arc(30, 68, 8, 270, 450, 6)),
      L([46, 10], [46, 90]),
      L([54, 10], [54, 90]),
      L(...arc(70, 20, 8, 90, 270, 6)),
      L(...arc(70, 36, 8, 90, 270, 6)),
      L(...arc(70, 52, 8, 90, 270, 6)),
      L(...arc(70, 68, 8, 90, 270, 6))
    ]
  },
  {
    id: 'antenna',
    name: 'Antenna',
    tags: 'antenna rf radio wireless',
    w: 60,
    h: 80,
    prims: [L([30, 80], [30, 10]), L([5, 5], [30, 35], [55, 5])]
  },
  {
    id: 'speaker',
    name: 'Speaker',
    tags: 'speaker buzzer audio',
    w: 80,
    h: 80,
    prims: [
      R(10, 28, 16, 24),
      {
        t: 'line',
        pts: [
          [26, 28],
          [50, 8],
          [50, 72],
          [26, 52]
        ],
        closed: true
      },
      L(...arc(55, 40, 14, -40, 40, 6)),
      L(...arc(55, 40, 24, -40, 40, 6))
    ]
  },
  {
    id: 'sensor',
    name: 'Sensor',
    tags: 'sensor transducer measure',
    w: 100,
    h: 70,
    prims: [
      R(15, 10, 70, 50, { round: true }),
      L(...zigzag(25, 75, 35, 8, 3)),
      L([0, 35], [15, 35]),
      L([85, 35], [100, 35])
    ]
  }
]

// ── Mechanical ──

const mechanical: Omit<IconDef, 'library'>[] = [
  {
    id: 'gear',
    name: 'Gear',
    tags: 'gear cog spur wheel',
    w: 100,
    h: 100,
    prims: [{ t: 'line', pts: gearPts(50, 50, 46, 12, 9), closed: true }, E(36, 36, 28, 28)]
  },
  {
    id: 'gear-pair',
    name: 'Gear pair',
    tags: 'gear mesh transmission reduction',
    w: 160,
    h: 100,
    prims: [
      { t: 'line', pts: gearPts(45, 50, 42, 12, 8), closed: true },
      E(35, 40, 20, 20),
      { t: 'line', pts: gearPts(122, 50, 32, 9, 7), closed: true },
      E(114, 42, 16, 16)
    ]
  },
  {
    id: 'bearing',
    name: 'Bearing',
    tags: 'bearing ball race',
    w: 100,
    h: 100,
    prims: [
      E(4, 4, 92, 92),
      E(28, 28, 44, 44),
      ...polygon(50, 50, 31, 8).map(([x, y]) => E(x - 7, y - 7, 14, 14, { fill: true }))
    ]
  },
  {
    id: 'shaft',
    name: 'Shaft',
    tags: 'shaft axle spindle',
    w: 160,
    h: 40,
    prims: [
      R(0, 10, 160, 20),
      {
        t: 'line',
        pts: [
          [-6, 20],
          [166, 20]
        ],
        dashed: true
      }
    ]
  },
  {
    id: 'spring',
    name: 'Spring',
    tags: 'spring compression elastic',
    w: 40,
    h: 120,
    prims: [L([20, 0], [20, 12]), L(...vzigzag(20, 12, 108, 16, 6)), L([20, 108], [20, 120])]
  },
  {
    id: 'damper',
    name: 'Damper',
    tags: 'damper dashpot shock absorber',
    w: 50,
    h: 120,
    prims: [
      L([25, 0], [25, 50]),
      L([10, 50], [40, 50]),
      L([5, 35], [5, 85], [45, 85], [45, 35]),
      L([25, 85], [25, 120])
    ]
  },
  {
    id: 'motor-m',
    name: 'Motor (mechanical)',
    tags: 'motor actuator drive',
    w: 140,
    h: 80,
    prims: [
      R(0, 10, 90, 60, { round: true }),
      L([20, 10], [20, 70]),
      R(90, 30, 50, 20),
      T(40, 28, 'M', 20)
    ]
  },
  {
    id: 'piston',
    name: 'Cylinder / actuator',
    tags: 'piston cylinder pneumatic hydraulic actuator',
    w: 160,
    h: 60,
    prims: [
      R(0, 5, 100, 50),
      R(60, 10, 10, 40, { fill: true }),
      R(70, 25, 90, 10),
      L([20, 5], [20, 0]),
      L([80, 5], [80, 0])
    ]
  },
  {
    id: 'bolt',
    name: 'Bolt',
    tags: 'bolt screw fastener',
    w: 140,
    h: 50,
    prims: [
      {
        t: 'line',
        pts: [
          [0, 5],
          [30, 5],
          [30, 45],
          [0, 45]
        ],
        closed: true
      },
      L([10, 5], [10, 45]),
      L([20, 5], [20, 45]),
      R(30, 15, 110, 20),
      ...[50, 62, 74, 86, 98, 110, 122].map((x) => L([x, 15], [x + 6, 35]))
    ]
  },
  {
    id: 'nut',
    name: 'Nut',
    tags: 'nut hex fastener',
    w: 100,
    h: 100,
    prims: [{ t: 'line', pts: polygon(50, 50, 46, 6, 0), closed: true }, E(26, 26, 48, 48)]
  },
  {
    id: 'pulley',
    name: 'Pulley and belt',
    tags: 'pulley belt drive',
    w: 180,
    h: 100,
    prims: [
      E(5, 10, 80, 80),
      E(37, 42, 16, 16),
      E(125, 25, 50, 50),
      E(143, 43, 14, 14),
      L([45, 10], [150, 25]),
      L([45, 90], [150, 75])
    ]
  },
  {
    id: 'pivot',
    name: 'Pivot / hinge',
    tags: 'pivot hinge pin joint revolute',
    w: 80,
    h: 80,
    prims: [
      E(28, 6, 24, 24),
      {
        t: 'line',
        pts: [
          [40, 30],
          [15, 60],
          [65, 60]
        ],
        closed: true
      },
      L([5, 60], [75, 60]),
      ...[10, 22, 34, 46, 58].map((x) => L([x, 60], [x - 8, 74]))
    ]
  },
  {
    id: 'fixed-support',
    name: 'Fixed support',
    tags: 'fixed support ground wall clamp',
    w: 100,
    h: 40,
    prims: [
      L([0, 10], [100, 10]),
      ...[8, 22, 36, 50, 64, 78, 92].map((x) => L([x, 10], [x - 10, 30]))
    ]
  },
  {
    id: 'linear-rail',
    name: 'Linear rail',
    tags: 'linear rail guide slide carriage',
    w: 180,
    h: 60,
    prims: [
      R(0, 35, 180, 15),
      R(60, 10, 60, 30, { round: true }),
      E(70, 34, 8, 8),
      E(102, 34, 8, 8)
    ]
  },
  {
    id: 'cam',
    name: 'Cam and follower',
    tags: 'cam follower',
    w: 100,
    h: 130,
    prims: [E(15, 50, 70, 70), E(40, 70, 14, 14), L([50, 0], [50, 40]), E(42, 38, 16, 16)]
  },
  {
    id: 'weld',
    name: 'Weld symbol',
    tags: 'weld joint fillet',
    w: 100,
    h: 60,
    prims: [
      L([0, 40], [100, 40]),
      {
        t: 'line',
        pts: [
          [40, 40],
          [60, 40],
          [40, 20]
        ],
        closed: true,
        fill: true
      }
    ]
  }
]

// ── Software ──

const software: Omit<IconDef, 'library'>[] = [
  {
    id: 'module',
    name: 'Module / component',
    tags: 'module component package uml',
    w: 140,
    h: 90,
    prims: [R(15, 0, 125, 90), R(0, 18, 30, 14), R(0, 54, 30, 14)]
  },
  {
    id: 'class',
    name: 'Class',
    tags: 'class object type uml',
    w: 140,
    h: 110,
    prims: [R(0, 0, 140, 110), L([0, 30], [140, 30]), L([0, 70], [140, 70])]
  },
  {
    id: 'package',
    name: 'Package / library',
    tags: 'package library folder namespace',
    w: 140,
    h: 100,
    prims: [R(0, 0, 60, 18), R(0, 18, 140, 82)]
  },
  {
    id: 'document',
    name: 'Document / file',
    tags: 'document file page config',
    w: 90,
    h: 110,
    prims: [
      {
        t: 'line',
        pts: [
          [0, 0],
          [65, 0],
          [90, 25],
          [90, 110],
          [0, 110]
        ],
        closed: true
      },
      L([65, 0], [65, 25], [90, 25]),
      L([15, 45], [75, 45]),
      L([15, 65], [75, 65]),
      L([15, 85], [55, 85])
    ]
  },
  {
    id: 'process',
    name: 'Process / job',
    tags: 'process job worker task',
    w: 140,
    h: 80,
    prims: [
      R(0, 0, 140, 80, { round: true }),
      { t: 'line', pts: gearPts(30, 40, 16, 8, 4), closed: true }
    ]
  },
  {
    id: 'actor',
    name: 'User / actor',
    tags: 'user actor person human',
    w: 60,
    h: 110,
    prims: [
      E(15, 0, 30, 30),
      L([30, 30], [30, 70]),
      L([5, 45], [55, 45]),
      L([30, 70], [8, 108]),
      L([30, 70], [52, 108])
    ]
  },
  {
    id: 'decision',
    name: 'Decision',
    tags: 'decision branch if condition flowchart',
    w: 120,
    h: 80,
    prims: [{ t: 'diamond', x: 0, y: 0, w: 120, h: 80 }]
  },
  {
    id: 'terminator',
    name: 'Start / end',
    tags: 'start end terminator flowchart',
    w: 140,
    h: 60,
    prims: [R(0, 0, 140, 60, { round: true })]
  },
  {
    id: 'io',
    name: 'Input / output',
    tags: 'input output data parallelogram flowchart',
    w: 140,
    h: 70,
    prims: [
      {
        t: 'line',
        pts: [
          [25, 0],
          [140, 0],
          [115, 70],
          [0, 70]
        ],
        closed: true
      }
    ]
  },
  {
    id: 'interface',
    name: 'Interface',
    tags: 'interface port contract lollipop',
    w: 120,
    h: 50,
    prims: [L([0, 25], [80, 25]), E(80, 5, 40, 40)]
  },
  {
    id: 'repo',
    name: 'Repository',
    tags: 'git repository repo source',
    w: 100,
    h: 100,
    prims: [
      R(10, 0, 80, 100, { round: true }),
      E(30, 20, 14, 14),
      E(30, 66, 14, 14),
      E(58, 40, 14, 14),
      L([37, 34], [37, 66]),
      L([37, 50], [58, 47])
    ]
  },
  {
    id: 'terminal',
    name: 'Terminal / CLI',
    tags: 'terminal cli shell console',
    w: 140,
    h: 90,
    prims: [
      R(0, 0, 140, 90, { round: true }),
      L([0, 20], [140, 20]),
      L([15, 40], [30, 52], [15, 64]),
      L([38, 64], [70, 64])
    ]
  }
]

// ── Backend / infrastructure ──

const cylinder = (x: number, y: number, w: number, h: number): Prim[] => [
  E(x, y, w, h * 0.25),
  L([x, y + h * 0.125], [x, y + h - h * 0.125]),
  L([x + w, y + h * 0.125], [x + w, y + h - h * 0.125]),
  L(
    ...arc(x + w / 2, y + h - h * 0.125, w / 2, 0, 180, 12).map(
      ([px, py]) =>
        [px, round(y + h - h * 0.125 + ((py - (y + h - h * 0.125)) * (h * 0.25)) / w)] as Pt
    )
  )
]

const backend: Omit<IconDef, 'library'>[] = [
  {
    id: 'server',
    name: 'Server',
    tags: 'server host machine vm',
    w: 100,
    h: 110,
    prims: [
      R(0, 0, 100, 34, { round: true }),
      R(0, 38, 100, 34, { round: true }),
      R(0, 76, 100, 34, { round: true }),
      E(80, 12, 8, 8, { fill: true }),
      E(80, 50, 8, 8, { fill: true }),
      E(80, 88, 8, 8, { fill: true }),
      L([12, 17], [50, 17]),
      L([12, 55], [50, 55]),
      L([12, 93], [50, 93])
    ]
  },
  {
    id: 'database',
    name: 'Database',
    tags: 'database db sql postgres storage',
    w: 100,
    h: 110,
    prims: [
      ...cylinder(0, 0, 100, 110),
      L(...arc(50, 40, 50, 0, 180, 12).map(([x, y]) => [x, round(40 + (y - 40) * 0.275)] as Pt))
    ]
  },
  {
    id: 'cache',
    name: 'Cache',
    tags: 'cache redis memcached memory',
    w: 100,
    h: 110,
    prims: [
      ...cylinder(0, 0, 100, 110),
      {
        t: 'line',
        pts: [
          [56, 36],
          [40, 62],
          [52, 62],
          [44, 88],
          [62, 56],
          [50, 56]
        ],
        closed: true,
        fill: true
      }
    ]
  },
  {
    id: 'queue',
    name: 'Queue',
    tags: 'queue kafka rabbitmq sqs broker stream',
    w: 160,
    h: 60,
    prims: [
      R(0, 0, 160, 60, { round: true }),
      ...[30, 55, 80, 105].map((x) => R(x, 12, 16, 36, { fill: true })),
      A([125, 30], [152, 30])
    ]
  },
  {
    id: 'topic',
    name: 'Pub/sub topic',
    tags: 'topic pubsub event bus publish subscribe',
    w: 140,
    h: 100,
    prims: [
      E(0, 30, 40, 40),
      A([40, 50], [130, 10]),
      A([40, 50], [130, 50]),
      A([40, 50], [130, 90])
    ]
  },
  {
    id: 'api',
    name: 'API / gateway',
    tags: 'api gateway endpoint rest graphql',
    w: 120,
    h: 100,
    prims: [{ t: 'line', pts: polygon(60, 50, 50, 6, 0), closed: true }, T(36, 38, 'API', 20)]
  },
  {
    id: 'load-balancer',
    name: 'Load balancer',
    tags: 'load balancer lb proxy nginx ingress',
    w: 100,
    h: 100,
    prims: [E(0, 0, 100, 100), A([20, 50], [80, 50]), A([30, 50], [75, 25]), A([30, 50], [75, 75])]
  },
  {
    id: 'cloud',
    name: 'Cloud',
    tags: 'cloud internet aws gcp azure',
    w: 160,
    h: 100,
    prims: [
      {
        t: 'line',
        pts: [
          ...arc(40, 65, 30, 90, 270, 8),
          ...arc(75, 35, 32, 200, 340, 8),
          ...arc(122, 50, 24, 250, 400, 8),
          ...arc(110, 75, 20, 0, 90, 6)
        ],
        closed: true
      }
    ]
  },
  {
    id: 'container',
    name: 'Container',
    tags: 'container docker pod kubernetes k8s',
    w: 120,
    h: 90,
    prims: [
      R(0, 0, 120, 90),
      ...[24, 48, 72, 96].map((x) => L([x, 0], [x, 90])),
      L([0, 45], [120, 45])
    ]
  },
  {
    id: 'function',
    name: 'Function / lambda',
    tags: 'function lambda serverless faas',
    w: 100,
    h: 100,
    prims: [R(0, 0, 100, 100, { round: true }), T(36, 26, 'λ', 40)]
  },
  {
    id: 'bucket',
    name: 'Object storage',
    tags: 'bucket s3 blob object storage',
    w: 110,
    h: 100,
    prims: [E(0, 0, 110, 24), L([0, 12], [15, 100], [95, 100], [110, 12])]
  },
  {
    id: 'firewall',
    name: 'Firewall',
    tags: 'firewall security waf',
    w: 120,
    h: 90,
    prims: [
      R(0, 0, 120, 90),
      L([0, 30], [120, 30]),
      L([0, 60], [120, 60]),
      L([40, 0], [40, 30]),
      L([80, 0], [80, 30]),
      L([20, 30], [20, 60]),
      L([60, 30], [60, 60]),
      L([100, 30], [100, 60]),
      L([40, 60], [40, 90]),
      L([80, 60], [80, 90])
    ]
  },
  {
    id: 'scheduler',
    name: 'Scheduler / cron',
    tags: 'cron scheduler timer clock job',
    w: 100,
    h: 100,
    prims: [E(0, 0, 100, 100), L([50, 50], [50, 18]), L([50, 50], [74, 62])]
  },
  {
    id: 'client',
    name: 'Client',
    tags: 'client app consumer laptop',
    w: 140,
    h: 100,
    prims: [
      R(15, 0, 110, 72, { round: true }),
      L([0, 82], [140, 82], [128, 100], [12, 100], [0, 82])
    ]
  }
]

// ── Frontend ──

const frontend: Omit<IconDef, 'library'>[] = [
  {
    id: 'browser',
    name: 'Browser window',
    tags: 'browser web page window',
    w: 160,
    h: 110,
    prims: [
      R(0, 0, 160, 110, { round: true }),
      L([0, 22], [160, 22]),
      E(8, 7, 8, 8),
      E(20, 7, 8, 8),
      E(32, 7, 8, 8),
      R(50, 5, 100, 12, { round: true })
    ]
  },
  {
    id: 'phone',
    name: 'Mobile screen',
    tags: 'phone mobile ios android app screen',
    w: 70,
    h: 130,
    prims: [
      R(0, 0, 70, 130, { round: true }),
      R(25, 6, 20, 6, { round: true, fill: true }),
      L([25, 120], [45, 120])
    ]
  },
  {
    id: 'component-ui',
    name: 'UI component',
    tags: 'component react vue widget',
    w: 140,
    h: 80,
    prims: [R(0, 0, 140, 80, { round: true }), T(42, 26, '</>', 24)]
  },
  {
    id: 'screen',
    name: 'Page / screen',
    tags: 'page screen view route',
    w: 120,
    h: 150,
    prims: [
      R(0, 0, 120, 150),
      R(0, 0, 120, 24, { fill: true }),
      R(12, 36, 96, 40),
      L([12, 92], [108, 92]),
      L([12, 106], [108, 106]),
      L([12, 120], [80, 120])
    ]
  },
  {
    id: 'button',
    name: 'Button',
    tags: 'button cta action',
    w: 120,
    h: 44,
    prims: [R(0, 0, 120, 44, { round: true, fill: true })]
  },
  {
    id: 'form',
    name: 'Form',
    tags: 'form input field login',
    w: 140,
    h: 130,
    prims: [
      R(0, 0, 140, 130, { round: true }),
      R(15, 18, 110, 22, { round: true }),
      R(15, 52, 110, 22, { round: true }),
      R(70, 92, 55, 24, { round: true, fill: true })
    ]
  },
  {
    id: 'modal',
    name: 'Modal / dialog',
    tags: 'modal dialog popup overlay',
    w: 160,
    h: 120,
    prims: [
      R(0, 0, 160, 120, { dashed: true }),
      R(30, 20, 100, 80, { round: true }),
      L([118, 28], [124, 34]),
      L([124, 28], [118, 34])
    ]
  },
  {
    id: 'navbar',
    name: 'Navigation bar',
    tags: 'nav navbar menu header tabs',
    w: 180,
    h: 40,
    prims: [
      R(0, 0, 180, 40),
      E(10, 12, 16, 16),
      L([110, 20], [125, 20]),
      L([135, 20], [150, 20]),
      L([160, 20], [172, 20])
    ]
  },
  {
    id: 'store',
    name: 'State store',
    tags: 'store state redux zustand context',
    w: 110,
    h: 90,
    prims: [
      R(0, 15, 110, 75, { round: true }),
      L([20, 15], [20, 0], [90, 0], [90, 15]),
      E(40, 38, 30, 30)
    ]
  },
  {
    id: 'image',
    name: 'Image',
    tags: 'image picture media asset',
    w: 120,
    h: 90,
    prims: [
      R(0, 0, 120, 90),
      E(80, 14, 20, 20),
      L([0, 80], [40, 40], [70, 70], [90, 52], [120, 80])
    ]
  },
  {
    id: 'list',
    name: 'List / table',
    tags: 'list table grid rows data',
    w: 140,
    h: 110,
    prims: [
      R(0, 0, 140, 110),
      ...[22, 44, 66, 88].map((y) => L([0, y], [140, y])),
      L([40, 0], [40, 110])
    ]
  }
]

// ── General ──

const general: Omit<IconDef, 'library'>[] = [
  { id: 'box', name: 'Box', tags: 'box rectangle block', w: 160, h: 80, prims: [R(0, 0, 160, 80)] },
  {
    id: 'rounded',
    name: 'Rounded box',
    tags: 'rounded box card step',
    w: 160,
    h: 80,
    prims: [R(0, 0, 160, 80, { round: true })]
  },
  {
    id: 'circle',
    name: 'Circle',
    tags: 'circle node state',
    w: 90,
    h: 90,
    prims: [E(0, 0, 90, 90)]
  },
  {
    id: 'diamond',
    name: 'Diamond',
    tags: 'diamond decision gateway',
    w: 110,
    h: 80,
    prims: [{ t: 'diamond', x: 0, y: 0, w: 110, h: 80 }]
  },
  {
    id: 'sticky',
    name: 'Sticky note',
    tags: 'sticky note comment',
    w: 120,
    h: 120,
    prims: [
      {
        t: 'line',
        pts: [
          [0, 0],
          [120, 0],
          [120, 95],
          [95, 120],
          [0, 120]
        ],
        closed: true
      },
      L([95, 120], [95, 95], [120, 95])
    ]
  },
  {
    id: 'person',
    name: 'Person',
    tags: 'person user team owner',
    w: 80,
    h: 100,
    prims: [E(22, 0, 36, 36), L(...arc(40, 100, 38, 180, 360, 12))]
  },
  {
    id: 'check',
    name: 'Done',
    tags: 'check done tick ok pass',
    w: 80,
    h: 80,
    prims: [E(0, 0, 80, 80), L([20, 42], [35, 56], [62, 26])]
  },
  {
    id: 'cross',
    name: 'Failed',
    tags: 'cross fail error no',
    w: 80,
    h: 80,
    prims: [E(0, 0, 80, 80), L([25, 25], [55, 55]), L([55, 25], [25, 55])]
  },
  {
    id: 'warning',
    name: 'Warning',
    tags: 'warning risk caution',
    w: 90,
    h: 80,
    prims: [
      {
        t: 'line',
        pts: [
          [45, 0],
          [90, 80],
          [0, 80]
        ],
        closed: true
      },
      L([45, 26], [45, 54]),
      E(42, 62, 6, 6, { fill: true })
    ]
  },
  {
    id: 'milestone',
    name: 'Milestone',
    tags: 'milestone flag goal release',
    w: 70,
    h: 100,
    prims: [
      L([10, 100], [10, 0]),
      {
        t: 'line',
        pts: [
          [10, 4],
          [65, 18],
          [10, 34]
        ],
        closed: true,
        fill: true
      }
    ]
  },
  {
    id: 'timeline',
    name: 'Timeline',
    tags: 'timeline schedule roadmap',
    w: 220,
    h: 50,
    prims: [
      A([0, 25], [220, 25]),
      ...[30, 90, 150].map((x) => E(x - 7, 18, 14, 14, { fill: true }))
    ]
  }
]

const tag =
  (lib: LibraryId) =>
  (i: Omit<IconDef, 'library'>): IconDef => ({ ...i, library: lib })

export const ICONS: IconDef[] = [
  ...electrical.map(tag('electrical')),
  ...mechanical.map(tag('mechanical')),
  ...software.map(tag('software')),
  ...backend.map(tag('backend')),
  ...frontend.map(tag('frontend')),
  ...general.map(tag('general'))
]

export function iconById(id: string): IconDef | undefined {
  return ICONS.find((i) => i.id === id)
}

export function searchIcons(query: string, libraries?: LibraryId[]): IconDef[] {
  const q = query.trim().toLowerCase()
  return ICONS.filter((i) => !libraries || libraries.includes(i.library)).filter(
    (i) => !q || i.id.includes(q) || i.name.toLowerCase().includes(q) || i.tags.includes(q)
  )
}
