import React from 'react'
import { strokeKeys } from '../../lib/keyboardShortcuts'

/** A shortcut drawn as key caps: Ctrl K, or G then H for a sequence. */
export const Keys: React.FC<{ strokes: string[]; className?: string }> = ({
  strokes,
  className
}) => (
  <span className={`inline-flex items-center gap-1 ${className || ''}`}>
    {strokes.map((stroke, strokeIndex) => (
      <React.Fragment key={strokeIndex}>
        {strokeIndex > 0 && (
          <span className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
            then
          </span>
        )}
        {strokeKeys(stroke).map((key, keyIndex) => (
          <kbd key={keyIndex} className="kbd">
            {key}
          </kbd>
        ))}
      </React.Fragment>
    ))}
  </span>
)
