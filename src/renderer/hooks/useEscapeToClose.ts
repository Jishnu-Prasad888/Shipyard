import { useEffect, useRef } from 'react'

/** Open dialogs, newest last; Escape only closes the newest one. */
const stack: number[] = []
let nextId = 1

/**
 * Closes a dialog when Escape is pressed, unless something inside it (an
 * open menu, the notes editor) already handled the key.
 */
export const useEscapeToClose = (onClose: () => void, enabled = true): void => {
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!enabled) return
    const id = nextId++
    stack.push(id)
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (stack[stack.length - 1] !== id) return
      // Let overlays opened on top (command palette, shortcuts) close first.
      if (document.querySelector('[data-overlay-top="true"]')) return
      event.preventDefault()
      onCloseRef.current()
    }
    window.addEventListener('keydown', handleKey)
    return () => {
      window.removeEventListener('keydown', handleKey)
      const index = stack.indexOf(id)
      if (index >= 0) stack.splice(index, 1)
    }
  }, [enabled])
}
