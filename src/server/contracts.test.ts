import { beforeEach, describe, expect, it } from 'vitest'
import { carStockInputSchema, customerInputSchema, newCarInputSchema, startRentalInputSchema } from '~/lib/schemas'
import { db } from './db.server'
import { allTasks } from './calendar.server'
import { getCar, insertCar, updateCarStock } from './cars.server'
import { getCustomer, insertCustomer, updateCustomer } from './customers.server'
import {
  cancelPendingRental, contractView, contractsFor, missingContractFields, readRentalDocument, uploadPaperContract,
} from './contracts.server'
import { adjustRent, getRental, recordRentPayment, startRental } from './rentals.server'
import { activeRental, clearRentals, contractReady, draftOf, handover, onDay, png, signOnDevice, signOnPaper } from './test-support'

const car = (plate = 'R1') =>
  insertCar(newCarInputSchema.parse({ purpose: 'rental', status: 'ready', plate, make: 'Honda', model: 'Jazz', variant: 'VTi', year: 2004 }))
const customer = (extra: Record<string, unknown> = contractReady) =>
  insertCustomer(customerInputSchema.parse({ firstName: 'Sam', lastName: 'Taylor', phone: '0400 000 000', ...extra }))
const start = async (values: Record<string, unknown>) => {
  const out = await startRental(startRentalInputSchema.parse({ startDate: '2026-01-01', weeklyRent: '200', bond: '400', ...handover, ...values }))
  if (!out.ok) throw new Error(out.reason)
  return out.id
}
const viewer = { staffName: 'Viewer', today: '2026-01-01' }
const money = (rentalId: number) =>
  db.all(`SELECT category, amount_cents AS cents, occurred_on AS day, method FROM transactions WHERE rental_id = ? ORDER BY id`, [rentalId])

beforeEach(async () => {
  await db.exec(`${clearRentals} DELETE FROM charges; DELETE FROM customer_documents; DELETE FROM cars; DELETE FROM customers;
    UPDATE contract_numbers SET next = 33`)
})

describe('starting a rental', () => {
  it('creates a Pending rental with a draft Contract, records no money and keeps the Car Ready', async () => {
    const carId = await car()
    const id = await start({ carId, customerId: await customer() })
    const { rental } = (await getRental(id, '2026-01-20'))!
    expect(rental).toMatchObject({ status: 'pending', rentDueCents: 0, owedCents: 0, nextDueOn: null, pickupAt: '2026-01-01T10:00' })
    expect(await money(id)).toEqual([])
    expect((await getCar(carId))?.status).toBe('ready')
    const { contracts } = await contractsFor(id)
    expect(contracts).toMatchObject([{ number: '00033', status: 'draft', kind: 'start' }])
  })

  it('allows one open rental per car, Pending included', async () => {
    const carId = await car()
    const customerId = await customer()
    await start({ carId, customerId })
    expect(await startRental(startRentalInputSchema.parse({ carId, customerId, startDate: '2026-01-02', weeklyRent: '200', ...handover })))
      .toEqual({ ok: false, reason: 'car_not_available' })
  })

  it('takes no rent payment before signing', async () => {
    const id = await start({ carId: await car(), customerId: await customer() })
    expect(await recordRentPayment(id, { paidOn: '2026-01-01', amount: 200, method: 'cash', notes: null })).toBe('not_started')
  })
})

describe('the contract', () => {
  it('shows current data while a draft, so fixing the Customer fixes the Contract', async () => {
    const customerId = await customer()
    const id = await start({ carId: await car(), customerId })
    const draft = await draftOf(id)
    expect((await contractView(draft, viewer))!.view.hirer.name).toBe('Sam Taylor')
    await updateCustomer(customerId, customerInputSchema.parse({ ...(await getCustomer(customerId))!, lastName: 'Tailor', preferredContact: [], tags: [] }))
    const page = (await contractView(draft, viewer))!
    expect(page.view.hirer.name).toBe('Sam Tailor')
    expect(page.view.lessor.staffName).toBe('Viewer')
    expect(page.view.payment).toMatchObject({ weeklyRent: '$200', bond: '$400', excess: '$2,500', dueOnCollection: '$600' })
  })

  it('lists the Customer details a Contract still needs', async () => {
    const id = await start({ carId: await car(), customerId: await customer({}) })
    expect(await missingContractFields(id)).toEqual(['address', 'date of birth', 'licence number', 'licence expiry'])
    expect(await signOnDevice(await draftOf(id), '2026-01-01')).toEqual({ ok: false, reason: 'customer_incomplete' })
  })

  it('numbers Contracts in sequence from 00033, re-issues included', async () => {
    const a = await activeRental({ carId: await car('R1'), customerId: await customer() })
    const b = await start({ carId: await car('R2'), customerId: await customer() })
    await adjustRent(a, { effectiveFrom: '2026-02-01', weeklyRent: 250 })
    const numbers = (await db.all<{ number: number }>(`SELECT number FROM rental_contracts ORDER BY number`)).map((r) => r.number)
    expect(numbers).toEqual([33, 34, 35])
    expect((await contractsFor(b)).contracts[0]!.number).toBe('00034')
  })
})

