import { notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { overdueSince, viewRange } from '~/lib/calendar'
import { calendarSearchSchema, paymentAccountSchema, snoozePaymentSchema } from '~/lib/schemas'
import { garageToday } from '~/lib/period'
import * as calendar from './calendar.server'

/** The tasks (car work and payments) in the viewed day, week or month, plus every task overdue as of today (oldest first). */
export const getCalendar = createServerFn({ method: 'GET' })
  .validator(calendarSearchSchema)
  .handler(async ({ data }) => {
    const today = garageToday()
    const date = data.date ?? today
    const { from, to } = viewRange(data.view, date)
    const all = await calendar.allTasks(today, to)
    return {
      today,
      date,
      from,
      to,
      tasks: all.filter((t) => t.date >= from && t.date <= to),
      overdue: all.filter((t) => t.overdue).sort((a, b) => overdueSince(a).localeCompare(overdueSince(b))),
    }
  })

/** Snooze a payment follow-up until a later day. */
export const snoozePayment = createServerFn({ method: 'POST' })
  .validator(snoozePaymentSchema)
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (data.until <= garageToday()) return { ok: false, error: 'Pick a day after today' }
    if (!(await calendar.snoozePayment(data, data.until, data.note))) throw notFound()
    return { ok: true }
  })

export const clearSnooze = createServerFn({ method: 'POST' })
  .validator(paymentAccountSchema)
  .handler(async ({ data }) => {
    await calendar.clearSnooze(data)
    return { ok: true as const }
  })
