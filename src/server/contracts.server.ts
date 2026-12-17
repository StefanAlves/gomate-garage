import '@tanstack/react-start/server-only'
import { randomUUID } from 'node:crypto'
import type { ContractStatus, PaymentMethod, RentalDocumentKind, RentalStatus } from '~/lib/schemas'
import {
  CONTRACT_TEMPLATE_VERSION, buildContractView, formatContractNumber, missingCustomerFields,
  type ContractCustomer, type ContractInput, type ContractView,
} from '~/lib/contract'
import { garageToday } from '~/lib/period'
import { rateOn, type RentRate } from '~/lib/rent'
import { db, inTransaction, sqlNow } from './db.server'
import { sniffImage } from './documents.server'
import { rentalDocumentStore as store } from './file-store.server'

// Rental Contracts (SPECs/rental-contracts.md). A Contract is a live draft
// until it's signed (in person on a staff device, or on paper), then a frozen
// snapshot. Signing a Rental's first Contract starts the Rental: the Bond and
// first week's Rent are recorded and the Car becomes Rented. Signature images
// and paper scans are private files in rental_documents.

export type ContractKind = 'start' | 'rent_change'

export interface ContractSummary {
  id: number
  rentalId: number
  number: string
  kind: ContractKind
  status: ContractStatus
  rentFrom: string
  signedAt: string | null
  signedOnPaper: boolean
  signedByName: string | null
  /** The photo of the signed paper Contract, when signed on paper. */
  scanId: number | null
}

export interface RentalDocument {
  id: number
  rentalId: number
  contractId: number | null
  kind: RentalDocumentKind
  mimeType: string
  originalName: string | null
  createdAt: string
}

const summaryColumns = `k.id, k.rental_id AS rentalId, k.number, k.kind, k.status, k.rent_from AS rentFrom,
  k.signed_at AS signedAt, k.signed_on_paper AS signedOnPaper, s.name AS signedByName,
  (SELECT d.id FROM rental_documents d WHERE d.contract_id = k.id AND d.kind = 'signed_contract_scan') AS scanId`

type SummaryRow = Omit<ContractSummary, 'number' | 'signedOnPaper'> & { number: number; signedOnPaper: number }
const toSummary = (r: SummaryRow): ContractSummary => ({ ...r, number: formatContractNumber(r.number), signedOnPaper: !!r.signedOnPaper })

// ---- Reads -------------------------------------------------------------------

/** A Rental's Contracts, newest first, and its other documents (paper contracts from before this feature). */
export async function contractsFor(rentalId: number) {
  const contracts = (await db.all<SummaryRow>(
    `SELECT ${summaryColumns} FROM rental_contracts k LEFT JOIN staff s ON s.id = k.signed_by_staff_id
     WHERE k.rental_id = ? ORDER BY k.number DESC`, [rentalId],
  )).map(toSummary)
  const paper = await db.all<RentalDocument>(
    `SELECT id, rental_id AS rentalId, contract_id AS contractId, kind, mime_type AS mimeType, original_name AS originalName,
       created_at AS createdAt
     FROM rental_documents WHERE rental_id = ? AND kind = 'paper_contract' ORDER BY id DESC`, [rentalId],
  )
  return { contracts, paper }
}

interface Facts {
  contract: { id: number; rentalId: number; number: number; kind: ContractKind; status: ContractStatus; rentFrom: string; snapshot: string | null }
  rental: ContractInput['rental'] & { status: RentalStatus; carId: number; customerId: number }
  rates: RentRate[]
  customer: ContractCustomer
  car: ContractInput['car'] & { status: string }
}

async function contractFacts(contractId: number): Promise<Facts | null> {
  const contract = await db.get<Facts['contract']>(
    `SELECT id, rental_id AS rentalId, number, kind, status, rent_from AS rentFrom, snapshot FROM rental_contracts WHERE id = ?`,
    [contractId],
  )
  if (!contract) return null
  const rental = (await db.get<Facts['rental']>(
    `SELECT status, car_id AS carId, customer_id AS customerId, start_date AS startDate, pickup_at AS pickupAt,
       bond_cents AS bondCents, excess_cents AS excessCents, pickup_odometer_km AS pickupOdometerKm, fuel_level AS fuelLevel,
       keys_count AS keysCount, accessories
     FROM rentals WHERE id = ?`, [contract.rentalId],
  ))!
  const rates = await db.all<RentRate>(
    `SELECT effective_from AS effectiveFrom, weekly_cents AS weeklyCents FROM rental_rent_rates
     WHERE rental_id = ? ORDER BY effective_from`, [contract.rentalId],
  )
  const customer = (await db.get<ContractCustomer>(
    `SELECT first_name AS firstName, last_name AS lastName, phone, email, street, suburb, state, postcode,
       date_of_birth AS dateOfBirth, licence_number AS licenceNumber, licence_expiry AS licenceExpiry
     FROM customers WHERE id = ?`, [rental.customerId],
  ))!
  const car = (await db.get<Facts['car']>(
    `SELECT make, model, variant, year, plate, color, transmission, status FROM cars WHERE id = ?`, [rental.carId],
  ))!
  return { contract, rental, rates, customer, car }
}

