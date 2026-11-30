import { createServerFn } from '@tanstack/react-start'
import { viewRange } from '~/lib/calendar'
import { calendarSearchSchema } from '~/lib/schemas'
import { garageToday } from '~/lib/period'
import * as calendar from './calendar.server'

/** The tasks in the viewed day, week or month, plus every task overdue as of today (oldest first). */
export const getCalendar = createServerFn({ method: 'GET' })
  .validator(calendarSearchSchema)
  .handler(async ({ data }) => {
    const today = garageToday()
    const date = data.date ?? today
    const { from, to } = viewRange(data.view, date)
    const all = await calendar.allTasks(today)
    return {
      today,
      date,
      from,
      to,
      tasks: all.filter((t) => t.date >= from && t.date <= to),
      overdue: all.filter((t) => t.overdue),
    }
  })
