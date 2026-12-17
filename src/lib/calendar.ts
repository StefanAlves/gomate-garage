// The car work and payments calendar (SPECs/calendar.md). Pure: dates are
// YYYY-MM-DD strings in the garage's day, money is integer cents. Every task
// comes from data the app already keeps; nothing here is stored.

import type { MaintenanceDue, Reading } from './maintenance'
import { recentKmPerDay } from './maintenance'
import { addDays } from './period'
import type { CarPurpose, CarStatus } from './schemas'

export const CALENDAR_VIEWS = ['day', 'week', 'month'] as const
export type CalendarView = (typeof CALENDAR_VIEWS)[number]

export const CAR_TASK_TYPES = ['rego', 'service', 'transmission', 'contract'] as const
export type CarTaskType = (typeof CAR_TASK_TYPES)[number]
export const PAYMENT_TASK_TYPES = ['rent', 'instalment'] as const
export type PaymentTaskType = (typeof PAYMENT_TASK_TYPES)[number]
export type TaskType = CarTaskType | PaymentTaskType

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
  /** A Rental holding the Car until its Contract is signed (SPECs/rental-contracts.md). */
  pendingRental: { id: number; startDate: string; customerName: string; customerPhone: string | null } | null
}

export type TaskCar = Pick<CalendarCar, 'id' | 'plate' | 'name' | 'rentalId' | 'renterName' | 'renterPhone'>

export interface CarTask {
  type: CarTaskType
  date: string
  /** The date comes from projecting the Car's km/day to a km target. */
  estimated: boolean
  overdue: boolean
  car: TaskCar
}

/**
 * A payment to collect: Rent on a Rental or an Instalment (or Deposit) on a
 * Finance Sale. Upcoming ones sit on their due date. Anything unpaid from an
 * earlier date becomes one follow-up on today, flagged overdue, until paid.
 */
export interface PaymentTask {
  type: PaymentTaskType
  date: string
  estimated: false
  overdue: boolean
  /** The oldest unpaid due date, for a follow-up; null for one simply due on `date`. */
  since: string | null
  /** A snoozed follow-up sits on this day instead of today, and isn't overdue until then. */
  snoozedUntil: string | null
  snoozeNote: string | null
  /** Still unpaid: for a follow-up, everything owed as of today. */
  amountCents: number
  /** What one quick payment records: the weekly Rent or the Instalment, or for a returned Rental what's left owing. */
  paymentCents: number
  /** The Rental or Finance Sale. */
  accountId: number
  car: { id: number; plate: string; name: string }
  customer: { id: number; name: string; phone: string | null }
}

export type CalendarTask = CarTask | PaymentTask

export const isPaymentTask = (t: CalendarTask): t is PaymentTask => t.type === 'rent' || t.type === 'instalment'

/** A Rent or Instalment simply due on a later day: hidden unless the calendar asks for upcoming payments. */
export const isUpcomingPayment = (t: CalendarTask, today: string) =>
  isPaymentTask(t) && t.since == null && t.snoozedUntil == null && t.date > today

/** When an overdue task first fell due: a payment follow-up sits on today but dates from its oldest unpaid due. */
export const overdueSince = (t: CalendarTask) => (isPaymentTask(t) ? t.since ?? t.date : t.date)

const squash = (v: string) => v.toLowerCase().replace(/\s+/g, '')

/**
 * The calendar's text filter: every word must match the task's plate, car,
 * customer or renter name, phone, or type ("rent", "rego"…). Case and spaces
 * don't matter, so "dn 76" finds DN76DQ. An empty query matches everything.
 */
export function matchesQuery(t: CalendarTask, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const fields = [t.type, t.car.plate, t.car.name, ...(isPaymentTask(t) ? [t.customer.name, t.customer.phone] : [t.car.renterName, t.car.renterPhone])]
    .filter((f): f is string => !!f)
  const text = fields.join(' ').toLowerCase()
  const packed = fields.map(squash).join('|')
  return words.every((w) => text.includes(w)) || packed.includes(squash(query))
}

export interface FilterSuggestion {
  /** What goes in the filter box when picked. */
  value: string
  kind: 'Plate' | 'Customer' | 'Renter'
  /** The car for a plate; the plate(s) for a person. */
  detail: string
}

/**
 * Autocomplete for the calendar's filter: every plate, customer and renter in
 * the loaded tasks, once each. Those starting with the typed text come first,
 * then those containing it; case and spaces don't matter.
 */
export function filterSuggestions(tasks: readonly CalendarTask[], typed: string, limit = 8): FilterSuggestion[] {
  const byKey = new Map<string, FilterSuggestion & { plates: Set<string> }>()
  const add = (kind: FilterSuggestion['kind'], value: string, plate: string, car: string) => {
    const key = `${kind}:${value.toLowerCase()}`
    const hit = byKey.get(key) ?? { value, kind, detail: '', plates: new Set<string>() }
    if (kind === 'Plate') hit.detail = car
    else hit.plates.add(plate)
    byKey.set(key, hit)
  }
  for (const t of tasks) {
    add('Plate', t.car.plate, t.car.plate, t.car.name)
    if (isPaymentTask(t)) add('Customer', t.customer.name, t.car.plate, t.car.name)
    else if (t.car.renterName) add('Renter', t.car.renterName, t.car.plate, t.car.name)
  }
  const q = squash(typed)
  const rank = (v: string) => {
    const s = squash(v)
    if (!q) return 1
    if (s.startsWith(q) || v.toLowerCase().split(/\s+/).some((w) => w.startsWith(typed.trim().toLowerCase()))) return 0
    return s.includes(q) ? 1 : -1
  }
  return [...byKey.values()]
    .map((h) => ({ value: h.value, kind: h.kind, detail: h.kind === 'Plate' ? h.detail : [...h.plates].join(', '), r: rank(h.value) }))
    .filter((h) => h.r >= 0 && squash(h.value) !== q)
    .sort((a, b) => a.r - b.r || a.value.localeCompare(b.value))
    .slice(0, limit)
    .map(({ r: _r, ...h }) => h)
}

