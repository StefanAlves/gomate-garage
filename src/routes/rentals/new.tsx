import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useStore } from '@tanstack/react-form'
import { newRentalSearchSchema, startRentalInputSchema } from '~/lib/schemas'
import { centsToInput, fuelLevelLabel, labelOptions } from '~/lib/format'
import { startRental, startRentalOptions } from '~/server/rentals.functions'
import { FormError, FormSection, useSchemaForm } from '~/components/form'

export const Route = createFileRoute('/rentals/new')({
  validateSearch: newRentalSearchSchema,
  loader: () => startRentalOptions(),
  head: () => ({ meta: [{ title: 'Start rental · Garage' }] }),
  component: StartRental,
})

const fuelOptions = labelOptions(fuelLevelLabel)

function StartRental() {
  const search = Route.useSearch()
  const { cars, customers, today } = Route.useLoaderData()
  const navigate = useNavigate()
  const start = useServerFn(startRental)
  const preselected = cars.find((c) => c.id === search.car)

  const { form, formError, onSubmit } = useSchemaForm({
    schema: startRentalInputSchema,
    defaultValues: {
      carId: preselected ? String(preselected.id) : '',
      customerMode: 'existing',
      customerId: search.customer ? String(search.customer) : '',
      firstName: '',
      lastName: '',
      phone: '',
      startDate: today,
      weeklyRent: centsToInput(preselected?.weeklyRateCents ?? null),
      bond: '',
      pickupTime: '',
      pickupOdometerKm: preselected?.mileageKm != null ? String(preselected.mileageKm) : '',
      fuelLevel: 'full',
      keysCount: '1',
      accessories: '',
      excess: '2500',
      notes: '',
    },
    submit: (values) => start({ data: values }),
    onSuccess: ({ id }) => navigate({ to: '/rentals/$rentalId', params: { rentalId: String(id) } }),
  })
  const mode = useStore(form.store, (s) => s.values.customerMode)
  const customerId = useStore(form.store, (s) => s.values.customerId)
  const chosen = customers.find((c) => String(c.id) === customerId)

  const carOptions = cars.map((c) => [String(c.id), `${c.plate} · ${c.name}`] as const)
  const customerOptions = customers.map((c) => [String(c.id), `${c.name} · ${c.phone}`] as const)

  return (
    <div className="panel stack">
      <Link to="/fleet/rentals" className="muted small">← Rentals</Link>
      <h1>Start rental</h1>
      {search.car !== undefined && !preselected && (
        <p className="notice warn">That car isn't a Ready rental car, so it can't be rented right now. Pick another one.</p>
      )}
      <form className="form stack" onSubmit={onSubmit} noValidate>
        <FormSection title="Car">
          <form.AppField
            name="carId"
            listeners={{
              onChange: ({ value }) => {
                // Prefill the rent from the car's weekly rate until staff type their own.
                const car = cars.find((c) => String(c.id) === value)
                if (car?.weeklyRateCents != null && !form.getFieldMeta('weeklyRent')?.isDirty)
                  form.setFieldValue('weeklyRent', centsToInput(car.weeklyRateCents), { dontUpdateMeta: true })
                // …and the odometer from the car's latest reading.
                if (car?.mileageKm != null && !form.getFieldMeta('pickupOdometerKm')?.isDirty)
                  form.setFieldValue('pickupOdometerKm', String(car.mileageKm), { dontUpdateMeta: true })
              },
            }}
          >
            {(f) => (
              <f.SelectField label="Rental car" options={carOptions} required className="span-all"
                emptyLabel={cars.length ? 'Select a Ready rental car…' : 'No rental cars are Ready'} />
            )}
          </form.AppField>
        </FormSection>

        <FormSection title="Customer">
          <form.AppField name="customerMode">
            {(f) => <f.SelectField label="Customer" emptyLabel={null}
              options={[['existing', 'Existing customer'], ['new', 'New customer (walk-in)']]} />}
          </form.AppField>
          {mode === 'existing' ? (
            <form.AppField name="customerId">
              {(f) => <f.SelectField label="Choose customer" options={customerOptions} emptyLabel="Select a customer…" required />}
            </form.AppField>
          ) : (
            <>
              <form.AppField name="firstName">{(f) => <f.TextField label="First name" required />}</form.AppField>
              <form.AppField name="lastName">{(f) => <f.TextField label="Last name" hint="optional" />}</form.AppField>
              <form.AppField name="phone">{(f) => <f.TextField label="Mobile" type="tel" required />}</form.AppField>
            </>
          )}
          {mode === 'new' && (
            <p className="notice warn span-all small">
              The contract also needs their address, date of birth, licence number and expiry. Add them on the customer's
              page before signing.
            </p>
          )}
          {mode === 'existing' && chosen && chosen.missing.length > 0 && (
            <p className="notice warn span-all small">
              Before {chosen.name} can sign the contract, add their {listWords(chosen.missing)}{' '}
              on <Link to="/customers/$customerId" params={{ customerId: String(chosen.id) }}>their page</Link>.
            </p>
          )}
          {mode === 'existing' && chosen && !chosen.hasLicence && (
            <p className="notice warn span-all small">
              No licence photo on file for {chosen.name}.{' '}
              <Link to="/customers/$customerId" params={{ customerId: String(chosen.id) }}>Upload it on their page</Link>.
            </p>
          )}
        </FormSection>

        <FormSection title="Rent and bond"
          description="Rent is paid weekly in advance. The bond and first week are recorded when the customer signs the contract.">
          <form.AppField name="startDate">{(f) => <f.TextField label="Start date" type="date" required />}</form.AppField>
          <form.AppField name="weeklyRent">
            {(f) => <f.TextField label="Weekly rent ($)" type="number" inputMode="decimal" min={0} step="0.01" required />}
          </form.AppField>
          <form.AppField name="bond">
            {(f) => <f.TextField label="Bond received ($)" type="number" inputMode="decimal" min={0} step="0.01" placeholder="0" />}
          </form.AppField>
          <form.AppField name="excess">
            {(f) => <f.TextField label="Total excess ($)" hint="standard + any additional" type="number" inputMode="decimal" min={0} step="0.01" required />}
          </form.AppField>
          <form.AppField name="notes">{(f) => <f.TextareaField label="Notes" hint="optional" className="span-all" />}</form.AppField>
        </FormSection>

        <FormSection title="Handover" description="Printed on the contract.">
          <form.AppField name="pickupTime">{(f) => <f.TextField label="Pickup time" type="time" required />}</form.AppField>
          <form.AppField name="pickupOdometerKm">
            {(f) => <f.TextField label="Odometer at pickup (km)" type="number" inputMode="numeric" min={0} required />}
          </form.AppField>
          <form.AppField name="fuelLevel">{(f) => <f.SelectField label="Fuel level" options={fuelOptions} emptyLabel={null} />}</form.AppField>
          <form.AppField name="keysCount">
            {(f) => <f.TextField label="Keys provided" type="number" inputMode="numeric" min={0} required />}
          </form.AppField>
          <form.AppField name="accessories">
            {(f) => <f.TextField label="Accessories" hint="optional" placeholder="e.g. Phone holder, child seat" className="span-all" />}
          </form.AppField>
        </FormSection>

        <FormError error={formError} />
        <div className="row">
          <form.AppForm><form.SubmitButton label="Create rental and contract" /></form.AppForm>
          <Link to="/fleet/rentals" className="button ghost">Cancel</Link>
        </div>
      </form>
    </div>
  )
}

/** "address, date of birth and licence number". */
function listWords(items: string[]) {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}
