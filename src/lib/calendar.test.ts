import { describe, expect, it } from 'vitest'
import { addMonths, calendarTasks, carTasks, filterSuggestions, isUpcomingPayment, matchesQuery, paymentTasks, projectKmDate, stepDate, viewRange, type CalendarCar, type PaymentAccount } from './calendar'
import { maintenanceDue } from './maintenance'

const today = '2026-11-30'

const car = (over: Partial<CalendarCar> = {}): CalendarCar => ({
  id: 1, plate: 'ABC123', name: '2020 Toyota Corolla', purpose: 'sale', status: 'ready',
  regoExpiry: null, nextServiceDate: null, nextTransmissionDate: null, nextTransmissionKm: null,
  serviceDue: null, readings: [], rentalId: null, renterName: null, renterPhone: null, pendingRental: null,
  ...over,
})

// 100 km/day: 1 Oct at 100,000 km, 31 Oct at 103,000 km.
const readings = [{ readOn: '2026-10-01', km: 100_000 }, { readOn: '2026-10-31', km: 103_000 }]

const rental = (interval: { km: number | null; months: number | null }, lastService: { servicedOn: string; km: number }) =>
  car({
    purpose: 'rental', status: 'rented', readings,
    serviceDue: maintenanceDue({ interval, lastService, readings, createdOn: '2026-01-01', today }),
  })

describe('carTasks', () => {
  it('places a rental service on its date when the date comes first', () => {
    const [t] = carTasks(rental({ km: 50_000, months: 6 }, { servicedOn: '2026-07-01', km: 100_000 }), today)
    expect(t).toMatchObject({ type: 'service', date: '2027-01-01', estimated: false, overdue: false })
  })

  it('places a rental service on its projected km date, marked est., when km comes first', () => {
    // Due at 110,000 km: 7,000 km after 31 Oct at 100 km/day = 70 days.
    const [t] = carTasks(rental({ km: 10_000, months: 12 }, { servicedOn: '2026-07-01', km: 100_000 }), today)
    expect(t).toMatchObject({ type: 'service', date: '2027-01-09', estimated: true, overdue: false })
  })

  it('flags a service already past its km as overdue', () => {
    const [t] = carTasks(rental({ km: 2_000, months: 12 }, { servicedOn: '2026-07-01', km: 100_000 }), today)
    expect(t).toMatchObject({ estimated: true, overdue: true })
    expect(t!.date < today).toBe(true)
  })

  it('uses the hand-typed service date for a Sale Car', () => {
    expect(carTasks(car({ nextServiceDate: '2026-12-05' }), today)).toMatchObject([{ type: 'service', date: '2026-12-05', estimated: false }])
  })

  it('leaves Sold Cars and missing dates off', () => {
    expect(carTasks(car({ status: 'sold', regoExpiry: '2026-12-01' }), today)).toEqual([])
    expect(carTasks(car(), today)).toEqual([])
  })

  it('flags an expired rego as overdue', () => {
    expect(carTasks(car({ regoExpiry: '2026-11-01' }), today)).toMatchObject([{ type: 'rego', overdue: true }])
  })

  it('projects a transmission service by km, or uses the date alone without readings', () => {
    expect(carTasks(car({ nextTransmissionKm: 104_000, nextTransmissionDate: '2027-06-01', readings }), today))
      .toMatchObject([{ type: 'transmission', date: '2026-11-10', estimated: true, overdue: true }])
    expect(carTasks(car({ nextTransmissionKm: 104_000, nextTransmissionDate: '2027-06-01' }), today))
      .toMatchObject([{ type: 'transmission', date: '2027-06-01', estimated: false }])
  })
})

describe('projectKmDate', () => {
  it("can't tell without a pace unless the km is already passed", () => {
    const one = [{ readOn: '2026-11-01', km: 50_000 }]
    expect(projectKmDate(60_000, one, today)).toBeNull()
    expect(projectKmDate(40_000, one, today)).toEqual({ date: today, pastKm: true })
  })
})