function viewFrom(f: Facts, o: { issuedOn: string; staffName: string; method: PaymentMethod | null }): ContractView {
  return buildContractView({
    number: f.contract.number,
    templateVersion: CONTRACT_TEMPLATE_VERSION,
    issuedOn: o.issuedOn,
    first: f.contract.kind === 'start',
    rent: { effectiveFrom: f.contract.rentFrom, weeklyCents: rateOn(f.rates, f.contract.rentFrom) },
    rental: f.rental,
    customer: f.customer,
    car: f.car,
    staffName: o.staffName,
    method: o.method,
  })
}

/** Customer details the Rental's Contract still needs, in words. Empty when it can be signed. */
export async function missingContractFields(rentalId: number) {
  const customer = await db.get<ContractCustomer>(
    `SELECT c.first_name AS firstName, c.last_name AS lastName, c.phone, c.email, c.street, c.suburb, c.state, c.postcode,
       c.date_of_birth AS dateOfBirth, c.licence_number AS licenceNumber, c.licence_expiry AS licenceExpiry
     FROM rentals r JOIN customers c ON c.id = r.customer_id WHERE r.id = ?`, [rentalId],
  )
  return customer ? missingCustomerFields(customer) : []
}

export interface ContractPage {
  summary: ContractSummary
  view: ContractView
  rentalStatus: RentalStatus
  /** Ids of the signature and initial images, by kind (none on a draft or a paper-signed Contract). */
  images: Partial<Record<RentalDocumentKind, number>>
  signedOn: string | null
  missing: string[]
}

/**
 * Everything the Contract page shows. A draft is built from current data (so
 * fixing a typo on the Customer fixes it), with the viewing staff member as
 * Lessor; a signed or Superseded Contract is read from its snapshot only.
 */
export async function contractView(contractId: number, viewer: { staffName: string; today: string }): Promise<ContractPage | null> {
  const f = await contractFacts(contractId)
  if (!f) return null
  const summary = toSummary((await db.get<SummaryRow>(
    `SELECT ${summaryColumns} FROM rental_contracts k LEFT JOIN staff s ON s.id = k.signed_by_staff_id WHERE k.id = ?`, [contractId],
  ))!)
  const images = Object.fromEntries((await db.all<{ id: number; kind: RentalDocumentKind }>(
    `SELECT id, kind FROM rental_documents WHERE contract_id = ?`, [contractId],
  )).map((d) => [d.kind, d.id]))
  const draft = f.contract.status === 'draft'
  const view = draft
    ? viewFrom(f, { issuedOn: viewer.today, staffName: viewer.staffName, method: null })
    : (JSON.parse(f.contract.snapshot!) as ContractView)
  return {
    summary,
    view,
    rentalStatus: f.rental.status,
    images,
    signedOn: summary.signedAt ? garageToday(new Date(summary.signedAt)) : null,
    missing: draft ? missingCustomerFields(f.customer) : [],
  }
}

// ---- Writes ------------------------------------------------------------------

/**
 * Makes a draft Contract with the next agreement number, replacing the
 * Rental's earlier unsigned draft. Call inside the caller's transaction.
 */
export async function createDraftContract(rentalId: number, kind: ContractKind, rentFrom: string) {
  await db.run(`DELETE FROM rental_contracts WHERE rental_id = ? AND status = 'draft'`, [rentalId])
  const { next } = (await db.get<{ next: number }>(
    `UPDATE contract_numbers SET next = next + 1 WHERE id = 1 RETURNING next - 1 AS next`,
  ))!
  const { lastInsertRowid } = await db.run(
    `INSERT INTO rental_contracts (rental_id, number, template_version, kind, rent_from) VALUES (?, ?, ?, ?, ?)`,
    [rentalId, next, CONTRACT_TEMPLATE_VERSION, kind, rentFrom],
  )
  return lastInsertRowid
}

export type SignFailure =
  'not_found' | 'not_draft' | 'rental_closed' | 'customer_incomplete' | 'method_required' | 'car_not_available' | 'not_image'
