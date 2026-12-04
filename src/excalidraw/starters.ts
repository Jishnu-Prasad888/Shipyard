/** A first diagram for a new project in each domain. */

import type { Edge, Node } from './diagram'

export interface Starter {
  title: string
  layout: 'right' | 'down' | 'grid'
  nodes: Node[]
  edges: Edge[]
}

export const STARTERS: Record<string, Starter> = {
  general: {
    title: 'Overview',
    layout: 'right',
    nodes: [
      { ref: 'goal', icon: 'milestone', label: 'Goal', color: 'purple' },
      { ref: 'plan', shape: 'rounded', label: 'Plan', color: 'cyan', filled: true },
      { ref: 'done', icon: 'check', label: 'Done', color: 'green' }
    ],
    edges: [
      { from: 'goal', to: 'plan', label: 'leads to' },
      { from: 'plan', to: 'done' }
    ]
  },
  software: {
    title: 'Architecture',
    layout: 'right',
    nodes: [
      { ref: 'user', icon: 'actor', label: 'User' },
      { ref: 'app', icon: 'module', label: 'App', color: 'cyan' },
      { ref: 'lib', icon: 'package', label: 'Core library', color: 'purple' },
      { ref: 'repo', icon: 'repo', label: 'Repository', color: 'black' }
    ],
    edges: [
      { from: 'user', to: 'app', label: 'uses' },
      { from: 'app', to: 'lib', label: 'calls' },
      { from: 'lib', to: 'repo', label: 'lives in', dashed: true }
    ]
  },
  frontend: {
    title: 'Screens and flow',
    layout: 'right',
    nodes: [
      { ref: 'browser', icon: 'browser', label: 'Landing', color: 'blue' },
      { ref: 'form', icon: 'form', label: 'Sign up', color: 'purple' },
      { ref: 'screen', icon: 'screen', label: 'Dashboard', color: 'cyan' },
      { ref: 'store', icon: 'store', label: 'State store', color: 'orange' }
    ],
    edges: [
      { from: 'browser', to: 'form', label: 'click Start' },
      { from: 'form', to: 'screen', label: 'submit' },
      { from: 'screen', to: 'store', label: 'reads', dashed: true }
    ]
  },
  backend: {
    title: 'Services',
    layout: 'right',
    nodes: [
      { ref: 'client', icon: 'client', label: 'Client' },
      { ref: 'lb', icon: 'load-balancer', label: 'Load balancer', color: 'blue' },
      { ref: 'api', icon: 'api', label: 'API', color: 'green' },
      { ref: 'db', icon: 'database', label: 'Database', color: 'purple' },
      { ref: 'queue', icon: 'queue', label: 'Jobs queue', color: 'orange' }
    ],
    edges: [
      { from: 'client', to: 'lb', label: 'HTTPS' },
      { from: 'lb', to: 'api' },
      { from: 'api', to: 'db', label: 'reads/writes' },
      { from: 'api', to: 'queue', label: 'publishes', dashed: true }
    ]
  },
  electrical: {
    title: 'Block diagram',
    layout: 'right',
    nodes: [
      { ref: 'bat', icon: 'battery', label: 'Battery 3.7 V', color: 'orange' },
      { ref: 'fuse', icon: 'fuse', label: 'Fuse 1 A', color: 'red' },
      { ref: 'reg', icon: 'ic', label: 'Regulator 3.3 V', color: 'blue' },
      { ref: 'mcu', icon: 'ic', label: 'MCU', color: 'purple' },
      { ref: 'sensor', icon: 'sensor', label: 'Sensor', color: 'green' }
    ],
    edges: [
      { from: 'bat', to: 'fuse', label: 'VBAT' },
      { from: 'fuse', to: 'reg' },
      { from: 'reg', to: 'mcu', label: '3V3' },
      { from: 'mcu', to: 'sensor', label: 'I2C', heads: 'both' }
    ]
  },
  mechanical: {
    title: 'Drive train',
    layout: 'right',
    nodes: [
      { ref: 'motor', icon: 'motor-m', label: 'Motor', color: 'blue' },
      { ref: 'gears', icon: 'gear-pair', label: 'Gearbox 1:5', color: 'orange' },
      { ref: 'shaft', icon: 'shaft', label: 'Output shaft', color: 'black' },
      { ref: 'bearing', icon: 'bearing', label: 'Bearing', color: 'purple' }
    ],
    edges: [
      { from: 'motor', to: 'gears', label: 'torque' },
      { from: 'gears', to: 'shaft' },
      { from: 'shaft', to: 'bearing', label: 'supported by', dashed: true }
    ]
  },
  embedded: {
    title: 'Hardware and firmware',
    layout: 'right',
    nodes: [
      { ref: 'mcu', icon: 'ic', label: 'MCU', color: 'purple' },
      { ref: 'sensor', icon: 'sensor', label: 'Sensor', color: 'green' },
      { ref: 'led', icon: 'led', label: 'Status LED', color: 'red' },
      { ref: 'fw', icon: 'module', label: 'Firmware', color: 'cyan' }
    ],
    edges: [
      { from: 'mcu', to: 'sensor', label: 'SPI', heads: 'both' },
      { from: 'mcu', to: 'led', label: 'GPIO' },
      { from: 'fw', to: 'mcu', label: 'runs on', dashed: true }
    ]
  },
  data: {
    title: 'Pipeline',
    layout: 'right',
    nodes: [
      { ref: 'src', icon: 'database', label: 'Raw data', color: 'black' },
      { ref: 'etl', icon: 'process', label: 'Clean + features', color: 'orange' },
      { ref: 'model', icon: 'function', label: 'Model', color: 'purple' },
      { ref: 'api', icon: 'api', label: 'Serving', color: 'green' }
    ],
    edges: [
      { from: 'src', to: 'etl' },
      { from: 'etl', to: 'model', label: 'trains' },
      { from: 'model', to: 'api', label: 'deploys' }
    ]
  }
}
