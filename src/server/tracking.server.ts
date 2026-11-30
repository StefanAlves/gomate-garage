import '@tanstack/react-start/server-only'
import type { CarPurpose, CarStatus } from '~/lib/schemas'
import { GT06_PORT, matchTrackers, type CarTracker, type TrackerDevice, type TrackerPosition, type TrackerServer } from '~/lib/tracking'
import { db } from './db.server'
import { getCar } from './cars.server'

// GPS tracking through a Traccar server (https://www.traccar.org). The trackers
// report to Traccar; the app reads their latest positions from Traccar's REST
// API on each request. The only writes are adding / updating a car's tracker
// device when staff save its IMEI (the Traccar user needs device rights).
//
// Settings: TRACCAR_URL plus either TRACCAR_TOKEN (an API token made under the
// Traccar user's settings) or TRACCAR_EMAIL + TRACCAR_PASSWORD. With none set,
// the tracking pages say tracking isn't set up instead of failing.

export interface TraccarConfig {
  url: string
  authorization: string
}

export function traccarConfig(env: NodeJS.ProcessEnv = process.env): TraccarConfig | null {
  const url = env.TRACCAR_URL?.trim().replace(/\/+$/, '')
  if (!url) return null
  if (env.TRACCAR_TOKEN) return { url, authorization: `Bearer ${env.TRACCAR_TOKEN}` }
  if (env.TRACCAR_EMAIL && env.TRACCAR_PASSWORD)
    return { url, authorization: `Basic ${Buffer.from(`${env.TRACCAR_EMAIL}:${env.TRACCAR_PASSWORD}`).toString('base64')}` }
  return null
}

/**
 * Where trackers report, for the setup steps the app shows: TRACCAR_URL's host
 * on the GT06 port, unless TRACCAR_DEVICE_HOST / TRACCAR_DEVICE_PORT say otherwise.
 */
export function trackerServer(env: NodeJS.ProcessEnv = process.env): TrackerServer | null {
  let host = env.TRACCAR_DEVICE_HOST?.trim()
  if (!host && env.TRACCAR_URL) {
    try {
      host = new URL(env.TRACCAR_URL.trim()).hostname
    } catch {
      host = undefined
    }
  }
  if (!host) return null
  return { host, port: Number(env.TRACCAR_DEVICE_PORT) || GT06_PORT }
}

/** A Traccar problem worded for staff (the page shows the message). */
export class TrackingError extends Error {}

const TIMEOUT_MS = 8000

