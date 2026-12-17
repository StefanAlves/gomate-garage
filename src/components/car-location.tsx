import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { carAirtagInputSchema, carTrackerInputSchema } from '~/lib/schemas'
import { SIM_APNS, formatAgo, locationState, mapsUrl, speedKmh } from '~/lib/tracking'
import { getCarLocation, retryCarTrackerSync, updateCarAirtag, updateCarTracker } from '~/server/tracking.functions'
import type { Car } from '~/server/cars.server'
import type { FleetLocations, TraccarOutcome } from '~/server/tracking.server'
import { FormError, useSchemaForm } from './form'
import { FleetMap } from './fleet-map'
import { LocationBadge, REFRESH_MS, SetupTexts, TrackerSetupSteps, TrackingUnavailable, pinFor } from './tracking'

const localTime = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short' })

type TrackedCar = Pick<
  Car,
  'id' | 'plate' | 'trackerImei' | 'trackerPhone' | 'trackerApn' | 'airtagName' | 'airtagSerial' | 'airtagLocation' | 'updatedAt'
>

const carrierOptions = SIM_APNS.map((a) => [a.apn, a.carrier] as const)

/** The car page's Location tab: its tracker details, then where it is. */
export function CarLocationTab({ car }: { car: TrackedCar }) {
  // Kept here: saving reloads the car, which remounts the form.
  const [outcome, setOutcome] = useState<TraccarOutcome | null>(null)
  // Bumped after a save or retry, so the position reloads and picks up a newly linked tracker.
  const [reload, setReload] = useState(0)
  const [airtagSaved, setAirtagSaved] = useState(false)
  const done = (o: TraccarOutcome) => {
    setOutcome(o)
    setReload((n) => n + 1)
  }
  return (
    <div className="stack">
      <TrackerDetails key={car.updatedAt} car={car} outcome={outcome} onDone={done} />
      <CarPosition car={car} reload={reload} />
      <AirtagDetails key={`airtag-${car.updatedAt}`} car={car} saved={airtagSaved} onSaved={() => setAirtagSaved(true)} />
    </div>
  )
}

const syncMessage = { created: 'Saved and added to Traccar.', updated: 'Saved and updated in Traccar.', unchanged: 'Saved. Traccar already has it.' }

/** The tracker's IMEI and SIM number. Saving also adds (or updates) the device in Traccar. */
function TrackerDetails({ car, outcome, onDone }: { car: TrackedCar; outcome: TraccarOutcome | null; onDone: (o: TraccarOutcome) => void }) {
  const router = useRouter()
  const save = useServerFn(updateCarTracker)
  const retry = useServerFn(retryCarTrackerSync)
  const [retrying, setRetrying] = useState(false)
  const { form, formError, onSubmit } = useSchemaForm({
    schema: carTrackerInputSchema,
    defaultValues: { trackerImei: car.trackerImei ?? '', trackerPhone: car.trackerPhone ?? '', trackerApn: car.trackerApn ?? '' },
    submit: (values) => save({ data: { id: car.id, values } }),
    onSuccess: async ({ traccar }) => {
      onDone(traccar)
      await router.invalidate()
    },
  })
  async function onRetry() {
    setRetrying(true)
    try {
      onDone(await retry({ data: { id: car.id } }))
    } catch {
      onDone({ error: "Couldn't reach the app's server. Try again." })
    } finally {
      setRetrying(false)
    }
  }
  return (
    <section className="panel stack">
      <div>
        <h2>GPS tracker</h2>
        <p className="muted small">Saving adds this tracker to Traccar, named after the car's rego, or updates it if Traccar already has that IMEI.</p>
      </div>
      {outcome && ('error' in outcome ? (
        <div className="notice warn row between wrap" role="alert">
          <span>Saved, but couldn't add it to Traccar: {outcome.error}</span>
          <button type="button" className="ghost small" onClick={onRetry} disabled={retrying}>{retrying ? 'Retrying…' : 'Retry'}</button>
        </div>
      ) : (
        <p className="notice" role="status">
          {outcome.sync === null ? 'Saved.'
            : outcome.sync === 'not_configured' ? "Saved. Traccar isn't set up in this app, so add the device there by hand."
            : syncMessage[outcome.sync]}
        </p>
      ))}
      <form className="form form-grid" onSubmit={onSubmit} noValidate>
        <form.AppField name="trackerImei">
          {(f) => <f.TextField label="IMEI" hint="15 digits, on the tracker's label" inputMode="numeric" autoComplete="off" placeholder="e.g. 867530900000001" />}
        </form.AppField>
        <form.AppField name="trackerPhone">
          {(f) => <f.TextField label="SIM phone number" type="tel" autoComplete="off" placeholder="e.g. 0412 345 678" />}
        </form.AppField>
        <form.AppField name="trackerApn">
          {(f) => <f.SelectField label="SIM carrier" hint="sets the APN in the setup texts" options={carrierOptions} emptyLabel="Choose…" />}
        </form.AppField>
        <div className="span-all stack tight">
          <FormError error={formError} />
          <div><form.AppForm><form.SubmitButton label="Save" /></form.AppForm></div>
        </div>
      </form>
    </section>
  )
}

