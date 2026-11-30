import '@tanstack/react-start/server-only'
import { calendarTasks, type CalendarCar, type CalendarTask } from '~/lib/calendar'
import type { Reading } from '~/lib/maintenance'
import { db } from './db.server'
import { dueFor, type CarRow, type OdometerReading, type Service } from './maintenance.server'

// The car work calendar (SPECs/calendar.md): rego, service and transmission
// dues for every Car not yet Sold, worked out from existing data.

type Row = Omit<CalendarCar, 'serviceDue' | 'readings'> & Pick<CarRow, 'km' | 'months' | 'createdOn'>

/** Every task, by date. Three queries for all cars rather than per car. */
export async function allTasks(today: string): Promise<CalendarTask[]> {
  const [cars, readings, services] = await Promise.all([
    db.all<Row>(
      `SELECT car.id, car.plate, (coalesce(car.year || ' ', '') || car.make || ' ' || car.model) AS name, car.purpose, car.status,
         car.rego_expiry AS regoExpiry, car.next_service_date AS nextServiceDate,
         car.next_transmission_date AS nextTransmissionDate, car.next_transmission_km AS nextTransmissionKm,
         car.service_interval_km AS km, car.service_interval_months AS months, substr(car.created_at, 1, 10) AS createdOn,
         r.id AS rentalId, (c.first_name || coalesce(' ' || c.last_name, '')) AS renterName, c.phone AS renterPhone
       FROM cars car
       LEFT JOIN rentals r ON r.car_id = car.id AND r.status = 'active'
       LEFT JOIN customers c ON c.id = r.customer_id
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
  ])
  const byCar = <T extends { carId: number }>(rows: T[], carId: number) => rows.filter((r) => r.carId === carId)

  return calendarTasks(
    cars.map(({ km, months, createdOn, ...car }): CalendarCar => {
      const carReadings = byCar(readings, car.id)
      return {
        ...car,
        readings: carReadings.map((r): Reading => ({ readOn: r.readOn, km: r.km })),
        serviceDue: car.purpose === 'rental'
          ? dueFor({ purpose: car.purpose, km, months, createdOn }, carReadings, byCar(services, car.id), today)
          : null,
      }
    }),
    today,
  )
}