async function traccarRequest<T>(
  config: TraccarConfig, path: string, fetchImpl: typeof fetch, write?: { method: 'POST' | 'PUT'; body: unknown },
): Promise<T> {
  let res: Response
  try {
    res = await fetchImpl(`${config.url}${path}`, {
      method: write?.method ?? 'GET',
      headers: {
        Authorization: config.authorization, Accept: 'application/json',
        ...(write && { 'Content-Type': 'application/json' }),
      },
      body: write && JSON.stringify(write.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new TrackingError("Couldn't reach the tracking server. Check TRACCAR_URL, or try again in a minute.")
  }
  if (res.status === 401)
    throw new TrackingError('The tracking server refused the login. Check TRACCAR_TOKEN (or TRACCAR_EMAIL and TRACCAR_PASSWORD).')
  if (!res.ok) {
    // Traccar explains refused writes in a plain-text body, e.g. "Manager access required" or "Device limit reached".
    const reason = write ? (await res.text().catch(() => '')).split('\n')[0]!.replace(/^\w+(\.\w+)*Exception: /, '').trim().slice(0, 200) : ''
    if (res.status === 403) throw new TrackingError(`The tracking server didn't allow this${reason ? `: ${reason}` : ''}. Check the Traccar user can add and edit devices.`)
    throw new TrackingError(reason ? `The tracking server said: ${reason}` : `The tracking server answered ${res.status} for ${path}.`)
  }
  return (await res.json()) as T
}

const getJson = <T>(config: TraccarConfig, path: string, fetchImpl: typeof fetch) => traccarRequest<T>(config, path, fetchImpl)

/** What saving a car's tracker did in Traccar. */
export type TrackerSync = 'created' | 'updated' | 'unchanged' | 'not_configured'

/**
 * Makes sure Traccar has a device for this tracker, named after the car's rego
 * and carrying its SIM number. Finds it by IMEI first, so a device someone
 * added by hand is updated rather than duplicated. Never deletes anything.
 */
export async function syncTrackerDevice(
  tracker: { plate: string; imei: string; phone: string | null },
  { env = process.env, fetchImpl = fetch }: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<TrackerSync> {
  const config = traccarConfig(env)
  if (!config) return 'not_configured'
  const found = await traccarRequest<(Record<string, unknown> & { id: number; uniqueId: string; name: string; phone?: string | null })[]>(
    config, `/api/devices?uniqueId=${encodeURIComponent(tracker.imei)}`, fetchImpl,
  )
  const existing = found.find((d) => d.uniqueId === tracker.imei)
  if (!existing) {
    await traccarRequest(config, '/api/devices', fetchImpl, {
      method: 'POST', body: { name: tracker.plate, uniqueId: tracker.imei, phone: tracker.phone },
    })
    return 'created'
  }
  if (existing.name === tracker.plate && (existing.phone || null) === tracker.phone) return 'unchanged'
  // PUT replaces the whole device, so send back everything Traccar gave us.
  await traccarRequest(config, `/api/devices/${existing.id}`, fetchImpl, {
    method: 'PUT', body: { ...existing, name: tracker.plate, phone: tracker.phone },
  })
  return 'updated'
}

/** Every tracker the Traccar user can see, and each one's latest position. */
export async function fetchTrackers(config: TraccarConfig, fetchImpl: typeof fetch = fetch) {
  const [devices, positions] = await Promise.all([
    getJson<TrackerDevice[]>(config, '/api/devices', fetchImpl),
    getJson<TrackerPosition[]>(config, '/api/positions', fetchImpl),
  ])
  return {
    devices: devices.map(({ id, name, uniqueId, status, lastUpdate, positionId }) => ({ id, name, uniqueId, status, lastUpdate, positionId })),
    positions: positions.map(({ id, deviceId, latitude, longitude, speed, course, fixTime, address, attributes }) => ({
      id, deviceId, latitude, longitude, speed, course, fixTime, address: address ?? null,
      attributes: {
        ignition: attributes?.ignition, motion: attributes?.motion,
        batteryLevel: attributes?.batteryLevel, power: attributes?.power,
        totalDistance: attributes?.totalDistance,
      },
    })),
  }
}

export interface TrackedCar {
  id: number
  plate: string
  make: string
  model: string
  year: number | null
  purpose: CarPurpose
  status: CarStatus
  customerId: number | null
  customerName: string | null
  trackerImei: string | null
  trackerPhone: string | null
}

export type CarLocation = TrackedCar & { tracker: CarTracker | null }

export type FleetLocations =
  | { status: 'not_configured' }
  | { status: 'error'; message: string }
  | { status: 'ok'; checkedAt: string; cars: CarLocation[]; unmatched: TrackerDevice[]; trackerServer: TrackerServer | null }

/** Every car, with the customer it's out with (active rental or finance sale). */
export function trackedCars() {
  return db.all<TrackedCar>(
    `SELECT car.id, car.plate, car.make, car.model, car.year, car.purpose, car.status,
            car.tracker_imei AS trackerImei, car.tracker_phone AS trackerPhone,
            cu.id AS customerId,
            CASE WHEN cu.id IS NULL THEN NULL ELSE trim(cu.first_name || ' ' || coalesce(cu.last_name, '')) END AS customerName
     FROM cars car
     LEFT JOIN rentals r ON r.car_id = car.id AND r.status = 'active'
     LEFT JOIN finance_sales f ON f.car_id = car.id AND f.status = 'active'
     LEFT JOIN customers cu ON cu.id = coalesce(r.customer_id, f.customer_id)
     ORDER BY car.plate`,
  )
}

/** Cars with their tracker's latest position. `carId` narrows it to one car. */
export async function fleetLocations(
  { carId, now = new Date(), env = process.env, fetchImpl = fetch }:
    { carId?: number; now?: Date; env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<FleetLocations> {
  const config = traccarConfig(env)
  if (!config) return { status: 'not_configured' }
  // Every car, even for one car's lookup: a tracker is only "unmatched" if no car fits it.
  const [cars, trackers] = await Promise.all([
    trackedCars(),
    fetchTrackers(config, fetchImpl).catch((err: unknown) => {
      if (err instanceof TrackingError) return err
      throw err
    }),
  ])
  if (trackers instanceof TrackingError) return { status: 'error', message: trackers.message }
  const { byCar, unmatched } = matchTrackers(cars, trackers.devices, trackers.positions)
  return {
    status: 'ok',
    checkedAt: now.toISOString(),
    cars: cars.filter((c) => carId == null || c.id === carId).map((c) => ({ ...c, tracker: byCar.get(c.id) ?? null })),
    unmatched,
    trackerServer: trackerServer(env),
  }
}

/** What happened in Traccar after a save: nothing to do (no IMEI), a sync outcome, or why it failed. */
export type TraccarOutcome = { sync: TrackerSync | null } | { error: string }

/** Pushes the car's saved tracker to Traccar; a Traccar problem comes back as a message, not a failure. */
export async function pushCarTracker(
  carId: number, options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<TraccarOutcome> {
  const car = await getCar(carId)
  if (!car) throw new Error(`No car ${carId}`)
  if (!car.trackerImei) return { sync: null }
  try {
    return { sync: await syncTrackerDevice({ plate: car.plate, imei: car.trackerImei, phone: car.trackerPhone }, options) }
  } catch (err) {
    if (err instanceof TrackingError) return { error: err.message }
    throw err
  }
}