export type SignOutcome = { ok: true; rentalId: number } | { ok: false; reason: SignFailure }

interface Upload { bytes: Uint8Array; kind: RentalDocumentKind; originalName?: string | null }

/** Stores the files first (a row must never point at a missing file); returns their names, or null if one isn't an image. */
async function storeFiles(files: Upload[]) {
  const stored: (Upload & { fileName: string; mime: string })[] = []
  for (const f of files) {
    const type = sniffImage(f.bytes)
    if (!type) {
      await Promise.all(stored.map((s) => store.remove(s.fileName)))
      return null
    }
    const fileName = `${randomUUID()}.${type.ext}`
    await store.put(fileName, f.bytes, type.mime)
    stored.push({ ...f, fileName, mime: type.mime })
  }
  return stored
}

interface Signing {
  method: PaymentMethod | null
  staffId: number
  now: Date
  ip?: string | null
  onPaper: boolean
  files: Upload[]
}

/**
 * Freezes a draft Contract and, for a Rental's first Contract, starts the
 * Rental, all in one transaction: the start date moves to the signing day if
 * that's later, the Bond and first week's Rent are recorded with the chosen
 * method, the Rental becomes Active and the Car Rented. Signing a re-issued
 * Contract supersedes the one signed before it.
 */
async function sign(contractId: number, s: Signing): Promise<SignOutcome> {
  const before = await contractFacts(contractId)
  if (!before) return { ok: false, reason: 'not_found' }
  if (before.contract.status !== 'draft') return { ok: false, reason: 'not_draft' }
  if (before.contract.kind === 'start' && !s.method) return { ok: false, reason: 'method_required' }

  const stored = await storeFiles(s.files)
  if (!stored) return { ok: false, reason: 'not_image' }

  try {
    const out = await inTransaction(async (): Promise<SignOutcome> => {
      const f = (await contractFacts(contractId))!
      if (f.contract.status !== 'draft') return { ok: false, reason: 'not_draft' }
      const first = f.contract.kind === 'start'
      if (first ? f.rental.status !== 'pending' : f.rental.status !== 'active') return { ok: false, reason: 'rental_closed' }
      if (missingCustomerFields(f.customer).length) return { ok: false, reason: 'customer_incomplete' }
      if (first && f.car.status !== 'ready') return { ok: false, reason: 'car_not_available' }

      const rentalId = f.contract.rentalId
      const signDay = garageToday(s.now)

      // Signed after the planned start: the Rental starts on the signing day, so no Rent is charged for days without the Car.
      if (first && signDay > f.rental.startDate) {
        const moved = (d: string) => d === f.rental.startDate ? signDay : d
        await db.run(`UPDATE rental_rent_rates SET effective_from = ? WHERE rental_id = ? AND effective_from = ?`,
          [signDay, rentalId, f.rental.startDate])
        await db.run(`UPDATE rentals SET start_date = ?, pickup_at = ? || substr(pickup_at, 11) WHERE id = ?`,
          [signDay, signDay, rentalId])
        await db.run(`UPDATE rental_contracts SET rent_from = ? WHERE id = ?`, [moved(f.contract.rentFrom), contractId])
      }

      const staff = (await db.get<{ name: string }>(`SELECT name FROM staff WHERE id = ?`, [s.staffId]))!
      const frozen = viewFrom((await contractFacts(contractId))!, { issuedOn: signDay, staffName: staff.name, method: s.method })

      await db.run(`UPDATE rental_contracts SET status = 'superseded', updated_at = ${sqlNow} WHERE rental_id = ? AND status = 'signed'`,
        [rentalId])
      await db.run(
        `UPDATE rental_contracts SET status = 'signed', snapshot = ?, signed_at = ?, signed_ip = ?, signed_by_staff_id = ?,
           signed_on_paper = ?, updated_at = ${sqlNow}
         WHERE id = ?`,
        [JSON.stringify(frozen), s.now.toISOString(), s.ip ?? null, s.staffId, s.onPaper ? 1 : 0, contractId],
      )
      for (const file of stored) {
        await db.run(
          `INSERT INTO rental_documents (rental_id, contract_id, kind, file_name, mime_type, size_bytes, original_name)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [rentalId, contractId, file.kind, file.fileName, file.mime, file.bytes.length, file.originalName?.slice(0, 200) || null],
        )
      }

      if (first) {
        const rental = (await db.get<{ startDate: string; bondCents: number }>(
          `SELECT start_date AS startDate, bond_cents AS bondCents FROM rentals WHERE id = ?`, [rentalId],
        ))!
        const weeklyCents = rateOn(f.rates, f.rental.startDate)
        const money = (category: string, cents: number, notes: string) => db.run(
          `INSERT INTO transactions (car_id, customer_id, rental_id, occurred_on, category, amount_cents, method, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [f.rental.carId, f.rental.customerId, rentalId, signDay, category, cents, s.method, notes],
        )
        if (rental.bondCents > 0) await money('bond_received', rental.bondCents, 'Bond at rental start')
        await money('rental_income', weeklyCents, 'First week, paid at signing')
        await db.run(`UPDATE rentals SET status = 'active', updated_at = ${sqlNow} WHERE id = ?`, [rentalId])
        await db.run(`UPDATE cars SET status = 'rented', updated_at = ${sqlNow} WHERE id = ?`, [f.rental.carId])
      }
      return { ok: true, rentalId }
    })
    if (!out.ok) await Promise.all(stored.map((f) => store.remove(f.fileName)))
    return out
  } catch (err) {
    await Promise.all(stored.map((f) => store.remove(f.fileName)))
    throw err
  }
}

export interface DrawnSignatures {
  initials: { payment: Uint8Array; late_payment: Uint8Array; insurance: Uint8Array; return: Uint8Array }
  customerSignature: Uint8Array
  staffSignature: Uint8Array
}

/** Signing in person on a staff device: four initials, the Customer's signature and the staff member's. */
export function signContract(
  contractId: number,
  v: { signatures: DrawnSignatures; method: PaymentMethod | null; staffId: number; ip: string | null; now: Date },
) {
  const { initials, customerSignature, staffSignature } = v.signatures
  return sign(contractId, {
    method: v.method, staffId: v.staffId, now: v.now, ip: v.ip, onPaper: false,
    files: [
      { kind: 'contract_initial_payment', bytes: initials.payment },
      { kind: 'contract_initial_late_payment', bytes: initials.late_payment },
      { kind: 'contract_initial_insurance', bytes: initials.insurance },
      { kind: 'contract_initial_return', bytes: initials.return },
      { kind: 'contract_signature', bytes: customerSignature },
      { kind: 'staff_signature', bytes: staffSignature },
    ],
  })
}

/** Signing on paper: needs a photo or scan of the signed Contract, then completes it the same way. */
export function markSignedOnPaper(
  contractId: number,
  v: { scan: { bytes: Uint8Array; name: string | null }; method: PaymentMethod | null; staffId: number; now: Date },
) {
  return sign(contractId, {
    method: v.method, staffId: v.staffId, now: v.now, onPaper: true,
    files: [{ kind: 'signed_contract_scan', bytes: v.scan.bytes, originalName: v.scan.name }],
  })
}

/** A photo of the paper contract for a Rental from before Contracts. Null when the file isn't an image. */
export async function uploadPaperContract(rentalId: number, scan: { bytes: Uint8Array; name: string | null }) {
  if (!await db.get(`SELECT 1 FROM rentals WHERE id = ?`, [rentalId])) return 'not_found' as const
  const stored = await storeFiles([{ kind: 'paper_contract', bytes: scan.bytes, originalName: scan.name }])
  if (!stored) return null
  const [file] = stored
  try {
    const { lastInsertRowid } = await db.run(
      `INSERT INTO rental_documents (rental_id, kind, file_name, mime_type, size_bytes, original_name) VALUES (?, 'paper_contract', ?, ?, ?, ?)`,
      [rentalId, file!.fileName, file!.mime, file!.bytes.length, scan.name?.slice(0, 200) || null],
    )
    return lastInsertRowid
  } catch (err) {
    await store.remove(file!.fileName)
    throw err
  }
}

/** A Pending Rental the Customer walked away from: no money is recorded and the Car is free again. Kept for history. */
export async function cancelPendingRental(rentalId: number, now: Date): Promise<'ok' | 'not_found' | 'not_pending'> {
  const r = await db.get<{ status: RentalStatus }>(`SELECT status FROM rentals WHERE id = ?`, [rentalId])
  if (!r) return 'not_found'
  if (r.status !== 'pending') return 'not_pending'
  await db.run(`UPDATE rentals SET status = 'cancelled', cancelled_on = ?, updated_at = ${sqlNow} WHERE id = ? AND status = 'pending'`,
    [garageToday(now), rentalId])
  return 'ok'
}

/** One signature, initial or scan, for the authenticated documents route. */
export async function readRentalDocument(id: number) {
  const row = await db.get<{ fileName: string; mimeType: string }>(
    'SELECT file_name AS fileName, mime_type AS mimeType FROM rental_documents WHERE id = ?', [id],
  )
  if (!row) return null
  const body = await store.get(row.fileName)
  return body ? { body, mimeType: row.mimeType } : null
}
