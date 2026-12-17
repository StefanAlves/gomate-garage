import '@tanstack/react-start/server-only'
import { calendarTasks, type CalendarCar, type CalendarTask, type PaymentAccount } from '~/lib/calendar'
import type { Reading } from '~/lib/maintenance'
import { dueDates, rateOn } from '~/lib/rent'
import { db, sqlNow } from './db.server'
import { paidBySale, scheduleOf, type FinanceSale } from './finance.server'
import { dueFor, type CarRow, type OdometerReading, type Service } from './maintenance.server'
import { loadFacts, noMoney } from './rentals.server'

// The calendar (SPECs/calendar.md): rego, service and transmission dues for
// every Car not yet Sold, plus Rent and Instalments to collect, all worked out
// from existing data.

type Row = Omit<CalendarCar, 'serviceDue' | 'readings' | 'pendingRental'> & Pick<CarRow, 'km' | 'months' | 'createdOn'> & {
  pendingId: number | null; pendingStart: string | null; pendingName: string | null; pendingPhone: string | null
}

/**
 * Every task up to `until` (payments run on weekly, so they need an end), by
 * date. A few queries for everything rather than per car or per account.
 */
export async function allTasks(today: string, until: string): Promise<CalendarTask[]> {
  const [cars, readings, services, accounts] = await Promise.all([
    db.all<Row>(
      `SELECT car.id, car.plate, (coalesce(car.year || ' ', '') || car.make || ' ' || car.model) AS name, car.purpose, car.status,
         car.rego_expiry AS regoExpiry, car.next_service_date AS nextServiceDate,
         car.next_transmission_date AS nextTransmissionDate, car.next_transmission_km AS nextTransmissionKm,
         car.service_interval_km AS km, car.service_interval_months AS months, substr(car.created_at, 1, 10) AS createdOn,
         r.id AS rentalId, (c.first_name || coalesce(' ' || c.last_name, '')) AS renterName, c.phone AS renterPhone,
         p.id AS pendingId, p.start_date AS pendingStart, (pc.first_name || coalesce(' ' || pc.last_name, '')) AS pendingName,
         pc.phone AS pendingPhone
       FROM cars car
       LEFT JOIN rentals r ON r.car_id = car.id AND r.status = 'active'
       LEFT JOIN customers c ON c.id = r.customer_id
       LEFT JOIN rentals p ON p.car_id = car.id AND p.status = 'pending'
       LEFT JOIN customers pc ON pc.id = p.customer_id
       WHERE car.status <> 'sold'`,
    ),
    db.all<OdometerReading & { carId: number }>(
      `SELECT car_id AS carId, id, read_on AS readOn, km, rental_id AS rentalId, service_id AS serviceId, note
       FROM odometer_readings ORDER BY read_on DESC, id DESC`,
    ),
    db.all<Service & { carId: number }>(
      `SELECT car_id AS carId, id, serviced_on AS servicedOn, km, description, cost_cents AS costCents, transaction_id AS transactionId
       FROM services ORDER BY serviced_on DESC, id DESC`,
    ),
    paymentAccounts(today, today < until ? until : today),
  ])
  const byCar = <T extends { carId: number }>(rows: T[], carId: number) => rows.filter((r) => r.carId === carId)

  return calendarTasks(
    cars.map(({ km, months, createdOn, pendingId, pendingStart, pendingName, pendingPhone, ...car }): CalendarCar => {
      const carReadings = byCar(readings, car.id)
      return {
        ...car,
        pendingRental: pendingId != null
          ? { id: pendingId, startDate: pendingStart!, customerName: pendingName!, customerPhone: pendingPhone }
          : null,
        readings: carReadings.map((r): Reading => ({ readOn: r.readOn, km: r.km })),
        serviceDue: car.purpose === 'rental'
          ? dueFor({ purpose: car.purpose, km, months, createdOn }, carReadings, byCar(services, car.id), today)
          : null,
      }
    }),
    today,
    accounts,
  )
}

type AccountRow = { id: number; customerId: number; customerName: string; customerPhone: string | null; carId: number; carPlate: string; carName: string }
const people = `(c.first_name || coalesce(' ' || c.last_name, '')) AS customerName, c.phone AS customerPhone,
  car.id AS carId, car.plate AS carPlate, (coalesce(car.year || ' ', '') || car.make || ' ' || car.model) AS carName`
const who = (r: AccountRow) => ({
  car: { id: r.carId, plate: r.carPlate, name: r.carName },
  customer: { id: r.customerId, name: r.customerName, phone: r.customerPhone },
})

