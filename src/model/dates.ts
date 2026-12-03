import { differenceInCalendarDays, format, parseISO } from 'date-fns'

export const todayIso = () => format(new Date(), 'yyyy-MM-dd')
export const iso = (d: Date) => format(d, 'yyyy-MM-dd')

export function dueState(due: string, now = new Date()): 'overdue' | 'soon' | 'later' {
  const diff = differenceInCalendarDays(parseISO(due), now)
  if (diff < 0) return 'overdue'
  if (diff <= 2) return 'soon'
  return 'later'
}

export function dueLabel(due: string, now = new Date()): string {
  const d = parseISO(due)
  const diff = differenceInCalendarDays(d, now)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  if (diff > 1 && diff < 7) return format(d, 'EEEE')
  return format(d, d.getFullYear() === now.getFullYear() ? 'd MMM' : 'd MMM yyyy')
}
