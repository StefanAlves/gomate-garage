import { centsToInput, formatMoney, labelOptions, methodLabel } from '~/lib/format'
import { rentPaymentInputSchema, type RentPaymentValues } from '~/lib/schemas'
import { FormError, useSchemaForm, type Result } from './form'

const methodOptions = labelOptions(methodLabel)

/**
 * Records a Rent or Finance Sale payment: date, amount, method, notes. Used on
 * the Rental and Finance Sale pages (the calendar has its own one-tap version).
 */
export function PaymentForm<T>({ today, suggestedCents, maxCents, submit, onDone, onCancel }: {
  today: string
  /** Pre-filled amount; blank when null or 0. */
  suggestedCents: number | null
  /** Shown as a hint; the server enforces it. */
  maxCents?: number
  submit: (values: RentPaymentValues) => Promise<Result<T>>
  onDone: (value: T) => void | Promise<void>
  onCancel: () => void
}) {
  const { form, formError, onSubmit } = useSchemaForm({
    schema: rentPaymentInputSchema,
    defaultValues: { paidOn: today, amount: centsToInput(suggestedCents || null), method: 'bank_transfer', notes: '' },
    submit,
    onSuccess: onDone,
  })
  return (
    <form className="form form-grid" onSubmit={onSubmit} noValidate>
      <form.AppField name="paidOn">{(f) => <f.TextField label="Date" type="date" required />}</form.AppField>
      <form.AppField name="amount">
        {(f) => (
          <f.TextField
            label="Amount ($)" hint={maxCents != null ? `max ${formatMoney(maxCents)}` : undefined}
            type="number" inputMode="decimal" min={0} step="0.01" required
          />
        )}
      </form.AppField>
      <form.AppField name="method">{(f) => <f.SelectField label="Method" options={methodOptions} emptyLabel="—" />}</form.AppField>
      <form.AppField name="notes">{(f) => <f.TextField label="Notes" hint="optional" />}</form.AppField>
      <div className="span-all stack tight">
        <FormError error={formError} />
        <div className="row tight">
          <form.AppForm><form.SubmitButton label="Record payment" /></form.AppForm>
          <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </form>
  )
}