describe('signing the first contract', () => {
  it('records the Bond and first week with the chosen method, activates the Rental and marks the Car Rented', async () => {
    const carId = await car()
    const id = await start({ carId, customerId: await customer() })
    const contractId = await draftOf(id)
    expect(await signOnDevice(contractId, '2026-01-01', 'bank_transfer')).toEqual({ ok: true, rentalId: id })
    expect(await money(id)).toEqual([
      { category: 'bond_received', cents: 40000, day: '2026-01-01', method: 'bank_transfer' },
      { category: 'rental_income', cents: 20000, day: '2026-01-01', method: 'bank_transfer' },
    ])
    expect((await getRental(id, '2026-01-01'))!.rental).toMatchObject({ status: 'active', owedCents: 0, bondHeldCents: 40000 })
    expect((await getCar(carId))?.status).toBe('rented')
    const page = (await contractView(contractId, viewer))!
    expect(page.summary).toMatchObject({ status: 'signed', signedByName: 'Alex Staff', signedOnPaper: false })
    expect(page.view.payment.dueLabel).toBe('Due on collection (Bank transfer)')
    expect(page.view.lessor.staffName).toBe('Alex Staff')
    expect(Object.keys(page.images).sort()).toEqual([
      'contract_initial_insurance', 'contract_initial_late_payment', 'contract_initial_payment', 'contract_initial_return',
      'contract_signature', 'staff_signature',
    ])
    expect((await readRentalDocument(page.images.contract_signature!))?.mimeType).toBe('image/png')
    expect(await db.get(`SELECT signed_ip AS ip FROM rental_contracts WHERE id = ?`, [contractId])).toEqual({ ip: '203.0.113.7' })
  })

  it('needs a payment method and can only be signed once', async () => {
    const id = await start({ carId: await car(), customerId: await customer() })
    const contractId = await draftOf(id)
    expect(await signOnDevice(contractId, '2026-01-01', null)).toEqual({ ok: false, reason: 'method_required' })
    await signOnDevice(contractId, '2026-01-01')
    expect(await signOnDevice(contractId, '2026-01-01')).toEqual({ ok: false, reason: 'not_draft' })
    expect(await money(id)).toHaveLength(2)
  })

  it('starts the Rental on the signing day when signed after the planned start', async () => {
    const id = await start({ carId: await car(), customerId: await customer() })
    const contractId = await draftOf(id)
    await signOnDevice(contractId, '2026-01-05')
    const { rental, rates } = (await getRental(id, '2026-01-12'))!
    expect(rental).toMatchObject({ startDate: '2026-01-05', pickupAt: '2026-01-05T10:00', nextDueOn: '2026-01-19' })
    expect(rates).toEqual([{ effectiveFrom: '2026-01-05', weeklyCents: 20000 }])
    expect((await money(id)).map((m) => m.day)).toEqual(['2026-01-05', '2026-01-05'])
    expect((await contractView(contractId, viewer))!.view).toMatchObject({ date: '05 Jan 2026', period: { pickup: '05 Jan 2026, 10:00 am' } })
  })

  it('renders a signed Contract from its snapshot after the Customer or Rental changes', async () => {
    const customerId = await customer()
    const id = await activeRental({ carId: await car(), customerId })
    const [signed] = (await contractsFor(id)).contracts
    await updateCustomer(customerId, customerInputSchema.parse({ ...(await getCustomer(customerId))!, firstName: 'Changed', preferredContact: [], tags: [] }))
    await db.run(`UPDATE rentals SET bond_cents = 1 WHERE id = ?`, [id])
    const { view } = (await contractView(signed!.id, { staffName: 'Someone else', today: '2026-06-01' }))!
    expect(view).toMatchObject({ date: '01 Jan 2026', hirer: { name: 'Sam Taylor' }, payment: { bond: '$0' }, lessor: { staffName: 'Alex Staff' } })
  })

  it('can be signed on paper with a photo of the signed Contract', async () => {
    const carId = await car()
    const id = await start({ carId, customerId: await customer() })
    const contractId = await draftOf(id)
    expect(await signOnPaper(contractId, '2026-01-01')).toEqual({ ok: true, rentalId: id })
    const page = (await contractView(contractId, viewer))!
    expect(page.summary).toMatchObject({ status: 'signed', signedOnPaper: true })
    expect(page.summary.scanId).toBe(page.images.signed_contract_scan)
    expect((await getCar(carId))?.status).toBe('rented')
  })
})