/**
 * Active Rentals and Finance Sales, plus returned Rentals that may still be
 * owed money. A returned Rental's deductions (other than Rent) fall due on
 * its Return date, and Bond kept counts as paid, matching `owedCents`.
 */
async function paymentAccounts(today: string, until: string): Promise<PaymentAccount[]> {
  const [rentals, sales, snoozes] = await Promise.all([
    db.all<AccountRow & { startDate: string; status: string; returnedOn: string | null }>(
      `SELECT r.id, r.customer_id AS customerId, ${people}, r.start_date AS startDate, r.status, r.returned_on AS returnedOn
       FROM rentals r JOIN customers c ON c.id = r.customer_id JOIN cars car ON car.id = r.car_id
       WHERE r.status IN ('active', 'returned')`, // Pending and Cancelled Rentals have no Rent due
    ),
    db.all<AccountRow & FinanceSale>(
      `SELECT f.id, f.customer_id AS customerId, ${people}, f.agreed_on AS agreedOn, f.price_cents AS priceCents,
         f.deposit_cents AS depositCents, f.instalment_count AS instalmentCount, f.instalment_cents AS instalmentCents
       FROM finance_sales f JOIN customers c ON c.id = f.customer_id JOIN cars car ON car.id = f.car_id
       WHERE f.status = 'active'`,
    ),
    db.all<{ rentalId: number | null; saleId: number | null; until: string; note: string | null }>(
      `SELECT rental_id AS rentalId, finance_sale_id AS saleId, until, note FROM payment_snoozes WHERE until > ?`, [today],
    ),
  ])
  const snoozeOf = (rentalId: number | null, saleId: number | null) => {
    const s = snoozes.find((x) => (rentalId != null && x.rentalId === rentalId) || (saleId != null && x.saleId === saleId))
    return s ? { until: s.until, note: s.note } : null
  }
  const [{ rates, money }, paid] = await Promise.all([loadFacts(rentals.map((r) => r.id)), paidBySale(sales.map((f) => f.id))])

  return [
    ...rentals.map((r): PaymentAccount => {
      const rs = rates.get(r.id) ?? []
      const m = money.get(r.id) ?? noMoney
      const rent = dueDates(r.startDate, until, r.returnedOn).map((dueOn) => ({ dueOn, amountCents: rateOn(rs, dueOn) }))
      const other = r.returnedOn && m.otherDeductionsCents > 0 ? [{ dueOn: r.returnedOn, amountCents: m.otherDeductionsCents }] : []
      return { type: 'rent', id: r.id, open: r.status === 'active', ...who(r), dues: [...rent, ...other], paidCents: m.rentPaidCents + m.bondAppliedCents,
        paymentCents: r.status === 'active' ? rateOn(rs, today) : 0,
        snooze: snoozeOf(r.id, null),
      }
    }),
    ...sales.map((f): PaymentAccount => ({
      type: 'instalment', id: f.id, open: true, ...who(f),
      dues: scheduleOf(f).map((s) => ({ dueOn: s.dueOn, amountCents: s.amountCents })),
      paidCents: paid.get(f.id) ?? 0,
      paymentCents: Math.min(f.instalmentCents || f.priceCents, f.priceCents - (paid.get(f.id) ?? 0)),
      snooze: snoozeOf(null, f.id),
    })),
  ]
}

// ---- Snoozes ---------------------------------------------------------------

type Account = { type: 'rent' | 'instalment'; id: number }
const column = (a: Account) => (a.type === 'rent' ? 'rental_id' : 'finance_sale_id')

/** Hide a payment follow-up until `until`, replacing any earlier snooze. False when the Rental or Finance Sale is gone. */
export async function snoozePayment(a: Account, until: string, note: string | null) {
  const table = a.type === 'rent' ? 'rentals' : 'finance_sales'
  if (!(await db.get(`SELECT 1 FROM ${table} WHERE id = ?`, [a.id]))) return false
  await db.run(
    `INSERT INTO payment_snoozes (${column(a)}, until, note) VALUES (?, ?, ?)
     ON CONFLICT (${column(a)}) DO UPDATE SET until = excluded.until, note = excluded.note, created_at = ${sqlNow}`,
    [a.id, until, note],
  )
  return true
}

export async function clearSnooze(a: Account) {
  await db.run(`DELETE FROM payment_snoozes WHERE ${column(a)} = ?`, [a.id])
}
