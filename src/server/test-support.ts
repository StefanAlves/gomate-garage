import { startRentalInputSchema } from '~/lib/schemas'
import { db } from './db.server'
import { markSignedOnPaper, signContract } from './contracts.server'
import { startRental } from './rentals.server'

// Shared by the server tests: Rentals start Pending and become Active when
// their first Contract is signed, so most tests need both steps.

/** The smallest bytes that pass the PNG check (signatures, initials, scans). */
export const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

/** Customer details every Contract needs, to spread into a customerInputSchema.parse(...) call. */
export const contractReady = {
  street: '1 Example St', suburb: 'Kogarah', state: 'NSW', postcode: '2217',
  dateOfBirth: '1990-01-01', licenceNumber: '12345678', licenceExpiry: '2030-01-01',
}

/** Handover details for the Start Rental form. */
export const handover = { pickupTime: '10:00', pickupOdometerKm: '50000', fuelLevel: 'full', keysCount: '1', excess: '2500' }

export async function staffId(name = 'Alex Staff') {
  const row = await db.get<{ id: number }>(`SELECT id FROM staff WHERE name = ?`, [name])
  if (row) return row.id
  return (await db.run(`INSERT INTO staff (name, email, password_hash) VALUES (?, ?, 'x')`, [name, `${name.replace(/\W/g, '')}@example.com`]))
    .lastInsertRowid
}

/** A moment on that calendar day in Sydney: 02:00 UTC is midday or 1 pm there. */
export const onDay = (day: string) => new Date(`${day}T02:00:00Z`)

export const draftOf = async (rentalId: number) =>
  (await db.get<{ id: number }>(`SELECT id FROM rental_contracts WHERE rental_id = ? AND status = 'draft'`, [rentalId]))!.id

export function signOnDevice(contractId: number, day: string, method: 'cash' | 'card' | 'bank_transfer' | 'other' | null = 'cash') {
  return staffId().then((id) => signContract(contractId, {
    signatures: {
      initials: { payment: png(), late_payment: png(), insurance: png(), return: png() },
      customerSignature: png(), staffSignature: png(),
    },
    method, staffId: id, ip: '203.0.113.7', now: onDay(day),
  }))
}

export async function signOnPaper(contractId: number, day: string) {
  return markSignedOnPaper(contractId, { scan: { bytes: png(), name: 'contract.jpg' }, method: 'cash', staffId: await staffId(), now: onDay(day) })
}

/**
 * Starts a Rental and signs its Contract on the start date, so it is Active
 * with the Bond and first week's Rent recorded. Throws if either step fails.
 */
export async function activeRental(values: Record<string, unknown>) {
  const out = await startRental(startRentalInputSchema.parse({ startDate: '2026-01-01', weeklyRent: '200', ...handover, ...values }))
  if (!out.ok) throw new Error(out.reason)
  const signed = await signOnDevice(await draftOf(out.id), String(values.startDate ?? '2026-01-01'))
  if (!signed.ok) throw new Error(signed.reason)
  return out.id
}

export const clearRentals = `DELETE FROM rental_documents; DELETE FROM rental_contracts; DELETE FROM payment_snoozes;
  DELETE FROM rental_deductions; DELETE FROM rental_rent_rates; DELETE FROM transactions; DELETE FROM rentals;`
