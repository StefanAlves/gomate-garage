import { AU_STATES, customerInputSchema, type DocumentKind, type CustomerValues } from '~/lib/schemas'
import { FormError, FormSection, useSchemaForm, type Result } from './form'

const stateOptions = AU_STATES.map((s) => [s, s] as const)

/** Stored customer → raw form values. */
function toFormValues(v: Partial<CustomerValues> = {}) {
  return {
    firstName: v.firstName ?? '',
    lastName: v.lastName ?? '',
    company: v.company ?? '',
    taxId: v.taxId ?? '',
    email: v.email ?? '',
    phone: v.phone ?? '',
    landline: v.landline ?? '',
    street: v.street ?? '',
    suburb: v.suburb ?? '',
    state: v.state ?? '',
    postcode: v.postcode ?? '',
    newsletterOptIn: v.newsletterOptIn ?? false,
    marketingOptIn: v.marketingOptIn ?? false,
    preferredContact: [...(v.preferredContact ?? [])] as string[],
    tags: v.tags?.join(', ') ?? '',
    licenceNumber: v.licenceNumber ?? '',
    licenceExpiry: v.licenceExpiry ?? '',
    licenceCardNumber: v.licenceCardNumber ?? '',
    passportNumber: v.passportNumber ?? '',
    dateOfBirth: v.dateOfBirth ?? '',
    notes: v.notes ?? '',
  }
}

/**
 * Customer form. `compact` shows only personal + contact details (the
 * quick "new customer" flow); the full form is the Contact tab.
 */
export function CustomerForm({
  initial,
  compact = false,
  submitLabel,
  onSubmit,
  onSuccess,
  documentSlots,
  children,
}: {
  initial?: Partial<CustomerValues>
  compact?: boolean
  submitLabel: string
  onSubmit: (values: CustomerValues) => Promise<Result<{ id: number }>>
  onSuccess: (value: { id: number }) => void | Promise<void>
  /** Photo uploads for the given document kinds, shown beside their numbers (saved customers only). */
  documentSlots?: (kinds: DocumentKind[]) => React.ReactNode
  children?: React.ReactNode
}) {
  const { form, formError, onSubmit: handle } = useSchemaForm({
    schema: customerInputSchema,
    defaultValues: toFormValues(initial),
    submit: onSubmit,
    onSuccess,
  })

  return (
    <form className="stack form" onSubmit={handle} noValidate>
      <FormSection title="Personal details">
        <form.AppField name="firstName">{(f) => <f.TextField label="First name" required autoComplete="off" placeholder="e.g. John" />}</form.AppField>
        <form.AppField name="lastName">{(f) => <f.TextField label="Last name" autoComplete="off" placeholder="e.g. Smith" />}</form.AppField>
        {!compact && (
          <form.AppField name="dateOfBirth">{(f) => <f.TextField label="Date of birth" type="date" hint="needed for rental contracts" />}</form.AppField>
        )}
      </FormSection>

      <FormSection title="Contact details">
        <form.AppField name="email">{(f) => <f.TextField label="Email" type="email" hint="optional" className="span-all" placeholder="e.g. john@example.com" />}</form.AppField>
        <form.AppField name="phone">{(f) => <f.TextField label="Mobile" type="tel" required placeholder="e.g. 0412 345 678" />}</form.AppField>
      </FormSection>

      {!compact && (
        <>
          <FormSection title="Address">
            <form.AppField name="street">{(f) => <f.TextField label="Street address" className="span-all" placeholder="e.g. 123 Main St" />}</form.AppField>
            <form.AppField name="suburb">{(f) => <f.TextField label="Suburb" placeholder="e.g. Richmond" />}</form.AppField>
            <form.AppField name="state">{(f) => <f.SelectField label="State" options={stateOptions} />}</form.AppField>
            <form.AppField name="postcode">{(f) => <f.TextField label="Postcode" inputMode="numeric" maxLength={4} placeholder="e.g. 3121" />}</form.AppField>
          </FormSection>

          <FormSection title="Documents" description={documentSlots && 'Photos are saved as soon as they are picked. JPEG, PNG or WebP, up to 10 MB.'}>
            <fieldset className="form-subsection span-all">
              <legend>Driver's licence</legend>
              <div className="form-grid">
                <form.AppField name="licenceNumber">{(f) => <f.TextField label="Licence number" autoComplete="off" />}</form.AppField>
                <form.AppField name="licenceCardNumber">{(f) => <f.TextField label="Card number" autoComplete="off" />}</form.AppField>
                <form.AppField name="licenceExpiry">{(f) => <f.TextField label="Expiry" type="date" />}</form.AppField>
              </div>
              {documentSlots?.(['licence_front', 'licence_back'])}
            </fieldset>
            <fieldset className="form-subsection span-all">
              <legend>Passport</legend>
              <div className="form-grid">
                <form.AppField name="passportNumber">{(f) => <f.TextField label="Passport number" hint="if no Australian licence" autoComplete="off" />}</form.AppField>
              </div>
              {documentSlots?.(['passport'])}
            </fieldset>
          </FormSection>

          <FormSection title="Notes">
            <form.AppField name="notes">{(f) => <f.TextareaField label="Notes" hint="internal only" className="span-all" />}</form.AppField>
          </FormSection>
        </>
      )}

      <FormError error={formError} />
      <div className="row wrap between">
        <form.AppForm><form.SubmitButton label={submitLabel} /></form.AppForm>
        {children}
      </div>
    </form>
  )
}