/** The AirTag hidden in the car: a backup to the GPS tracker, found through Find My. */
function AirtagDetails({ car, saved, onSaved }: { car: TrackedCar; saved: boolean; onSaved: () => void }) {
  const router = useRouter()
  const save = useServerFn(updateCarAirtag)
  const { form, formError, onSubmit } = useSchemaForm({
    schema: carAirtagInputSchema,
    defaultValues: { airtagName: car.airtagName ?? '', airtagSerial: car.airtagSerial ?? '', airtagLocation: car.airtagLocation ?? '' },
    submit: (values) => save({ data: { id: car.id, values } }),
    onSuccess: async () => {
      onSaved()
      await router.invalidate()
    },
  })
  return (
    <section className="panel stack">
      <div className="row between wrap">
        <div>
          <h2>AirTag</h2>
          <p className="muted small">For reference only: open Find My to see where it is.</p>
        </div>
        {car.airtagName && <a className="button ghost small" href="https://www.icloud.com/find" target="_blank" rel="noreferrer">Open Find My ↗</a>}
      </div>
      {saved && <p className="notice" role="status">Saved.</p>}
      <form className="form form-grid" onSubmit={onSubmit} noValidate>
        <form.AppField name="airtagName">
          {(f) => <f.TextField label="Name in Find My" autoComplete="off" placeholder={`e.g. ${car.plate} AirTag`} />}
        </form.AppField>
        <form.AppField name="airtagSerial">
          {(f) => <f.TextField label="Serial number" hint="Find My › Items › the AirTag" autoComplete="off" placeholder="e.g. H6XYZ12345AB" />}
        </form.AppField>
        <form.AppField name="airtagLocation">
          {(f) => <f.TextField label="Hidden where" className="span-all" autoComplete="off" placeholder="e.g. under the boot carpet, driver's side" />}
        </form.AppField>
        <div className="span-all stack tight">
          <FormError error={formError} />
          <div><form.AppForm><form.SubmitButton label="Save" /></form.AppForm></div>
        </div>
      </form>
    </section>
  )
}

/**
 * Where the car is. Loaded when the tab opens (not with the page), so a slow
 * or offline tracking server never holds up the rest of the car page.
 */
function CarPosition({ car: { id: carId, plate, trackerImei, trackerPhone, trackerApn }, reload }: { car: TrackedCar; reload: number }) {
  const fetchLocation = useServerFn(getCarLocation)
  const [data, setData] = useState<FleetLocations | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () =>
      fetchLocation({ data: { id: carId } })
        .then((d) => !cancelled && setData(d))
        .catch(() => !cancelled && setData({ status: 'error', message: "Couldn't load the location. Try again in a minute." }))
    void load()
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [carId, reload, fetchLocation])

  if (!data)
    return (
      <section className="panel stack" aria-busy="true">
        <h2>Location</h2>
        <div className="skeleton" />
        <div className="skeleton" />
      </section>
    )
  if (data.status !== 'ok') return <TrackingUnavailable status={data.status} message={data.status === 'error' ? data.message : undefined} />

  const now = new Date(data.checkedAt)
  const car = data.cars[0]
  const tracker = car?.tracker
  if (!car || !tracker)
    return (
      <section className="panel stack">
        <h2>Location</h2>
        <p className="muted">No tracker is linked to this car. To add one:</p>
        <TrackerSetupSteps plate={plate} imei={trackerImei} phone={trackerPhone} apn={trackerApn} server={data.trackerServer} autoAdd />
      </section>
    )

  const p = tracker.position
  const pin = pinFor(car, now)
  return (
    <section className="panel stack">
      <div className="row between wrap">
        <h2>Location</h2>
        <LocationBadge state={locationState(p, now)} />
      </div>
      {pin ? <FleetMap pins={[pin]} height={360} /> : (
        <>
          <p className="muted">The tracker is in Traccar but hasn't sent a GPS position yet. To finish setting it up:</p>
          <TrackerSetupSteps plate={plate} imei={trackerImei} phone={trackerPhone} apn={trackerApn} server={data.trackerServer} autoAdd />
        </>
      )}
      <dl className="dl">
        <dt>Tracker</dt>
        <dd>
          {tracker.device.name} <span className="muted small">({tracker.device.uniqueId}, {tracker.device.status})</span>
        </dd>
        {p && (
          <>
            <dt>Last position</dt>
            <dd>
              {formatAgo(p.fixTime, now)}{' '}
              {/* Rendered in the browser only (fetched after load), so local time is safe here. */}
              <span className="muted small">({localTime.format(new Date(p.fixTime))})</span>
            </dd>
            {p.address && (
              <>
                <dt>Address</dt>
                <dd>{p.address}</dd>
              </>
            )}
            <dt>Coordinates</dt>
            <dd>
              <a href={mapsUrl(p)} target="_blank" rel="noreferrer">
                {p.latitude.toFixed(5)}, {p.longitude.toFixed(5)} ↗
              </a>
            </dd>
            <dt>Speed</dt>
            <dd>{speedKmh(p)} km/h</dd>
            {p.attributes.ignition != null && (
              <>
                <dt>Ignition</dt>
                <dd>{p.attributes.ignition ? 'On' : 'Off'}</dd>
              </>
            )}
            {p.attributes.power != null && (
              <>
                <dt>Car battery</dt>
                <dd>{p.attributes.power.toFixed(1)} V</dd>
              </>
            )}
            {p.attributes.batteryLevel != null && (
              <>
                <dt>Tracker battery</dt>
                <dd>{Math.round(p.attributes.batteryLevel)}%</dd>
              </>
            )}
          </>
        )}
      </dl>
      {pin && trackerPhone && (
        <details>
          <summary className="small">Setup texts</summary>
          <SetupTexts phone={trackerPhone} apn={trackerApn} server={data.trackerServer} />
        </details>
      )}
      <p className="muted small">Updates every 30 seconds while this tab is open.</p>
    </section>
  )
}
