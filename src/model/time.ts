/** Obsidian ships moment; its typings export a namespace, so give it a callable type. */
import { moment as obsidianMoment } from 'obsidian'
import type { Moment, MomentInput } from 'moment'

type MomentFn = ((input?: MomentInput, format?: string) => Moment) & {
  localeData: () => { firstDayOfWeek(): number }
}

export const moment = obsidianMoment as unknown as MomentFn
export type { Moment }
