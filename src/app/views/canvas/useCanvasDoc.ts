import { useCallback, useEffect, useRef, useState } from 'react'
import { parseCanvas, serializeCanvas, type CanvasData } from '@/lib/canvas'
import { reportError } from '@/store/ui'
import { useVault } from '@/store/vault'

const SAVE_DELAY = 350
const MAX_HISTORY = 100

/**
 * The canvas file as editable state: changes save shortly after they are
 * made, edits from elsewhere (Obsidian, sync) are picked up, and there is
 * undo and redo.
 */
export function useCanvasDoc(path: string) {
  const text = useVault((s) => s.contents.get(path))
  const [data, setData] = useState<CanvasData>(() => parseCanvas(text ?? ''))
  const dataRef = useRef(data)
  const lastText = useRef(text)
  const undo = useRef<CanvasData[]>([])
  const redo = useRef<CanvasData[]>([])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef(false)

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (!pending.current) return
    pending.current = false
    const out = serializeCanvas(dataRef.current)
    lastText.current = out
    try {
      await useVault.getState().write(path, out)
    } catch (e) {
      reportError(e, 'Could not save the canvas')
    }
  }, [path])

  // Someone else changed the file: take their version.
  useEffect(() => {
    if (text === undefined || text === lastText.current || pending.current) return
    lastText.current = text
    const next = parseCanvas(text)
    dataRef.current = next
    setData(next)
  }, [text])

  useEffect(() => () => void flush(), [flush])

  const apply = useCallback(
    (next: CanvasData, record: boolean) => {
      if (record) {
        undo.current = [...undo.current.slice(-MAX_HISTORY + 1), dataRef.current]
        redo.current = []
      }
      dataRef.current = next
      setData(next)
      pending.current = true
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(flush, SAVE_DELAY)
    },
    [flush]
  )

  /** Changes the canvas. `record: false` for steps of a drag in progress. */
  const update = useCallback(
    (change: (d: CanvasData) => CanvasData, record = true) =>
      apply(change(dataRef.current), record),
    [apply]
  )

  /** Saves a point to return to before a drag starts. */
  const checkpoint = useCallback(() => {
    undo.current = [...undo.current.slice(-MAX_HISTORY + 1), dataRef.current]
    redo.current = []
  }, [])

  const doUndo = useCallback(() => {
    const prev = undo.current.pop()
    if (!prev) return
    redo.current.push(dataRef.current)
    apply(prev, false)
  }, [apply])

  const doRedo = useCallback(() => {
    const next = redo.current.pop()
    if (!next) return
    undo.current.push(dataRef.current)
    apply(next, false)
  }, [apply])

  return {
    data,
    dataRef,
    update,
    checkpoint,
    undo: doUndo,
    redo: doRedo,
    missing: text === undefined
  }
}