describe('rent adjustment', () => {
  it('applies the new rate from its date whether or not it is signed, with a new draft to sign', async () => {
    const id = await activeRental({ carId: await car(), customerId: await customer() })
    expect(await adjustRent(id, { effectiveFrom: '2026-01-15', weeklyRent: 250 })).toBe('ok')
    expect((await getRental(id, '2026-01-15'))!.rental.rentDueCents).toBe(20000 + 20000 + 25000)
    const { contracts } = await contractsFor(id)
    expect(contracts.map((c) => [c.number, c.status, c.kind])).toEqual([['00034', 'draft', 'rent_change'], ['00033', 'signed', 'start']])
    const draft = (await contractView(contracts[0]!.id, viewer))!.view
    expect(draft.clause6Rent).toBe('Rental: $250 per week.')
    expect(draft.payment).toMatchObject({ weeklyRent: '$250', dueOnCollection: null, rentFrom: '15 Jan 2026' })
  })

  it('supersedes the previous Contract once the new one is signed, recording no money', async () => {
    const id = await activeRental({ carId: await car(), customerId: await customer() })
    await adjustRent(id, { effectiveFrom: '2026-01-15', weeklyRent: 250 })
    const before = await money(id)
    expect((await signOnDevice(await draftOf(id), '2026-01-14', null)).ok).toBe(true)
    expect(await money(id)).toEqual(before)
    expect((await contractsFor(id)).contracts.map((c) => c.status)).toEqual(['signed', 'superseded'])
  })

  it('replaces an earlier unsigned re-issue', async () => {
    const id = await activeRental({ carId: await car(), customerId: await customer() })
    await adjustRent(id, { effectiveFrom: '2026-01-15', weeklyRent: 250 })
    await adjustRent(id, { effectiveFrom: '2026-01-22', weeklyRent: 260 })
    expect((await contractsFor(id)).contracts.map((c) => [c.number, c.status])).toEqual([['00035', 'draft'], ['00033', 'signed']])
  })

  it('only corrects a Pending rental from its start date, keeping the draft', async () => {
    const id = await start({ carId: await car(), customerId: await customer() })
    expect(await adjustRent(id, { effectiveFrom: '2026-01-08', weeklyRent: 250 })).toBe('pending_start_only')
    expect(await adjustRent(id, { effectiveFrom: '2026-01-01', weeklyRent: 250 })).toBe('ok')
    const { contracts } = await contractsFor(id)
    expect(contracts).toHaveLength(1)
    expect((await contractView(contracts[0]!.id, viewer))!.view.payment.weeklyRent).toBe('$250')
  })
})

describe('cancelling', () => {
  it('cancels a Pending rental with no money and frees the Car', async () => {
    const carId = await car()
    const customerId = await customer()
    const id = await start({ carId, customerId })
    expect(await cancelPendingRental(id, onDay('2026-01-02'))).toBe('ok')
    expect((await getRental(id, '2026-01-10'))!.rental).toMatchObject({ status: 'cancelled', cancelledOn: '2026-01-02', owedCents: 0 })
    expect(await money(id)).toEqual([])
    expect(await signOnDevice(await draftOf(id), '2026-01-02')).toEqual({ ok: false, reason: 'rental_closed' })
    expect((await startRental(startRentalInputSchema.parse({ carId, customerId, startDate: '2026-01-03', weeklyRent: '200', ...handover }))).ok).toBe(true)
  })

  it('cannot cancel an Active rental', async () => {
    const id = await activeRental({ carId: await car(), customerId: await customer() })
    expect(await cancelPendingRental(id, onDay('2026-01-02'))).toBe('not_pending')
  })
})

describe('paper contracts for older rentals', () => {
  it('stores a photo of the paper contract, and refuses a file that is not an image', async () => {
    const id = await activeRental({ carId: await car(), customerId: await customer() })
    const docId = await uploadPaperContract(id, { bytes: png(), name: 'old.png' })
    expect(typeof docId).toBe('number')
    expect((await contractsFor(id)).paper).toMatchObject([{ id: docId, kind: 'paper_contract' }])
    expect(await uploadPaperContract(id, { bytes: new Uint8Array([1, 2, 3]), name: 'x.txt' })).toBeNull()
  })
})

describe('a Pending rental elsewhere', () => {
  it('is on the calendar as a Contract to sign with no Rent, and holds its Ready car', async () => {
    const carId = await car()
    await start({ carId, customerId: await customer() })
    const tasks = await allTasks('2026-02-01', '2026-02-15')
    expect(tasks.filter((t) => t.type === 'rent')).toEqual([])
    // …but its Contract to sign is there, overdue since the planned start.
    expect(tasks.filter((t) => t.type === 'contract')).toMatchObject([
      { date: '2026-01-01', overdue: true, car: { id: carId, renterName: 'Sam Taylor' } },
    ])
    expect(await updateCarStock(carId, carStockInputSchema.parse({ status: 'preparation' }))).toBe('status_locked')
  })
})
