import { useEffect, useMemo, useRef, useState } from 'react'
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum
} from 'd3-force'
import { Search } from 'lucide-react'
import { openPath } from '@/lib/actions'
import { resolveColorValue } from '@/lib/canvas'
import type { GraphKind } from '@/lib/vaultIndex'
import { useVault } from '@/store/vault'

interface N extends SimulationNodeDatum {
  id: string
  label: string
  kind: GraphKind
  color: string
  r: number
  degree: number
}
type L = SimulationLinkDatum<N>

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

export function GraphView({ projectPath }: { projectPath?: string }) {
  const index = useVault((s) => s.index)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [query, setQuery] = useState('')
  const [showMissing, setShowMissing] = useState(false)
  const [showOrphans, setShowOrphans] = useState(true)
  const [hover, setHover] = useState<string | null>(null)
  const view = useRef({ x: 0, y: 0, k: 1 })
  const sim = useRef<Simulation<N, L> | null>(null)
  const nodesRef = useRef<N[]>([])
  const linksRef = useRef<L[]>([])
  const hoverRef = useRef<string | null>(null)
  hoverRef.current = hover
  const queryRef = useRef('')
  queryRef.current = query.trim().toLowerCase()
  const drawRef = useRef<() => void>(() => {})

  const graph = useMemo(() => {
    const projectColor = new Map(
      index.projects.map((p) => [p.path, resolveColorValue(p.color) ?? cssVar('--hull')])
    )
    let nodes = index.graph.nodes
    let edges = index.graph.edges
    if (!showMissing) {
      nodes = nodes.filter((n) => n.kind !== 'missing')
    }
    if (projectPath) {
      const inside = new Set(nodes.filter((n) => n.project === projectPath).map((n) => n.id))
      const near = new Set(inside)
      for (const e of edges) {
        if (inside.has(e.source)) near.add(e.target)
        if (inside.has(e.target)) near.add(e.source)
      }
      nodes = nodes.filter((n) => near.has(n.id))
    }
    const ids = new Set(nodes.map((n) => n.id))
    edges = edges.filter((e) => ids.has(e.source) && ids.has(e.target))
    const degree = new Map<string, number>()
    for (const e of edges) {
      degree.set(e.source, (degree.get(e.source) ?? 0) + 1)
      degree.set(e.target, (degree.get(e.target) ?? 0) + 1)
    }
    if (!showOrphans) nodes = nodes.filter((n) => (degree.get(n.id) ?? 0) > 0)
    return { nodes, edges, degree, projectColor }
  }, [index, projectPath, showMissing, showOrphans])

  // (Re)build the simulation, keeping positions of nodes that stay.
  useEffect(() => {
    const old = new Map(nodesRef.current.map((n) => [n.id, n]))
    const ink3 = cssVar('--ink-3')
    const nodes: N[] = graph.nodes.map((g) => {
      const prev = old.get(g.id)
      const deg = graph.degree.get(g.id) ?? 0
      const color =
        g.kind === 'missing' ? ink3 : g.project ? (graph.projectColor.get(g.project) ?? ink3) : ink3
      return {
        id: g.id,
        label: g.label,
        kind: g.kind,
        degree: deg,
        color,
        r: g.kind === 'project' ? 9 : 3.5 + Math.min(6, Math.sqrt(deg) * 1.4),
        x: prev?.x ?? (Math.random() - 0.5) * 400,
        y: prev?.y ?? (Math.random() - 0.5) * 400,
        vx: prev?.vx,
        vy: prev?.vy
      }
    })
    const links: L[] = graph.edges.map((e) => ({ source: e.source, target: e.target }))
    nodesRef.current = nodes
    linksRef.current = links
    sim.current?.stop()
    const s = forceSimulation<N>(nodes)
      .force(
        'link',
        forceLink<N, L>(links)
          .id((d) => d.id)
          .distance(50)
          .strength(0.6)
      )
      .force('charge', forceManyBody().strength(-120).distanceMax(400))
      .force('center', forceCenter(0, 0))
      .force('x', forceX(0).strength(0.04))
      .force('y', forceY(0).strength(0.04))
      .force(
        'collide',
        forceCollide<N>((d) => d.r + 4)
      )
      .alpha(old.size ? 0.4 : 1)
      .on('tick', () => drawRef.current())
    sim.current = s
    return () => {
      s.stop()
    }
  }, [graph])

  // Drawing and interaction on a 2D canvas, which stays fast for big vaults.
  useEffect(() => {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    let w = 0
    let h = 0
    const resize = () => {
      const r = canvas.parentElement!.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      w = r.width
      h = r.height
      canvas.width = w * dpr
      canvas.height = h * dpr
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (!view.current.x && !view.current.y)
        view.current = { x: w / 2, y: h / 2, k: nodesRef.current.length < 40 ? 1.6 : 1 }
      draw()
    }
    const draw = () => {
      const { x, y, k } = view.current
      const nodes = nodesRef.current
      const links = linksRef.current
      const hv = hoverRef.current
      const q = queryRef.current
      const neighbours = new Set<string>()
      if (hv) {
        neighbours.add(hv)
        for (const l of links) {
          const s = (l.source as N).id
          const t = (l.target as N).id
          if (s === hv) neighbours.add(t)
          if (t === hv) neighbours.add(s)
        }
      }
      const line = cssVar('--line-strong')
      const ink = cssVar('--ink')
      const ink2 = cssVar('--ink-2')
      const buoy = cssVar('--buoy')
      const paper = cssVar('--paper')
      ctx.clearRect(0, 0, w, h)
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(k, k)
      ctx.lineWidth = 1 / k
      for (const l of links) {
        const s = l.source as N
        const t = l.target as N
        const lit = hv && (s.id === hv || t.id === hv)
        ctx.strokeStyle = lit ? buoy : line
        ctx.globalAlpha = hv && !lit ? 0.25 : 0.9
        ctx.beginPath()
        ctx.moveTo(s.x!, s.y!)
        ctx.lineTo(t.x!, t.y!)
        ctx.stroke()
      }
      for (const n of nodes) {
        const dim = (hv && !neighbours.has(n.id)) || (q && !n.label.toLowerCase().includes(q))
        ctx.globalAlpha = dim ? 0.2 : 1
        ctx.beginPath()
        ctx.arc(n.x!, n.y!, n.r, 0, Math.PI * 2)
        if (n.kind === 'missing') {
          ctx.strokeStyle = n.color
          ctx.stroke()
        } else {
          ctx.fillStyle = n.color
          ctx.fill()
        }
        if (n.kind === 'project' || n.kind === 'board' || n.kind === 'canvas') {
          ctx.strokeStyle = paper
          ctx.lineWidth = 1.5 / k
          ctx.stroke()
          ctx.lineWidth = 1 / k
        }
        if (n.id === hv) {
          ctx.strokeStyle = buoy
          ctx.lineWidth = 2.5 / k
          ctx.stroke()
          ctx.lineWidth = 1 / k
        }
      }
      // Labels when zoomed in, for hubs, or for the hovered neighbourhood.
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      for (const n of nodes) {
        const show =
          k > 1.1 ||
          nodes.length <= 60 ||
          n.kind === 'project' ||
          neighbours.has(n.id) ||
          (q && n.label.toLowerCase().includes(q))
        if (!show) continue
        const dim = (hv && !neighbours.has(n.id)) || (q && !n.label.toLowerCase().includes(q))
        ctx.globalAlpha = dim ? 0.25 : 1
        ctx.fillStyle = n.id === hv ? ink : ink2
        ctx.font = `${n.kind === 'project' ? 600 : 450} ${12 / Math.max(k, 0.6)}px ${cssVar('--font')}`
        ctx.fillText(n.label, n.x!, n.y! + n.r + 3 / k)
      }
      ctx.restore()
    }
    drawRef.current = draw

    const toWorld = (cx: number, cy: number) => {
      const r = canvas.getBoundingClientRect()
      const { x, y, k } = view.current
      return { x: (cx - r.left - x) / k, y: (cy - r.top - y) / k }
    }
    const hit = (cx: number, cy: number) => {
      const p = toWorld(cx, cy)
      let best: N | null = null
      let bestD = Infinity
      for (const n of nodesRef.current) {
        const d = Math.hypot(n.x! - p.x, n.y! - p.y)
        if (d < Math.max(n.r + 4, 8 / view.current.k) && d < bestD) {
          best = n
          bestD = d
        }
      }
      return best
    }

    let drag: {
      node: N | null
      sx: number
      sy: number
      vx: number
      vy: number
      moved: boolean
    } | null = null
    const onDown = (e: PointerEvent) => {
      const node = hit(e.clientX, e.clientY)
      drag = {
        node,
        sx: e.clientX,
        sy: e.clientY,
        vx: view.current.x,
        vy: view.current.y,
        moved: false
      }
      canvas.setPointerCapture(e.pointerId)
      if (node) {
        node.fx = node.x
        node.fy = node.y
        sim.current?.alphaTarget(0.25).restart()
      }
    }
    const onMove = (e: PointerEvent) => {
      if (!drag) {
        const n = hit(e.clientX, e.clientY)
        const id = n?.id ?? null
        if (id !== hoverRef.current) {
          hoverRef.current = id
          setHover(id)
          canvas.style.cursor = id ? 'pointer' : 'grab'
          draw()
        }
        return
      }
      if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 3) drag.moved = true
      if (drag.node) {
        const p = toWorld(e.clientX, e.clientY)
        drag.node.fx = p.x
        drag.node.fy = p.y
      } else {
        view.current = {
          ...view.current,
          x: drag.vx + e.clientX - drag.sx,
          y: drag.vy + e.clientY - drag.sy
        }
        draw()
      }
    }
    const onUp = (e: PointerEvent) => {
      if (drag?.node) {
        drag.node.fx = null
        drag.node.fy = null
        sim.current?.alphaTarget(0)
        if (!drag.moved && !drag.node.id.startsWith('missing:'))
          openPath(drag.node.id, { newTab: e.ctrlKey || e.metaKey })
      }
      drag = null
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = canvas.getBoundingClientRect()
      const px = e.clientX - r.left
      const py = e.clientY - r.top
      const { x, y, k } = view.current
      const nk = Math.min(6, Math.max(0.15, k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))))
      view.current = { k: nk, x: px - ((px - x) / k) * nk, y: py - ((py - y) / k) * nk }
      draw()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(canvas.parentElement!)
    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    resize()
    return () => {
      ro.disconnect()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('wheel', onWheel)
    }
  }, [])

  useEffect(() => drawRef.current(), [query, hover])

  const hovered = hover ? graph.nodes.find((n) => n.id === hover) : null
  const hoveredDegree = hover ? (graph.degree.get(hover) ?? 0) : 0

  return (
    <div className="graph">
      <canvas ref={canvasRef} aria-label="Graph of notes and links" />
      <div className="graph-panel">
        <label className="board-filter">
          <Search size={14} />
          <input
            placeholder="Highlight notes"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={showOrphans}
            onChange={(e) => setShowOrphans(e.target.checked)}
          />{' '}
          Notes without links
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={showMissing}
            onChange={(e) => setShowMissing(e.target.checked)}
          />{' '}
          Links to missing notes
        </label>
        <p className="muted">
          {graph.nodes.length} notes · {graph.edges.length} links
        </p>
      </div>
      {hovered && (
        <div className="graph-hover">
          <strong>{hovered.label}</strong>
          <span className="muted">
            {hovered.kind === 'missing' ? 'Not created yet' : hovered.id} · {hoveredDegree} link
            {hoveredDegree === 1 ? '' : 's'}
          </span>
        </div>
      )}
    </div>
  )
}