/** Unique within a day's tasks. */
export const taskKey = (t: CalendarTask) => `${t.type}-${isPaymentTask(t) ? t.accountId : t.car.id}`

export interface PaymentAccount {
  type: PaymentTaskType
  id: number
  /** More payments fall due: an active Rental or Finance Sale. */
  open: boolean
  car: PaymentTask['car']
  customer: PaymentTask['customer']
  /** Every amount due, up to at least the end of the viewed range. */
  dues: readonly { dueOn: string; amountCents: number }[]
  paidCents: number
  /** The usual payment: the weekly Rent or the Instalment (capped at the balance). 0 when none, e.g. a returned Rental. */
  paymentCents: number
  snooze?: { until: string; note: string | null } | null
}

/**
 * Payments cover the oldest dues first. Whatever is left unpaid from before
 * today, plus anything due today, is one follow-up on today (or, while
 * snoozed, on the snooze day); later dues (open accounts only) each sit on
 * their own date.
 */
export function paymentTasks(a: PaymentAccount, today: string): PaymentTask[] {
  let left = a.paidCents
  const unpaid = [...a.dues]
    .sort((x, y) => x.dueOn.localeCompare(y.dueOn))
    .map((d) => {
      const covered = Math.max(0, Math.min(left, d.amountCents))
      left -= covered
      return { dueOn: d.dueOn, amountCents: d.amountCents - covered }
    })
    .filter((d) => d.amountCents > 0)
  const task = (date: string, amountCents: number, since: string | null): PaymentTask => ({
    type: a.type, date, estimated: false, overdue: since != null, since, snoozedUntil: null, snoozeNote: null,
    amountCents, paymentCents: a.paymentCents > 0 ? a.paymentCents : amountCents, accountId: a.id, car: a.car, customer: a.customer,
  })
  const tasks: PaymentTask[] = []
  const now = unpaid.filter((d) => d.dueOn <= today)
  if (now.length) {
    const since = now[0]!.dueOn < today ? now[0]!.dueOn : null
    const followUp = task(today, now.reduce((sum, d) => sum + d.amountCents, 0), since)
    const snooze = a.snooze && a.snooze.until > today ? a.snooze : null
    tasks.push(snooze ? { ...followUp, date: snooze.until, overdue: false, snoozedUntil: snooze.until, snoozeNote: snooze.note } : followUp)
  }
  if (a.open) for (const d of unpaid) if (d.dueOn > today) tasks.push(task(d.dueOn, d.amountCents, null))
  return tasks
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
function earliest(type: CarTaskType, car: TaskCar, today: string, byDate: string | null, byKm: { date: string; pastKm: boolean } | null): CarTask | null {
  const useKm = byKm != null && (byDate == null || byKm.date < byDate)
  const date = useKm ? byKm.date : byDate
  if (!date) return null
  return { type, date, estimated: useKm, overdue: date < today || (useKm && byKm.pastKm), car }
}

/** Every dated task for one Car. Sold Cars have none. */
export function carTasks(c: CalendarCar, today: string): CarTask[] {
  if (c.status === 'sold') return []
  const car: TaskCar = { id: c.id, plate: c.plate, name: c.name, rentalId: c.rentalId, renterName: c.renterName, renterPhone: c.renterPhone }
  const project = (km: number | null) => (km == null ? null : projectKmDate(km, c.readings, today))
  const tasks = [
    c.regoExpiry ? { type: 'rego' as const, date: c.regoExpiry, estimated: false, overdue: c.regoExpiry < today, car } : null,
    c.purpose === 'rental'
      ? earliest('service', car, today, c.serviceDue?.nextDueOn ?? null, project(c.serviceDue?.nextDueKm ?? null))
      : earliest('service', car, today, c.nextServiceDate, null),
    earliest('transmission', car, today, c.nextTransmissionDate, project(c.nextTransmissionKm)),
    // A Contract to sign, on the planned start date; overdue once that has passed.
    c.pendingRental ? {
      type: 'contract' as const, date: c.pendingRental.startDate, estimated: false, overdue: c.pendingRental.startDate < today,
      car: { ...car, rentalId: c.pendingRental.id, renterName: c.pendingRental.customerName, renterPhone: c.pendingRental.customerPhone },
    } : null,
  ]
  return tasks.filter((t) => t != null)
}

const typeOrder: Record<TaskType, number> = { rent: 0, instalment: 1, contract: 2, service: 3, transmission: 4, rego: 5 }

/** All tasks, by date, then type, then plate. Payments come first: they're the calls to make. */
export function calendarTasks(cars: readonly CalendarCar[], today: string, accounts: readonly PaymentAccount[] = []): CalendarTask[] {
  return [...cars.flatMap((c) => carTasks(c, today)), ...accounts.flatMap((a) => paymentTasks(a, today))]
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
