import { describe, expect, it } from 'vitest'
import { holderOn } from './holder'

const rentals = [
  { customerId: 1, startDate: '2026-01-01', returnedOn: '2026-02-01' },
  { customerId: 2, startDate: '2026-02-01', returnedOn: '2026-03-01' },
  { customerId: 3, startDate: '2026-04-01', returnedOn: null },
]

describe('holder on a date', () => {
  it('finds the renter whose rental spans the day, ends included', () => {
    expect(holderOn('2026-01-01', rentals, [])).toBe(1)
    expect(holderOn('2026-01-15', rentals, [])).toBe(1)
    expect(holderOn('2026-03-01', rentals, [])).toBe(2)
    expect(holderOn('2026-12-01', rentals, [])).toBe(3)
  })

  it('ignores rentals that never started (Pending or Cancelled)', () => {
    const unstarted = [
      { customerId: 7, startDate: '2026-04-10', returnedOn: null, status: 'pending' },
      { customerId: 8, startDate: '2026-04-12', returnedOn: null, status: 'cancelled' },
    ]
    expect(holderOn('2026-04-15', [...rentals, ...unstarted], [])).toBe(3)
  })

  it('gives the hand-over day to the newer rental', () => {
    expect(holderOn('2026-02-01', rentals, [])).toBe(2)
  })

  it('is nobody between rentals or before the first', () => {
    expect(holderOn('2026-03-15', rentals, [])).toBeNull()
    expect(holderOn('2025-12-31', rentals, [])).toBeNull()
  })

  it('falls back to the finance buyer, ending when a defaulted sale closed', () => {
    const sales = [{ customerId: 9, agreedOn: '2026-05-01', status: 'defaulted', closedOn: '2026-06-01' }]
    expect(holderOn('2026-05-15', [], sales)).toBe(9)
    expect(holderOn('2026-06-02', [], sales)).toBeNull()
    const sold = [{ customerId: 8, agreedOn: '2026-05-01', status: 'completed', closedOn: '2026-06-01' }]
    expect(holderOn('2026-09-01', [], sold)).toBe(8)
  })
})
