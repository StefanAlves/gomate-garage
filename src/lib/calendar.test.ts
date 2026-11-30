import { describe, expect, it } from 'vitest'
import { addMonths, calendarTasks, carTasks, projectKmDate, stepDate, viewRange, type CalendarCar } from './calendar'
import { maintenanceDue } from './maintenance'

const today = '2026-11-30'

const car = (over: Partial<CalendarCar> = {}): CalendarCar => ({
  id: 1, plate: 'ABC123', name: '2020 Toyota Corolla', purpose: 'sale', status: 'ready',
  regoExpiry: null, nextServiceDate: null, nextTransmissionDate: null, nextTransmissionKm: null,
  serviceDue: null, readings: [], rentalId: null, renterName: null, renterPhone: null,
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