describe('calendarTasks', () => {
  it('sorts by date, then type, then plate', () => {
    const tasks = calendarTasks([
      car({ id: 2, plate: 'ZZZ999', regoExpiry: '2026-12-02', nextServiceDate: '2026-12-02' }),
      car({ id: 1, plate: 'AAA111', regoExpiry: '2026-12-01' }),
    ], today)
    expect(tasks.map((t) => [t.date, t.type, t.car.plate])).toEqual([
      ['2026-12-01', 'rego', 'AAA111'],
      ['2026-12-02', 'service', 'ZZZ999'],
      ['2026-12-02', 'rego', 'ZZZ999'],
    ])
  })
})

describe('viewRange / stepDate', () => {
  it('runs weeks Monday to Sunday across month and year ends', () => {
    expect(viewRange('week', '2026-11-30')).toEqual({ from: '2026-11-30', to: '2026-12-06' })
    expect(viewRange('week', '2027-01-03')).toEqual({ from: '2026-12-28', to: '2027-01-03' })
    expect(viewRange('day', today)).toEqual({ from: today, to: today })
  })

  it('steps a day or a week', () => {
    expect(stepDate('day', '2026-12-31', 1)).toBe('2027-01-01')
    expect(stepDate('week', '2026-11-30', -1)).toBe('2026-11-23')
  })

  it('shows a month as whole Monday-start weeks', () => {
    // Nov 2026: 1st is a Sunday, 30th a Monday -> 6 weeks.
    expect(viewRange('month', '2026-11-15')).toEqual({ from: '2026-10-26', to: '2026-12-06' })
    // Feb 2027: 1st is a Monday, 28th a Sunday -> exactly 4 weeks.
    expect(viewRange('month', '2027-02-10')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
    // Dec 2026 runs into January.
    expect(viewRange('month', '2026-12-31')).toEqual({ from: '2026-11-30', to: '2027-01-03' })
  })

  it('steps a month, clamping to shorter months and crossing years', () => {
    expect(stepDate('month', '2026-11-30', 1)).toBe('2026-12-30')
    expect(stepDate('month', '2027-01-31', 1)).toBe('2027-02-28')
    expect(stepDate('month', '2028-03-31', -1)).toBe('2028-02-29')
    expect(stepDate('month', '2027-01-15', -1)).toBe('2026-12-15')
    expect(addMonths('2026-12-01', 13)).toBe('2028-01-01')
  })
})

// Weekly $300 Rent from Mon 9 Nov: due 9, 16, 23, 30 Nov, then 7, 14 Dec.
const account = (over: Partial<PaymentAccount> = {}): PaymentAccount => ({
  type: 'rent', id: 7, open: true,
  car: { id: 1, plate: 'ABC123', name: '2020 Toyota Corolla' },
  customer: { id: 3, name: 'Sam Lee', phone: '0400 000 000' },
  dues: ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'].map((dueOn) => ({ dueOn, amountCents: 30_000 })),
  paidCents: 0,
  paymentCents: 30_000,
  ...over,
})

describe('paymentTasks', () => {
  it('puts everything unpaid up to today in one overdue follow-up on today, dated from the oldest unpaid week', () => {
    // Paid 1.5 weeks: half of 16 Nov, all of 23 and 30 Nov unpaid.
    const [first, ...rest] = paymentTasks(account({ paidCents: 45_000 }), today)
    expect(first).toMatchObject({ date: today, overdue: true, since: '2026-11-16', amountCents: 75_000 })
    expect(rest.map((t) => [t.date, t.amountCents, t.overdue])).toEqual([['2026-12-07', 30_000, false], ['2026-12-14', 30_000, false]])
  })

  it('shows a payment due today as due, not overdue', () => {
    expect(paymentTasks(account({ paidCents: 90_000 }), today)[0]).toMatchObject({ date: today, overdue: false, since: null, amountCents: 30_000 })
  })

  it('leaves out weeks already paid, including ahead', () => {
    expect(paymentTasks(account({ paidCents: 150_000 }), today)).toMatchObject([{ date: '2026-12-14', amountCents: 30_000, overdue: false }])
  })

  it('has no upcoming dues once closed, only what is still owed', () => {
    expect(paymentTasks(account({ open: false, paidCents: 150_000 }), today)).toEqual([])
    expect(paymentTasks(account({ open: false, dues: [{ dueOn: '2026-11-20', amountCents: 10_000 }] }), today))
      .toMatchObject([{ date: today, overdue: true, since: '2026-11-20', amountCents: 10_000 }])
  })

  it('moves a snoozed follow-up to its snooze day, not overdue, until that day comes', () => {
    const snooze = { until: '2026-12-04', note: 'Paying Friday' }
    const [t] = paymentTasks(account({ paidCents: 45_000, snooze }), today)
    expect(t).toMatchObject({ date: '2026-12-04', overdue: false, since: '2026-11-16', snoozedUntil: '2026-12-04', snoozeNote: 'Paying Friday' })
    expect(isUpcomingPayment(t!, today)).toBe(false)
    expect(paymentTasks(account({ paidCents: 45_000, snooze }), '2026-12-04')[0]).toMatchObject({ date: '2026-12-04', overdue: true, snoozedUntil: null })
  })

  it('quick-pays the weekly Rent, or what is left owing when there is no Rent', () => {
    expect(paymentTasks(account({ paidCents: 45_000 }), today)[0]).toMatchObject({ amountCents: 75_000, paymentCents: 30_000 })
    expect(paymentTasks(account({ open: false, paymentCents: 0, dues: [{ dueOn: '2026-11-20', amountCents: 10_000 }] }), today)[0])
      .toMatchObject({ paymentCents: 10_000 })
  })

  it('counts only plain future dues as upcoming', () => {
    const tasks = paymentTasks(account({ paidCents: 90_000 }), today)
    expect(tasks.map((t) => isUpcomingPayment(t, today))).toEqual([false, true, true])
  })

  it('sorts payments ahead of car work on the same day', () => {
    const tasks = calendarTasks([car({ regoExpiry: today })], today, [account({ paidCents: 90_000 })])
    expect(tasks.filter((t) => t.date === today).map((t) => t.type)).toEqual(['rent', 'rego'])
  })
})

describe('matchesQuery', () => {
  const pay = paymentTasks(account({ paidCents: 45_000 }), today)[0]!
  it('matches plate, car, customer, phone and type, ignoring case and spaces', () => {
    for (const q of ['', 'abc1', 'AB C1', '0400000', 'rent', 'Corolla', pay.customer.name.split(' ')[0]!, `rent ${pay.car.plate.slice(0, 3)}`]) {
      expect(matchesQuery(pay, q), q).toBe(true)
    }
    expect(matchesQuery(pay, 'rego')).toBe(false)
    expect(matchesQuery(pay, 'zzz')).toBe(false)
  })
})

describe('filterSuggestions', () => {
  const tasks = [
    ...paymentTasks(account({ paidCents: 45_000 }), today),
    ...paymentTasks(account({ id: 8, car: { id: 2, plate: 'XYZ789', name: '2019 Mazda 3' }, customer: { id: 4, name: 'Alex Sambo', phone: null } }), today),
  ]
  it('lists each plate and customer once, prefix matches first', () => {
    expect(filterSuggestions(tasks, 'sam').map((s) => `${s.kind} ${s.value}`)).toEqual(['Customer Alex Sambo', 'Customer Sam Lee'])
    expect(filterSuggestions(tasks, 'abc 1')).toEqual([{ value: 'ABC123', kind: 'Plate', detail: '2020 Toyota Corolla' }])
    expect(filterSuggestions(tasks, 'Sam Lee')).toEqual([]) // already exactly what's typed
    expect(filterSuggestions(tasks, '')).toHaveLength(4)
  })
})
