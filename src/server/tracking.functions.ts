import { notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { idSchema, updateCarTrackerSchema } from '~/lib/schemas'
import { updateCarTracker as saveCarTracker } from './cars.server'
import { isUniqueViolation } from './db.server'
import { fleetLocations, pushCarTracker, type TraccarOutcome } from './tracking.server'

type Result<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> }

// GPS tracking RPCs. Positions live in Traccar; only each car's tracker details are stored here.

/** Every car and its tracker's latest position, for the fleet map. */
export const getFleetLocations = createServerFn({ method: 'GET' }).handler(() => fleetLocations())

/** One car's tracker, for the car page's Location tab. */
export const getCarLocation = createServerFn({ method: 'GET' })
  .validator(idSchema)
  .handler(({ data }) => fleetLocations({ carId: data.id }))

/** The car's tracker IMEI and SIM number (Location tab). Saved here, then added to / updated in Traccar. */
export const updateCarTracker = createServerFn({ method: 'POST' })
  .validator(updateCarTrackerSchema)
  .handler(async ({ data }): Promise<Result<{ id: number; traccar: TraccarOutcome }>> => {
    try {
      if (!await saveCarTracker(data.id, data.values)) throw notFound()
    } catch (err) {
      if (isUniqueViolation(err, 'cars.tracker_imei'))
        return { ok: false, errors: { trackerImei: 'This IMEI is already on another car. Clear it there first.' } }
      throw err
    }
    return { ok: true, value: { id: data.id, traccar: await pushCarTracker(data.id) } }
  })

/** Tries the Traccar step again after it failed. */
export const retryCarTrackerSync = createServerFn({ method: 'POST' })
  .validator(idSchema)
  .handler(({ data }) => pushCarTracker(data.id))
