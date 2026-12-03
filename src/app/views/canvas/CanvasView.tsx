import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as RPointerEvent
} from 'react'
import {
  ArrowRight,
  BoxSelect,
  CheckSquare,
  Copy,
  FileSymlink,
  Link2,
  Maximize,
  Minus,
  Pencil,
  Plus,
  Redo2,
  StickyNote,
  Trash2,
  Undo2
} from 'lucide-react'
import { ask } from '@/components/overlays'
import { openUrl } from '@/components/Markdown'
import { pickFile } from '@/components/FilePicker'
import { DRAG_PATH } from '@/components/Sidebar'
import { openPath } from '@/lib/actions'
import {
  anchor,
  bestSides,
  bounds,
  canvasId,
  edgePath,
  nodesInGroup,
  resolveColor,
  type CanvasEdge,
  type CanvasNode,
  type Side
} from '@/lib/canvas'
import { addTask, blockIdFor, projectBoard } from '@/lib/taskOps'
import { useUi } from '@/store/ui'
import { useVault } from '@/store/vault'
import { NodeContent } from './NodeContent'
import { useCanvasDoc } from './useCanvasDoc'

export const DRAG_TASK = 'application/x-shipyard-task'

interface PointerLike {
  clientX: number
  clientY: number
  altKey: boolean
}

interface Viewport {
  x: number
  y: number
  z: number
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | {
      kind: 'move'
      sx: number
      sy: number
      start: Map<string, { x: number; y: number }>
      moved: boolean
    }
  | { kind: 'resize'; id: string; sx: number; sy: number; w: number; h: number }
  | { kind: 'connect'; from: string; side: Side; x: number; y: number }
  | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; additive: boolean }

const SIDES: Side[] = ['top', 'right', 'bottom', 'left']
const MIN_Z = 0.1
const MAX_Z = 2.5
const GRID = 20

let clipboard: { nodes: CanvasNode[]; edges: CanvasEdge[] } | null = null

const snap = (v: number) => Math.round(v / 10) * 10

