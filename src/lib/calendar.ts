// The car work calendar (SPECs/calendar.md). Pure: dates are YYYY-MM-DD
// strings in the garage's day. Every task comes from data the app already
// keeps; nothing here is stored.

import type { MaintenanceDue, Reading } from './maintenance'
import { recentKmPerDay } from './maintenance'
import { addDays } from './period'
import type { CarPurpose, CarStatus } from './schemas'

export const CALENDAR_VIEWS = ['day', 'week', 'month'] as const
export type CalendarView = (typeof CALENDAR_VIEWS)[number]

export const TASK_TYPES = ['rego', 'service', 'transmission'] as const
export type TaskType = (typeof TASK_TYPES)[number]

export interface CalendarCar {
  id: number
  plate: string
  name: string
  purpose: CarPurpose
  status: CarStatus
  regoExpiry: string | null
  /** Hand-typed; used for Sale Cars. Rental Cars use `serviceDue`. */
  nextServiceDate: string | null
  nextTransmissionDate: string | null
  nextTransmissionKm: number | null
  /** Rental Cars only: the worked-out service status. */
  serviceDue: MaintenanceDue | null
  readings: readonly Reading[]
  rentalId: number | null
  renterName: string | null
  renterPhone: string | null
}

export type TaskCar = Pick<CalendarCar, 'id' | 'plate' | 'name' | 'rentalId' | 'renterName' | 'renterPhone'>

export interface CalendarTask {
  type: TaskType
  date: string
  /** The date comes from projecting the Car's km/day to a km target. */
  estimated: boolean
  overdue: boolean
  car: TaskCar
}

/**
 * The day a Car is expected to reach `targetKm`, from its latest reading and
 * recent km/day. A Car already past it with no pace to tell when is placed on
 * today and flagged overdue. Null when it can't tell.
 */
export function projectKmDate(targetKm: number, readings: readonly Reading[], today: string) {
  const latest = readings.reduce<Reading | null>((a, r) => (!a || r.readOn > a.readOn || (r.readOn === a.readOn && r.km > a.km) ? r : a), null)
  if (!latest) return null
  const left = targetKm - latest.km
  const rate = recentKmPerDay(readings)
  if (rate) return { date: addDays(latest.readOn, Math.ceil(left / rate)), pastKm: left <= 0 }
  return left <= 0 ? { date: today, pastKm: true } : null
}

/** The earlier of a date-based and a km-based due, preferring the date on a tie. */
function earliest(type: TaskType, car: TaskCar, today: string, byDate: string | null, byKm: { date: string; pastKm: boolean } | null): CalendarTask | null {
  const useKm = byKm != null && (byDate == null || byKm.date < byDate)
  const date = useKm ? byKm.date : byDate
  if (!date) return null
  return { type, date, estimated: useKm, overdue: date < today || (useKm && byKm.pastKm), car }
}

/** Every dated task for one Car. Sold Cars have none. */
export function carTasks(c: CalendarCar, today: string): CalendarTask[] {
  if (c.status === 'sold') return []
  const car: TaskCar = { id: c.id, plate: c.plate, name: c.name, rentalId: c.rentalId, renterName: c.renterName, renterPhone: c.renterPhone }
  const project = (km: number | null) => (km == null ? null : projectKmDate(km, c.readings, today))
  const tasks = [
    c.regoExpiry ? { type: 'rego' as const, date: c.regoExpiry, estimated: false, overdue: c.regoExpiry < today, car } : null,
    c.purpose === 'rental'
      ? earliest('service', car, today, c.serviceDue?.nextDueOn ?? null, project(c.serviceDue?.nextDueKm ?? null))
      : earliest('service', car, today, c.nextServiceDate, null),
    earliest('transmission', car, today, c.nextTransmissionDate, project(c.nextTransmissionKm)),
  ]
  return tasks.filter((t) => t != null)
}

const typeOrder: Record<TaskType, number> = { service: 0, transmission: 1, rego: 2 }

/** All tasks, by date, then type, then plate. */
export function calendarTasks(cars: readonly CalendarCar[], today: string) {
  return cars
    .flatMap((c) => carTasks(c, today))
    .sort((a, b) => a.date.localeCompare(b.date) || typeOrder[a.type] - typeOrder[b.type] || a.car.plate.localeCompare(b.car.plate))
}

/** Monday of the week holding `iso`. */
export function weekStart(iso: string) {
  const weekday = (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7 // Mon = 0
  return addDays(iso, -weekday)
}

/** The first of the month holding `iso`. */
export const monthStart = (iso: string) => `${iso.slice(0, 8)}01`

/** `iso` moved by `n` months, clamped to the last day of a shorter month (31 Jan + 1 = 28 Feb). */
export function addMonths(iso: string, n: number) {
  const [y, m, day] = iso.split('-').map(Number) as [number, number, number]
  const target = new Date(Date.UTC(y, m - 1 + n, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(day, lastDay))
  return target.toISOString().slice(0, 10)
}

/**
 * The inclusive range a view shows around `date`. A month shows whole
 * Monday-start weeks, so it runs from the Monday on or before the 1st to the
 * Sunday on or after the last day: 4 to 6 weeks.
 */
export function viewRange(view: CalendarView, date: string) {
  if (view === 'day') return { from: date, to: date }
  if (view === 'week') {
    const from = weekStart(date)
    return { from, to: addDays(from, 6) }
  }
  const first = monthStart(date)
  return { from: weekStart(first), to: addDays(weekStart(addDays(addMonths(first, 1), -1)), 6) }
}

/** The date one day, week or month away, for prev / next. */
export function stepDate(view: CalendarView, date: string, step: 1 | -1) {
  if (view === 'month') return addMonths(date, step)
  return addDays(date, step * (view === 'day' ? 1 : 7))
}

/** Every date from `from` to `to`, inclusive. */
export function datesBetween(from: string, to: string) {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

/** The 7 dates of the week starting `from`. */
export const weekDates = (from: string) => datesBetween(from, addDays(from, 6))
