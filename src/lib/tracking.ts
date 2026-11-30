// GPS tracking: the parts of Traccar's data the app uses, and how trackers are
// linked to cars. Pure functions, shared by the server and the pages.
//
// A tracker belongs to the car whose saved IMEI is the tracker's identifier in
// Traccar. Failing that, to the car whose plate is the tracker's name (or
// identifier); case, spaces and dashes don't matter for plates.

/** A tracker as Traccar's GET /api/devices returns it (fields the app uses). */
export interface TrackerDevice {
  id: number
  name: string
  uniqueId: string
  status: 'online' | 'offline' | 'unknown'
  lastUpdate: string | null
  positionId: number | null
}

/** A tracker's latest fix, from Traccar's GET /api/positions. Speed is in knots. */
export interface TrackerPosition {
  id: number
  deviceId: number
  latitude: number
  longitude: number
  speed: number
  course: number
  fixTime: string
  address: string | null
  attributes: {
    ignition?: boolean
    motion?: boolean
    /** Tracker's own backup battery, percent (battery-powered trackers). */
    batteryLevel?: number
    /** Car battery voltage (hardwired trackers such as the Jimi VL110C). */
    power?: number
    totalDistance?: number
  }
}

export interface CarTracker {
  device: TrackerDevice
  position: TrackerPosition | null
}

export const normalizePlate = (plate: string) => plate.toUpperCase().replace(/[\s-]/g, '')

/** Links trackers to cars by IMEI, then plate. Trackers that match no car come back in `unmatched`. */
export function matchTrackers(
  cars: readonly { id: number; plate: string; trackerImei?: string | null }[],
  devices: readonly TrackerDevice[],
  positions: readonly TrackerPosition[],
) {
  const carByImei = new Map(cars.filter((c) => c.trackerImei).map((c) => [c.trackerImei!, c.id]))
  const carByPlate = new Map(cars.map((c) => [normalizePlate(c.plate), c.id]))
  const positionByDevice = new Map(positions.map((p) => [p.deviceId, p]))
  const byCar = new Map<number, CarTracker>()
  const unmatched: TrackerDevice[] = []
  for (const device of devices) {
    const carId = carByImei.get(device.uniqueId.trim())
      ?? carByPlate.get(normalizePlate(device.name)) ?? carByPlate.get(normalizePlate(device.uniqueId))
    if (carId == null || byCar.has(carId)) unmatched.push(device)
    else byCar.set(carId, { device, position: positionByDevice.get(device.id) ?? null })
  }
  return { byCar, unmatched }
}

export type LocationState = 'moving' | 'parked' | 'stale' | 'no_fix'

/** A fix older than this is shown as "last seen", not as where the car is now. */
export const STALE_AFTER_MS = 60 * 60 * 1000
const KMH_PER_KNOT = 1.852
const MOVING_KMH = 5

export const speedKmh = (p: TrackerPosition) => Math.round(p.speed * KMH_PER_KNOT)

export function locationState(position: TrackerPosition | null, now: Date): LocationState {
  if (!position) return 'no_fix'
  if (now.getTime() - new Date(position.fixTime).getTime() > STALE_AFTER_MS) return 'stale'
  return speedKmh(position) >= MOVING_KMH ? 'moving' : 'parked'
}

export const locationStateLabel: Record<LocationState, string> = {
  moving: 'Moving',
  parked: 'Parked',
  stale: 'Last seen',
  no_fix: 'No location yet',
}

export function formatAgo(iso: string, now: Date) {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  return `${days} ${days === 1 ? 'day' : 'days'} ago`
}

export const mapsUrl = (p: Pick<TrackerPosition, 'latitude' | 'longitude'>) =>
  `https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`

// ── Setting up a tracker ──

/** Where trackers send their positions (not the web address staff open). */
export interface TrackerServer {
  host: string
  port: number
}

/** Traccar's GT06 port: Jimi IoT VL110C and other Concox trackers. */
export const GT06_PORT = 5023

/** Common Australian SIM APNs, for the setup texts. Picking the carrier stores its APN. */
export const SIM_APNS = [
  { carrier: 'Telstra (also Boost)', apn: 'telstra.internet' },
  { carrier: 'Optus', apn: 'yesinternet' },
  { carrier: 'Vodafone', apn: 'live.vodafone.com' },
] as const

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

export const SIM_APN_VALUES = SIM_APNS.map((a) => a.apn) as [string, ...string[]]

/** A link that opens the phone's (or Mac's) messages app with `body` typed to `phone`. `?&` works on both iOS and Android. */
export const smsLink = (phone: string, body?: string) =>
  `sms:${phone.replace(/[^\d+]/g, '')}${body ? `?&body=${encodeURIComponent(body)}` : ''}`

/** The texts that point a GT06-style tracker (e.g. VL110C) at Traccar. SERVER,0 takes an IP, SERVER,1 a domain. */
export function trackerSmsCommands({ host, port }: TrackerServer, apn = '<APN>') {
  return [`APN,${apn}#`, `SERVER,${IPV4.test(host) ? 0 : 1},${host},${port},0#`]
}