function bezierMid(
  from: { x: number; y: number },
  fs: Side,
  to: { x: number; y: number },
  ts: Side
) {
  const d = edgePath(from, fs, to, ts)
  const n = d.match(/-?\d+(\.\d+)?/g)!.map(Number)
  const [x0, y0, x1, y1, x2, y2, x3, y3] = n
  const t = 0.5
  const m = (a: number, b: number, c: number, e: number) =>
    (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * e
  return { x: m(x0, x1, x2, x3), y: m(y0, y1, y2, y3) }
}

function sideAt(node: CanvasNode, p: { x: number; y: number }): Side {
  const d = {
    top: Math.abs(p.y - node.y),
    bottom: Math.abs(p.y - (node.y + node.height)),
    left: Math.abs(p.x - node.x),
    right: Math.abs(p.x - (node.x + node.width))
  }
  return (Object.keys(d) as Side[]).sort((a, b) => d[a] - d[b])[0]
}

export function CanvasView({ path }: { path: string }) {
  const { data, dataRef, update, checkpoint, undo, redo, missing } = useCanvasDoc(path)
  const box = useRef<HTMLDivElement>(null)
  const [vp, setVp] = useState<Viewport>(() => {
    try {
      const saved = sessionStorage.getItem('canvas-vp:' + path)
      if (saved) return JSON.parse(saved)
    } catch {
      /* ignore */
    }
    return { x: 0, y: 0, z: 1 }
  })
  const vpRef = useRef(vp)
  vpRef.current = vp
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  dragRef.current = drag
  const spaceDown = useRef(false)
  const index = useVault((s) => s.index)
  const fitted = useRef(false)

  useEffect(() => {
    try {
      sessionStorage.setItem('canvas-vp:' + path, JSON.stringify(vp))
    } catch {
      /* ignore */
    }
  }, [vp, path])

  const toWorld = useCallback((cx: number, cy: number) => {
    const r = box.current!.getBoundingClientRect()
    const v = vpRef.current
    return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z }
  }, [])

  const center = useCallback(() => {
    const r = box.current!.getBoundingClientRect()
    return toWorld(r.left + r.width / 2, r.top + r.height / 2)
  }, [toWorld])

  const fit = useCallback(() => {
    const el = box.current
    if (!el) return
    const nodes = dataRef.current.nodes
    const r = el.getBoundingClientRect()
    if (!nodes.length) return setVp({ x: r.width / 2, y: r.height / 2, z: 1 })
    const b = bounds(nodes)
    const pad = 80
    const z = Math.max(
      MIN_Z,
      Math.min(1, (r.width - pad * 2) / b.width, (r.height - pad * 2) / b.height)
    )
    setVp({
      z,
      x: r.width / 2 - (b.x + b.width / 2) * z,
      y: r.height / 2 - (b.y + b.height / 2) * z
    })
  }, [dataRef])

  useLayoutEffect(() => {
    if (fitted.current || missing) return
    fitted.current = true
    if (!sessionStorage.getItem('canvas-vp:' + path)) fit()
  }, [fit, path, missing])

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const r = box.current!.getBoundingClientRect()
    const px = (cx ?? r.left + r.width / 2) - r.left
    const py = (cy ?? r.top + r.height / 2) - r.top
    setVp((v) => {
      const z = Math.min(MAX_Z, Math.max(MIN_Z, v.z * factor))
      return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z }
    })
  }, [])

  // Wheel: scroll to pan, Ctrl/⌘ (or pinch) to zoom. Needs a non-passive listener.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const scrollable = (e.target as HTMLElement).closest(
        '.node.selected .node-scroll'
      ) as HTMLElement | null
      if (scrollable && scrollable.scrollHeight > scrollable.clientHeight && !e.ctrlKey) return
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY)
      else
        setVp((v) => ({
          ...v,
          x: v.x - (e.shiftKey ? e.deltaY : e.deltaX),
          y: v.y - (e.shiftKey ? 0 : e.deltaY)
        }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt, missing])

  const nodesById = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data.nodes])

  // ── Creating things ──

  const addNode = useCallback(
    (
      node: Omit<CanvasNode, 'id'> & { id?: string; x: number; y: number },
      opts?: { edit?: boolean; connectFrom?: { id: string; side: Side } }
    ) => {
      const id = node.id ?? canvasId()
      const full = { ...node, id, x: snap(node.x), y: snap(node.y) } as CanvasNode
      update((d) => {
        const edges = [...d.edges]
        if (opts?.connectFrom) {
          const from = d.nodes.find((n) => n.id === opts.connectFrom!.id)
          if (from)
            edges.push({
              id: canvasId(),
              fromNode: from.id,
              fromSide: opts.connectFrom.side,
              toNode: id,
              toSide: bestSides(from, full)[1],
              toEnd: 'arrow'
            })
        }
        return { ...d, nodes: [...d.nodes, full], edges }
      })
      setSelected(new Set([id]))
      setSelectedEdge(null)
      if (opts?.edit) setEditing(id)
      return id
    },
    [update]
  )

  const addText = (at = center(), connectFrom?: { id: string; side: Side }) =>
    addNode(
      { type: 'text', text: '', x: at.x - 130, y: at.y - 40, width: 260, height: 90 } as CanvasNode,
      { edit: true, connectFrom }
    )

  const addTaskNode = async (at = center()) => {
    const title = await ask({
      title: 'New task',
      label: 'Task',
      confirmLabel: 'Add task',
      placeholder: 'What needs doing?'
    })
    if (!title) return
    const board = await projectBoard(undefined, path)
    const added = await addTask(board, title, true)
    if (!added?.id) return
    addNode({
      type: 'file',
      file: board,
      subpath: `#^${added.id}`,
      x: at.x - 140,
      y: at.y - 50,
      width: 280,
      height: 100
    } as CanvasNode)
  }

  const addFileNode = async (at = center()) => {
    const file = await pickFile('Add a file to the canvas', (p) => p !== path)
    if (!file) return
    const isNote = file.endsWith('.md') && !index.boards.has(file)
    addNode({
      type: 'file',
      file,
      x: at.x - 160,
      y: at.y - 100,
      width: 320,
      height: isNote ? 260 : 140
    } as CanvasNode)
  }

  const addLinkNode = async (at = center(), url?: string) => {
    const value =
      url ??
      (await ask({
        title: 'Add a link',
        label: 'Web, GitHub or Google Docs address',
        placeholder: 'https://',
        confirmLabel: 'Add link',
        validate: (v) =>
          /^https?:\/\/\S+$/.test(v.trim()) ? null : 'Enter a full address starting with https://'
      }))
    if (!value) return
    addNode({
      type: 'link',
      url: value.trim(),
      x: at.x - 150,
      y: at.y - 55,
      width: 300,
      height: 110
    } as CanvasNode)
  }

  const addGroup = async () => {
    const chosen = data.nodes.filter((n) => selected.has(n.id))
    const label = await ask({
      title: 'New group',
      label: 'Label',
      value: 'Group',
      confirmLabel: 'Add group'
    })
    if (label === null) return
    const b = chosen.length ? bounds(chosen) : { ...center(), width: 400, height: 300 }
    const pad = 40
    const group = {
      id: canvasId(),
      type: 'group',
      label,
      x: b.x - pad,
      y: b.y - pad - (chosen.length ? 20 : 150),
      width: b.width + pad * 2,
      height: b.height + pad * 2 + (chosen.length ? 20 : 0)
    } as CanvasNode
    if (!chosen.length) {
      group.x -= 200
    }
    // Groups go first so they draw underneath.
    update((d) => ({ ...d, nodes: [group, ...d.nodes] }))
    setSelected(new Set([group.id]))
  }

  const removeSelection = useCallback(() => {
    if (selectedEdge) {
      update((d) => ({ ...d, edges: d.edges.filter((e) => e.id !== selectedEdge) }))
      setSelectedEdge(null)
      return
    }
    if (!selected.size) return
    update((d) => ({
      ...d,
      nodes: d.nodes.filter((n) => !selected.has(n.id)),
      edges: d.edges.filter((e) => !selected.has(e.fromNode) && !selected.has(e.toNode))
    }))
    setSelected(new Set())
  }, [selected, selectedEdge, update])

  const duplicate = useCallback(
    (
      source = {
        nodes: dataRef.current.nodes.filter((n) => selected.has(n.id)),
        edges: dataRef.current.edges
      }
    ) => {
      if (!source.nodes.length) return
      const map = new Map(source.nodes.map((n) => [n.id, canvasId()]))
      const nodes = source.nodes.map((n) => ({
        ...n,
        id: map.get(n.id)!,
        x: n.x + 40,
        y: n.y + 40
      }))
      const edges = source.edges
        .filter((e) => map.has(e.fromNode) && map.has(e.toNode))
        .map((e) => ({
          ...e,
          id: canvasId(),
          fromNode: map.get(e.fromNode)!,
          toNode: map.get(e.toNode)!
        }))
      update((d) => ({ ...d, nodes: [...d.nodes, ...nodes], edges: [...d.edges, ...edges] }))
      setSelected(new Set(nodes.map((n) => n.id)))
    },
    [dataRef, selected, update]
  )

  // ── Keyboard ──

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || (e.target as HTMLElement).closest('input, textarea')) return
    const cmd = e.ctrlKey || e.metaKey
    const key = e.key.toLowerCase()
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      removeSelection()
    } else if (cmd && key === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    } else if (cmd && key === 'y') {
      e.preventDefault()
      redo()
    } else if (cmd && key === 'a') {
      e.preventDefault()
      setSelected(new Set(data.nodes.map((n) => n.id)))
    } else if (cmd && key === 'd') {
      e.preventDefault()
      duplicate()
    } else if (cmd && key === 'c') {
      const nodes = data.nodes.filter((n) => selected.has(n.id))
      if (nodes.length) clipboard = { nodes, edges: data.edges }
    } else if (e.key === 'Escape') {
      setSelected(new Set())
      setSelectedEdge(null)
    } else if (e.key === 'Enter' && selected.size === 1) {
      const n = nodesById.get([...selected][0])
      if (n?.type === 'text') {
        e.preventDefault()
        setEditing(n.id)
      } else if (n) openNode(n, false)
    } else if (e.key === ' ') {
      spaceDown.current = true
    } else if (e.key.startsWith('Arrow') && selected.size) {
      e.preventDefault()
      const step = e.shiftKey ? 50 : 10
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
      update((d) => ({
        ...d,
        nodes: d.nodes.map((n) => (selected.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n))
      }))
    } else if (key === '0' && cmd) {
      e.preventDefault()
      fit()
    } else if ((key === '=' || key === '+') && cmd) {
      e.preventDefault()
      zoomAt(1.2)
    } else if (key === '-' && cmd) {
      e.preventDefault()
      zoomAt(1 / 1.2)
    }
  }

  const onPaste = (e: React.ClipboardEvent) => {
    if (editing || (e.target as HTMLElement).closest('input, textarea')) return
    e.preventDefault()
    const text = e.clipboardData.getData('text/plain').trim()
    if (!text) {
      if (clipboard) duplicate(clipboard)
      return
    }
    if (/^https?:\/\/\S+$/.test(text)) return void addLinkNode(center(), text)
    const c = center()
    addNode({
      type: 'text',
      text,
      x: c.x - 150,
      y: c.y - 50,
      width: 300,
      height: 120
    } as CanvasNode)
  }

  // ── Pointer interactions ──

  // While dragging, follow the pointer anywhere in the window.
  const startDrag = (d: Drag) => setDrag(d)

  const onBackgroundDown = (e: RPointerEvent) => {
    if (
      e.target !== e.currentTarget &&
      !(e.target as HTMLElement).classList.contains('canvas-world')
    )
      return
    box.current?.focus()
    setEditing(null)
    if (e.button === 1 || spaceDown.current || (e.button === 0 && !e.shiftKey)) {
      if (e.button === 0 && !e.shiftKey) {
        setSelected(new Set())
        setSelectedEdge(null)
      }
      startDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, vx: vp.x, vy: vp.y })
    } else if (e.button === 0 && e.shiftKey) {
      const p = toWorld(e.clientX, e.clientY)
      startDrag({ kind: 'marquee', x0: p.x, y0: p.y, x1: p.x, y1: p.y, additive: true })
    }
  }

  const onNodeDown = (e: RPointerEvent, node: CanvasNode) => {
    if (e.button !== 0) return
    if (editing === node.id) return
    e.stopPropagation()
    box.current?.focus()
    setSelectedEdge(null)
    let sel = selected
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      sel = new Set(selected)
      if (sel.has(node.id)) sel.delete(node.id)
      else sel.add(node.id)
    } else if (!selected.has(node.id)) sel = new Set([node.id])
    setSelected(sel)
    if (editing) setEditing(null)
    // Groups carry the nodes inside them.
    const moving = new Set(sel)
    for (const id of sel) {
      const n = nodesById.get(id)
      if (n?.type === 'group') nodesInGroup(data, n).forEach((m) => moving.add(m.id))
    }
    const start = new Map<string, { x: number; y: number }>()
    for (const id of moving) {
      const n = nodesById.get(id)
      if (n) start.set(id, { x: n.x, y: n.y })
    }
    const p = toWorld(e.clientX, e.clientY)
    startDrag({ kind: 'move', sx: p.x, sy: p.y, start, moved: false })
  }

  const onPointerMove = (e: PointerLike) => {
    const d = dragRef.current
    if (!d) return
    if (d.kind === 'pan') {
      setVp((v) => ({ ...v, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy }))
      return
    }
    const p = toWorld(e.clientX, e.clientY)
    if (d.kind === 'move') {
      const dx = p.x - d.sx
      const dy = p.y - d.sy
      if (!d.moved) {
        if (Math.hypot(dx, dy) * vp.z < 3) return
        checkpoint()
        d.moved = true
      }
      update(
        (doc) => ({
          ...doc,
          nodes: doc.nodes.map((n) => {
            const s = d.start.get(n.id)
            return s
              ? {
                  ...n,
                  x: e.altKey ? s.x + dx : snap(s.x + dx),
                  y: e.altKey ? s.y + dy : snap(s.y + dy)
                }
              : n
          })
        }),
        false
      )
    } else if (d.kind === 'resize') {
      update(
        (doc) => ({
          ...doc,
          nodes: doc.nodes.map((n) =>
            n.id === d.id
              ? {
                  ...n,
                  width: Math.max(80, snap(d.w + p.x - d.sx)),
                  height: Math.max(40, snap(d.h + p.y - d.sy))
                }
              : n
          )
        }),
        false
      )
    } else if (d.kind === 'connect') {
      setDrag({ ...d, x: p.x, y: p.y })
      const over = [...data.nodes]
        .reverse()
        .find(
          (n) =>
            n.type !== 'group' &&
            p.x >= n.x &&
            p.x <= n.x + n.width &&
            p.y >= n.y &&
            p.y <= n.y + n.height
        )
      setHover(over?.id ?? null)
    } else if (d.kind === 'marquee') {
      setDrag({ ...d, x1: p.x, y1: p.y })
    }
  }

  const onPointerUp = (e: PointerLike) => {
    const d = dragRef.current
    setDrag(null)
    if (!d) return
    if (d.kind === 'connect') {
      const p = toWorld(e.clientX, e.clientY)
      const target = [...data.nodes]
        .reverse()
        .find(
          (n) =>
            n.id !== d.from &&
            p.x >= n.x &&
            p.x <= n.x + n.width &&
            p.y >= n.y &&
            p.y <= n.y + n.height
        )
      const from = nodesById.get(d.from)
      if (!from) return
      if (target) {
        if (data.edges.some((x) => x.fromNode === d.from && x.toNode === target.id)) return
        update((doc) => ({
          ...doc,
          edges: [
            ...doc.edges,
            {
              id: canvasId(),
              fromNode: d.from,
              fromSide: d.side,
              toNode: target.id,
              toSide: sideAt(target, p),
              toEnd: 'arrow'
            }
          ]
        }))
      } else if (Math.hypot(p.x - anchor(from, d.side).x, p.y - anchor(from, d.side).y) > 30) {
        // Dropped on empty canvas: make a new card there, already connected.
        const at = {
          x: p.x + (d.side === 'left' ? -130 : d.side === 'right' ? 130 : 0),
          y: p.y + (d.side === 'top' ? -45 : d.side === 'bottom' ? 45 : 0)
        }
        addText(at, { id: d.from, side: d.side })
      }
    } else if (d.kind === 'marquee') {
      const x0 = Math.min(d.x0, d.x1)
      const x1 = Math.max(d.x0, d.x1)
      const y0 = Math.min(d.y0, d.y1)
      const y1 = Math.max(d.y0, d.y1)
      const inside = data.nodes.filter(
        (n) => n.x >= x0 && n.y >= y0 && n.x + n.width <= x1 && n.y + n.height <= y1
      )
      setSelected(new Set([...(d.additive ? selected : []), ...inside.map((n) => n.id)]))
    }
  }

  const handlers = useRef({ move: onPointerMove, up: onPointerUp })
  handlers.current = { move: onPointerMove, up: onPointerUp }
  const dragging = drag !== null
  useEffect(() => {
    if (!dragging) return
    const move = (e: PointerEvent) => handlers.current.move(e)
    const up = (e: PointerEvent) => handlers.current.up(e)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [dragging])

  const openNode = (n: CanvasNode, newTab: boolean) => {
    if (n.type === 'file') {
      const sub = n.subpath?.replace(/^#/, '')
      if (sub?.startsWith('^') && index.boards.has(n.file)) {
        const t = index.tasks.find((t) => t.path === n.file && t.meta.blockId === sub.slice(1))
        if (t) return useUi.getState().openTask({ path: t.path, lane: t.lane, card: t.card })
      }
      openPath(n.file, { newTab, focus: sub })
    } else if (n.type === 'link') openUrl(n.url)
    else if (n.type === 'text') setEditing(n.id)
  }

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    const at = toWorld(e.clientX, e.clientY)
    const file = e.dataTransfer.getData(DRAG_PATH)
    const task = e.dataTransfer.getData(DRAG_TASK)
    const text = e.dataTransfer.getData('text/plain')
    if (task) {
      const t = JSON.parse(task) as { path: string; lane: number; card: number }
      const id = await blockIdFor(t.path, t.lane, t.card)
      if (id)
        addNode({
          type: 'file',
          file: t.path,
          subpath: `#^${id}`,
          x: at.x - 140,
          y: at.y - 50,
          width: 280,
          height: 100
        } as CanvasNode)
    } else if (file) {
      const isNote = file.endsWith('.md') && !index.boards.has(file)
      addNode({
        type: 'file',
        file,
        x: at.x - 160,
        y: at.y - 60,
        width: 320,
        height: isNote ? 260 : 140
      } as CanvasNode)
    } else if (/^https?:\/\/\S+$/.test(text.trim())) addLinkNode(at, text.trim())
    else if (text.trim())
      addNode({
        type: 'text',
        text: text.trim(),
        x: at.x - 150,
        y: at.y - 50,
        width: 300,
        height: 120
      } as CanvasNode)
  }

  // ── Rendering ──

  const ordered = useMemo(
    () => [
      ...data.nodes
        .filter((n) => n.type === 'group')
        .sort((a, b) => b.width * b.height - a.width * a.height),
      ...data.nodes.filter((n) => n.type !== 'group')
    ],
    [data.nodes]
  )

  const selection = data.nodes.filter((n) => selected.has(n.id))
  const selBounds = selection.length ? bounds(selection) : null
  const edgeSel = selectedEdge ? data.edges.find((e) => e.id === selectedEdge) : null

  const setColor = (color?: string) => {
    if (edgeSel)
      update((d) => ({
        ...d,
        edges: d.edges.map((e) => (e.id === edgeSel.id ? { ...e, color } : e))
      }))
    else
      update((d) => ({
        ...d,
        nodes: d.nodes.map((n) => (selected.has(n.id) ? { ...n, color } : n))
      }))
  }

  if (missing)
    return (
      <div className="empty">
        <h3>This canvas is missing</h3>
        <p>It may have been moved or deleted.</p>
      </div>
    )

  const gridSize = GRID * vp.z
  const marquee = drag?.kind === 'marquee' ? drag : null
  const connecting = drag?.kind === 'connect' ? drag : null

  return (
    <div className="canvas-wrap">
      <div
        ref={box}
        className={`canvas${drag?.kind === 'pan' ? ' panning' : ''}`}
        tabIndex={0}
        style={{
          backgroundSize: `${gridSize}px ${gridSize}px`,
          backgroundPosition: `${vp.x}px ${vp.y}px`
        }}
        onPointerDown={onBackgroundDown}
        onDoubleClick={(e) => {
          if (
            e.target === e.currentTarget ||
            (e.target as HTMLElement).classList.contains('canvas-world')
          )
            addText(toWorld(e.clientX, e.clientY))
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(e) => e.key === ' ' && (spaceDown.current = false)}
        onPaste={onPaste}
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }}
        onDrop={onDrop}
        aria-label="Canvas"
      >
        <div
          className="canvas-world"
          style={{ transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.z})` }}
        >
          <svg className="canvas-edges" width="1" height="1">
            <defs>
              <marker
                id="arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
              </marker>
            </defs>
            {data.edges.map((edge) => {
              const a = nodesById.get(edge.fromNode)
              const b = nodesById.get(edge.toNode)
              if (!a || !b) return null
              const [fs, ts] = bestSides(a, b)
              const fromSide = edge.fromSide ?? fs
              const toSide = edge.toSide ?? ts
              const p1 = anchor(a, fromSide)
              const p2 = anchor(b, toSide)
              const d = edgePath(p1, fromSide, p2, toSide)
              const color = resolveColor(edge.color) ?? 'var(--ink-3)'
              const sel = selectedEdge === edge.id
              const mid = edge.label ? bezierMid(p1, fromSide, p2, toSide) : null
              return (
                <g key={edge.id} className={sel ? 'edge selected' : 'edge'}>
                  <path
                    d={d}
                    className="edge-hit"
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      box.current?.focus()
                      setSelected(new Set())
                      setSelectedEdge(edge.id)
                    }}
                    onDoubleClick={async (e) => {
                      e.stopPropagation()
                      const label = await ask({
                        title: 'Connection label',
                        value: edge.label ?? '',
                        confirmLabel: 'Save'
                      })
                      if (label !== null)
                        update((doc) => ({
                          ...doc,
                          edges: doc.edges.map((x) => (x.id === edge.id ? { ...x, label } : x))
                        }))
                    }}
                  />
                  <path
                    d={d}
                    className="edge-line"
                    style={{ stroke: sel ? 'var(--buoy)' : color }}
                    markerEnd={edge.toEnd === 'none' ? undefined : 'url(#arrow)'}
                    markerStart={edge.fromEnd === 'arrow' ? 'url(#arrow)' : undefined}
                  />
                  {mid && (
                    <foreignObject
                      x={mid.x - 80}
                      y={mid.y - 12}
                      width="160"
                      height="24"
                      style={{ overflow: 'visible' }}
                    >
                      <div className="edge-label">{edge.label}</div>
                    </foreignObject>
                  )}
                </g>
              )
            })}
            {connecting &&
              (() => {
                const from = nodesById.get(connecting.from)
                if (!from) return null
                const p1 = anchor(from, connecting.side)
                const target = hover ? nodesById.get(hover) : null
                const toSide = target
                  ? sideAt(target, connecting)
                  : ({ top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const)[
                      connecting.side
                    ]
                const p2 = target ? anchor(target, toSide) : connecting
                return (
                  <path
                    d={edgePath(p1, connecting.side, p2, toSide)}
                    className="edge-line pending"
                    markerEnd="url(#arrow)"
                  />
                )
              })()}
          </svg>

          {ordered.map((node) => {
            const isSel = selected.has(node.id)
            const color = resolveColor(node.color)
            const isEditing = editing === node.id
            return (
              <div
                key={node.id}
                className={`node node-${node.type}${isSel ? ' selected' : ''}${hover === node.id && connecting ? ' drop-target' : ''}`}
                style={{
                  left: node.x,
                  top: node.y,
                  width: node.width,
                  height: node.height,
                  ['--node-color' as string]: color ?? 'var(--line-strong)'
                }}
                data-colored={color ? '' : undefined}
                onPointerDown={(e) => onNodeDown(e, node)}
                onPointerEnter={() => !drag && setHover(node.id)}
                onPointerLeave={() => !drag && setHover((h) => (h === node.id ? null : h))}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  if (node.type === 'group') {
                    ask({
                      title: 'Group label',
                      value: node.label ?? '',
                      confirmLabel: 'Save'
                    }).then((label) => {
                      if (label !== null)
                        update((d) => ({
                          ...d,
                          nodes: d.nodes.map((n) => (n.id === node.id ? { ...n, label } : n))
                        }))
                    })
                  } else openNode(node, e.ctrlKey || e.metaKey)
                }}
              >
                {node.type === 'group' && (
                  <div className="group-label">{node.label || 'Group'}</div>
                )}
                {isEditing && node.type === 'text' ? (
                  <textarea
                    className="node-editor"
                    autoFocus
                    defaultValue={node.text}
                    placeholder="Write in Markdown…"
                    onPointerDown={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                        e.preventDefault()
                        ;(e.target as HTMLTextAreaElement).blur()
                      }
                    }}
                    onBlur={(e) => {
                      const text = e.target.value
                      setEditing(null)
                      box.current?.focus()
                      if (!text.trim() && !node.text) {
                        update((d) => ({
                          ...d,
                          nodes: d.nodes.filter((n) => n.id !== node.id),
                          edges: d.edges.filter(
                            (x) => x.fromNode !== node.id && x.toNode !== node.id
                          )
                        }))
                        return
                      }
                      if (text !== node.text)
                        update((d) => ({
                          ...d,
                          nodes: d.nodes.map((n) => (n.id === node.id ? { ...n, text } : n))
                        }))
                    }}
                  />
                ) : (
                  node.type !== 'group' && (
                    <NodeContent
                      node={node}
                      onTextToggle={(line) =>
                        node.type === 'text' &&
                        update((d) => ({
                          ...d,
                          nodes: d.nodes.map((n) => {
                            if (n.id !== node.id || n.type !== 'text') return n
                            const lines = n.text.split('\n')
                            lines[line] = lines[line]?.replace(/\[([ xX])\]/, (_m, c: string) =>
                              c === ' ' ? '[x]' : '[ ]'
                            )
                            return { ...n, text: lines.join('\n') }
                          })
                        }))
                      }
                    />
                  )
                )}
                {(isSel || hover === node.id) &&
                  !drag &&
                  !isEditing &&
                  SIDES.map((side) => (
                    <div
                      key={side}
                      className={`handle handle-${side}`}
                      style={{ ['--hs' as string]: `${Math.max(10, 12 / vp.z)}px` }}
                      title="Drag to connect"
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        const p = toWorld(e.clientX, e.clientY)
                        startDrag({ kind: 'connect', from: node.id, side, x: p.x, y: p.y })
                      }}
                    />
                  ))}
                {isSel && selected.size === 1 && !isEditing && (
                  <div
                    className="resize"
                    style={{ ['--hs' as string]: `${Math.max(12, 14 / vp.z)}px` }}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      checkpoint()
                      const p = toWorld(e.clientX, e.clientY)
                      startDrag({
                        kind: 'resize',
                        id: node.id,
                        sx: p.x,
                        sy: p.y,
                        w: node.width,
                        h: node.height
                      })
                    }}
                  />
                )}
              </div>
            )
          })}

          {marquee && (
            <div
              className="marquee"
              style={{
                left: Math.min(marquee.x0, marquee.x1),
                top: Math.min(marquee.y0, marquee.y1),
                width: Math.abs(marquee.x1 - marquee.x0),
                height: Math.abs(marquee.y1 - marquee.y0)
              }}
            />
          )}
        </div>

        {data.nodes.length === 0 && (
          <div className="canvas-hint">
            <h3>An empty canvas</h3>
            <p>
              Double-click to write a card, drag files or board cards in, or use the toolbar below.
              Drag from a card’s edge to connect it.
            </p>
          </div>
        )}

        {(selBounds || edgeSel) && !drag && !editing && (
          <div
            className="sel-toolbar"
            style={
              selBounds
                ? {
                    left: vp.x + (selBounds.x + selBounds.width / 2) * vp.z,
                    top: vp.y + selBounds.y * vp.z - 12
                  }
                : { left: '50%', top: 16 }
            }
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="swatches">
              <button
                className="swatch none"
                title="No colour"
                onClick={() => setColor(undefined)}
              />
              {['1', '2', '3', '4', '5', '6'].map((c) => (
                <button
                  key={c}
                  className="swatch"
                  style={{ background: resolveColor(c) }}
                  title={`Colour ${c}`}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
            <span className="sep" />
            {selection.length === 1 && selection[0].type === 'text' && (
              <button className="icon-btn" title="Edit" onClick={() => setEditing(selection[0].id)}>
                <Pencil size={15} />
              </button>
            )}
            {selection.length === 1 &&
              (selection[0].type === 'file' || selection[0].type === 'link') && (
                <button
                  className="icon-btn"
                  title="Open"
                  onClick={() => openNode(selection[0], false)}
                >
                  <FileSymlink size={15} />
                </button>
              )}
            {edgeSel && (
              <>
                <button
                  className="icon-btn"
                  title="Label"
                  onClick={async () => {
                    const label = await ask({
                      title: 'Connection label',
                      value: edgeSel.label ?? '',
                      confirmLabel: 'Save'
                    })
                    if (label !== null)
                      update((d) => ({
                        ...d,
                        edges: d.edges.map((x) => (x.id === edgeSel.id ? { ...x, label } : x))
                      }))
                  }}
                >
                  <Pencil size={15} />
                </button>
                <button
                  className={`icon-btn${edgeSel.toEnd === 'none' ? '' : ' on'}`}
                  title="Arrow"
                  onClick={() =>
                    update((d) => ({
                      ...d,
                      edges: d.edges.map((x) =>
                        x.id === edgeSel.id
                          ? { ...x, toEnd: x.toEnd === 'none' ? 'arrow' : 'none' }
                          : x
                      )
                    }))
                  }
                >
                  <ArrowRight size={15} />
                </button>
              </>
            )}
            {selection.length > 0 && (
              <button className="icon-btn" title="Duplicate (Ctrl+D)" onClick={() => duplicate()}>
                <Copy size={15} />
              </button>
            )}
            <button className="icon-btn" title="Delete" onClick={removeSelection}>
              <Trash2 size={15} />
            </button>
          </div>
        )}
      </div>

      <div className="canvas-toolbar" role="toolbar" aria-label="Canvas tools">
        <button className="tool" onClick={() => addText()} title="Card (double-click the canvas)">
          <StickyNote size={16} /> <span>Card</span>
        </button>
        <button
          className="tool"
          onClick={() => addTaskNode()}
          title="Add a task to the board and place it here"
        >
          <CheckSquare size={16} /> <span>Task</span>
        </button>
        <button className="tool" onClick={() => addFileNode()} title="Place a note, board or image">
          <FileSymlink size={16} /> <span>File</span>
        </button>
        <button
          className="tool"
          onClick={() => addLinkNode()}
          title="GitHub, Google Docs or any web page"
        >
          <Link2 size={16} /> <span>Link</span>
        </button>
        <button className="tool" onClick={addGroup} title="Group (wraps the selection)">
          <BoxSelect size={16} /> <span>Group</span>
        </button>
        <span className="sep" />
        <button className="icon-btn" onClick={undo} title="Undo (Ctrl+Z)">
          <Undo2 size={15} />
        </button>
        <button className="icon-btn" onClick={redo} title="Redo (Ctrl+Shift+Z)">
          <Redo2 size={15} />
        </button>
        <span className="sep" />
        <button className="icon-btn" onClick={() => zoomAt(1 / 1.2)} title="Zoom out">
          <Minus size={15} />
        </button>
        <button
          className="zoom-level"
          onClick={() => setVp((v) => ({ ...v, z: 1 }))}
          title="Reset zoom"
        >
          {Math.round(vp.z * 100)}%
        </button>
        <button className="icon-btn" onClick={() => zoomAt(1.2)} title="Zoom in">
          <Plus size={15} />
        </button>
        <button className="icon-btn" onClick={fit} title="Fit to screen (Ctrl+0)">
          <Maximize size={15} />
        </button>
      </div>
    </div>
  )
}
