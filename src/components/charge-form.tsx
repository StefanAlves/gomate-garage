import { useRef } from 'react'
import { chargeInputSchema, type ChargeKind, type ChargeValues } from '~/lib/schemas'
import { centsToInput, chargeStatusLabel, labelOptions } from '~/lib/format'
import type { Charge } from '~/server/charges.server'
import { FormError, useSchemaForm, type Result } from './form'

export type PickerOptions = {
  cars: { id: number; plate: string; name: string; holderId: number | null }[]
  customers: { id: number; name: string; phone: string }[]
}

const statusOptions = labelOptions(chargeStatusLabel)
const idStr = (id: number | null | undefined) => (id == null ? '' : String(id))

/** Add / edit a fine or toll. Picking a car that is rented or under finance fills in that customer. */
export function ChargeForm({
  kind,
  options,
  initial,
  carId,
  holderOn,
  today,
  onSubmit,
  onSuccess,
  onCancel,
}: {
  kind: ChargeKind
  options: PickerOptions
  initial?: Charge
  /** The car page's vehicle; the vehicle field is hidden. */
  carId?: number
  /**
   * Who had `carId` on a day. A new charge's customer follows the offence /
   * travel date until staff pick one themselves.
   */
  holderOn?: (date: string) => number | null
  today: string
  onSubmit: (values: ChargeValues) => Promise<Result<{ id: number }>>
  onSuccess: () => void | Promise<void>
  onCancel: () => void
}) {
  const startDate = initial?.incurredOn ?? today
  const holderId = carId == null ? null : holderOn ? holderOn(startDate) : options.cars.find((c) => c.id === carId)?.holderId
  // The customer last filled in from the date; a different value means staff chose it.
  const suggested = useRef(idStr(holderId))
  const { form, formError, onSubmit: handle } = useSchemaForm({
    schema: chargeInputSchema,
    defaultValues: {
      kind: kind as string,
      incurredOn: startDate,
      dueOn: initial?.dueOn ?? '',
      carId: idStr(initial ? initial.carId : carId),
      customerId: idStr(initial ? initial.customerId : holderId),
      offenceType: initial?.offenceType ?? '',
      noticeNumber: initial?.noticeNumber ?? '',
      amount: centsToInput(initial?.amountCents ?? null),
      paymentReference: initial?.paymentReference ?? '',
      status: (initial?.status ?? 'not_paid') as string,
      note: initial?.note ?? '',
    },
    submit: onSubmit,
    onSuccess,
  })
  const fine = kind === 'fine'
  const carOptions = options.cars.map((c) => [String(c.id), `${c.plate} · ${c.name}`] as const)
  const customerOptions = options.customers.map((c) => [String(c.id), `${c.name} · ${c.phone}`] as const)

  return (
    <form className="form form-grid" onSubmit={handle} noValidate>
      <form.AppField
        name="incurredOn"
        listeners={{
          onChange: ({ value }) => {
            if (initial || !holderOn || !value) return
            if (form.getFieldValue('customerId') !== suggested.current) return
            suggested.current = idStr(holderOn(value))
            form.setFieldValue('customerId', suggested.current)
          },
        }}
      >{(f) => <f.TextField label={fine ? 'Offence date' : 'Travel date'} type="date" required />}</form.AppField>
      <form.AppField name="dueOn">{(f) => <f.TextField label="Due date" type="date" />}</form.AppField>
      {carId == null && <form.AppField
        name="carId"
        listeners={{
          onChange: ({ value }) => {
            const holder = options.cars.find((c) => String(c.id) === value)?.holderId
            if (holder != null && !form.getFieldValue('customerId')) form.setFieldValue('customerId', String(holder))
          },
        }}
      >
        {(f) => <f.SelectField label="Vehicle (rego)" options={carOptions} emptyLabel="Unknown vehicle" />}
      </form.AppField>}
      <form.AppField name="customerId">{(f) => <f.SelectField label="Customer" className={carId == null ? undefined : 'span-all'} options={customerOptions} emptyLabel="Unknown" />}</form.AppField>
      {fine && (
        <form.AppField name="offenceType">{(f) => <f.TextField label="Offence type" className="span-all" placeholder="e.g. Exceed speed limit" />}</form.AppField>
      )}
      <form.AppField name="noticeNumber">{(f) => <f.TextField label="Notice number" autoComplete="off" />}</form.AppField>
      <form.AppField name="amount">
        {(f) => <f.TextField label="Amount owed ($)" type="number" inputMode="decimal" min={0} step="0.01" placeholder="0.00" />}
      </form.AppField>
      <form.AppField name="paymentReference">{(f) => <f.TextField label="Payment reference" hint="optional" autoComplete="off" />}</form.AppField>
      <form.AppField name="status">{(f) => <f.SelectField label="Status" options={statusOptions} emptyLabel={null} />}</form.AppField>
      <form.AppField name="note">{(f) => <f.TextField label="Note" hint="optional" className="span-all" />}</form.AppField>
      <div className="span-all stack tight">
        <FormError error={formError} />
        <div className="row">
          <form.AppForm><form.SubmitButton label="Save" /></form.AppForm>
          <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </form>
  )
}
