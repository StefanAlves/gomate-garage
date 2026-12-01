import { beforeEach, describe, expect, it } from 'vitest'
import { customerInputSchema, newCarInputSchema, startFinanceSaleInputSchema, startRentalInputSchema } from '~/lib/schemas'
import { allTasks, clearSnooze, snoozePayment } from './calendar.server'
import { insertCar } from './cars.server'
import { insertCustomer } from './customers.server'
import { db } from './db.server'
import { startFinanceSale } from './finance.server'
import { recordRentPayment, startRental } from './rentals.server'

const car = (purpose: 'rental' | 'sale', plate: string) =>
  insertCar(newCarInputSchema.parse({ purpose, status: 'ready', plate, make: 'Toyota', model: 'Corolla' }))
const customer = (firstName: string) => insertCustomer(customerInputSchema.parse({ firstName, phone: '0400 000 000' }))
const ok = <T extends { ok: true; id: number } | { ok: false }>(o: T) => {
  if (!o.ok) throw new Error('failed to start')
  return o.id
}

beforeEach(async () => {
  await db.exec(`DELETE FROM payment_snoozes; DELETE FROM rental_deductions; DELETE FROM rental_rent_rates; DELETE FROM transactions; DELETE FROM rentals;
           DELETE FROM finance_sales; DELETE FROM charges; DELETE FROM customer_documents; DELETE FROM cars; DELETE FROM customers`)
})

describe('payment tasks', () => {
  it('follows up Rent and Instalments in arrears today, and shows the next ones on their due dates', async () => {
    // Rent $200/week from 2 Nov; paid 2 weeks, so 16, 23 and 30 Nov are unpaid on 1 Dec.
    const rentalId = ok(await startRental(startRentalInputSchema.parse({
      carId: await car('rental', 'R1'), customerId: await customer('Ana'), startDate: '2026-11-02', weeklyRent: '200', bond: '0',
    })))
    await recordRentPayment(rentalId, { paidOn: '2026-11-02', amount: 400, method: 'cash', notes: null })
    // $1,000 Deposit on 1 Dec, paid; $500 Instalments from 8 Dec.
    const saleId = ok(await startFinanceSale(startFinanceSaleInputSchema.parse({
      carId: await car('sale', 'S1'), customerId: await customer('Bo'), agreedOn: '2026-12-01',
      price: '3000', deposit: '1000', depositMethod: 'cash', instalmentCount: '4',
    })))

    const tasks = (await allTasks('2026-12-01', '2026-12-08')).filter((t) => (t.type === 'rent' || t.type === 'instalment') && t.date <= '2026-12-08')
    expect(tasks.map((t) => [t.type, t.date, t.overdue, 'amountCents' in t && t.amountCents, 'accountId' in t && t.accountId])).toEqual([
      ['rent', '2026-12-01', true, 60_000, rentalId],
      ['rent', '2026-12-07', false, 20_000, rentalId],
      ['instalment', '2026-12-08', false, 50_000, saleId],
    ])
    expect(tasks[0]).toMatchObject({ since: '2026-11-16', customer: { name: 'Ana' }, car: { plate: 'R1' } })
  })

  it('snoozes a follow-up until a later day, replacing an earlier snooze, and clears it', async () => {
    const id = ok(await startRental(startRentalInputSchema.parse({
      carId: await car('rental', 'R1'), customerId: await customer('Ana'), startDate: '2026-11-23', weeklyRent: '200', bond: '0',
    })))
    const followUp = async () => (await allTasks('2026-12-01', '2026-12-01')).find((t) => t.type === 'rent' && 'since' in t && t.since)
    expect(await followUp()).toMatchObject({ date: '2026-12-01', overdue: true })

    expect(await snoozePayment({ type: 'rent', id }, '2026-12-03', null)).toBe(true)
    expect(await snoozePayment({ type: 'rent', id }, '2026-12-05', 'Paying Friday')).toBe(true)
    expect(await followUp()).toMatchObject({ date: '2026-12-05', overdue: false, snoozeNote: 'Paying Friday' })

    await clearSnooze({ type: 'rent', id })
    expect(await followUp()).toMatchObject({ date: '2026-12-01', overdue: true, snoozedUntil: null })
    expect(await snoozePayment({ type: 'instalment', id: 999 }, '2026-12-05', null)).toBe(false)
  })
})
