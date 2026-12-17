import { Link, createFileRoute, notFound, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { type ContractInitial, type PaymentMethod } from '~/lib/schemas'
import { labelOptions, methodLabel } from '~/lib/format'
import { getContract, signContract } from '~/server/contracts.functions'
import { ContractDocument } from '~/components/contract-document'
import { FieldShell, FormError } from '~/components/form'
import { SignaturePad, type SignaturePadHandle } from '~/components/signature-pad'

// Signing in person on a staff device (SPECs/rental-contracts.md): the
// Customer reads the Contract, initials the four key clauses and signs; then
// the staff member takes the device back, picks how the money was paid and
// signs for the garage. Full screen, so nothing else on the page is in reach.

const paramsSchema = z.object({ rentalId: z.coerce.number().int().positive(), contractId: z.coerce.number().int().positive() })

export const Route = createFileRoute('/rentals/$rentalId_/contracts/$contractId_/sign')({
  loader: async ({ params }) => {
    const parsed = paramsSchema.safeParse(params)
    if (!parsed.success) throw notFound()
    return getContract({ data: parsed.data })
  },
  head: ({ loaderData }) => ({ meta: [{ title: `Sign agreement ${loaderData?.view.number ?? ''} · Garage` }] }),
  component: SigningView,
})

const INITIALS: [ContractInitial, string, string][] = [
  ['payment', 'Payment', 'Rent is paid weekly in advance (clause 6).'],
  ['late_payment', 'Late payment', 'Fees, interest and suspension if payment is overdue (clause 7).'],
  ['insurance', 'Insurance & excess', 'The excess per incident and what insurance does not cover (clause 10).'],
  ['return', 'Return', 'Return on time, with a full tank, all keys and accessories (clause 12).'],
]
const methodOptions = labelOptions(methodLabel)

type Step = 'read' | 'customer' | 'staff'

function SigningView() {
  const { summary, view, images, missing, rentalStatus } = Route.useLoaderData()
  const navigate = useNavigate()
  const router = useRouter()
  const sign = useServerFn(signContract)
  const rentalId = String(summary.rentalId)
  const first = summary.kind === 'start'

  const [step, setStep] = useState<Step>('read')
  const pads = useRef<Partial<Record<ContractInitial | 'customer' | 'staff', SignaturePadHandle | null>>>({})
  const [filled, setFilled] = useState<Record<string, boolean>>({})
  const [method, setMethod] = useState<PaymentMethod | ''>('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  // Drawings are read when leaving the customer's step, since that step unmounts.
  const [customerInk, setCustomerInk] = useState<{ initials: Record<ContractInitial, string>; signature: string } | null>(null)

  // Each step starts at the top, so the customer sees its heading first.
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => scroller.current?.scrollTo({ top: 0 }), [step])

  const track = (key: string) => (signed: boolean) => setFilled((f) => ({ ...f, [key]: signed }))
  const customerDone = INITIALS.every(([k]) => filled[k]) && filled.customer

  const close = (
    <Link to="/rentals/$rentalId" params={{ rentalId }} className="button ghost small">Close</Link>
  )

  if (summary.status !== 'draft' || missing.length > 0 || (rentalStatus !== 'pending' && rentalStatus !== 'active')) {
    return (
      <div className="signing-view">
        <div className="signing-inner stack">
          <p className="notice warn">
            {summary.status !== 'draft'
              ? 'This contract has already been signed.'
              : missing.length > 0
                ? `Add the customer's ${missing.join(', ')} before signing.`
                : 'This rental was cancelled or has ended.'}
          </p>
          <div>{close}</div>
        </div>
      </div>
    )
  }

  async function submit() {
    const staffSignature = pads.current.staff?.toPng()
    const next: Record<string, string> = {}
    if (first && !method) next.method = 'Choose how the bond and first week were paid'
    if (!staffSignature) next.staff = 'Sign for the garage'
    if (Object.keys(next).length) return setErrors(next)
    setBusy(true)
    setErrors({})
    try {
      const res = await sign({
        data: {
          contractId: summary.id,
          initials: customerInk!.initials,
          customerSignature: customerInk!.signature,
          staffSignature: staffSignature!,
          method: method || null,
        },
      })
      if (!res.ok) return setErrors(res.errors)
      await router.invalidate()
      await navigate({ to: '/rentals/$rentalId', params: { rentalId } })
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : 'Signing failed. Try again.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="signing-view" ref={scroller}>
      <div className="signing-bar row between">
        <strong>Agreement {view.number} · {view.hirer.name}</strong>
        {close}
      </div>

      {step === 'read' && (
        <div className="signing-inner stack">
          <p className="notice">Please read the agreement. You'll initial four clauses and sign at the end.</p>
          <ContractDocument view={view} images={images} signedOn={null} />
          <button type="button" className="signing-next" onClick={() => setStep('customer')}>I have read it. Continue</button>
        </div>
      )}

      {step === 'customer' && (
        <div className="signing-inner stack">
          <h1>Hirer: {view.hirer.name}</h1>
          <p className="muted">Initial each box to confirm you've read and agree to that part.</p>
          <div className="signing-initials">
            {INITIALS.map(([key, label, about]) => (
              <div key={key} className="stack tight">
                <SignaturePad ref={(h) => { pads.current[key] = h }} label={`${label}: initial`} height={110} onChange={track(key)} />
                <span className="muted small">{about}</span>
              </div>
            ))}
          </div>
          <p>I confirm that I have read and understood the terms of this Car Rental Agreement.</p>
          <SignaturePad ref={(h) => { pads.current.customer = h }} label="Hirer signature" height={180} onChange={track('customer')} />
          <div className="row wrap">
            <button type="button" className="ghost" onClick={() => setStep('read')}>Back to the agreement</button>
            <button type="button" className="signing-next" disabled={!customerDone} onClick={() => {
              const p = pads.current
              setCustomerInk({
                initials: {
                  payment: p.payment!.toPng()!, late_payment: p.late_payment!.toPng()!,
                  insurance: p.insurance!.toPng()!, return: p.return!.toPng()!,
                },
                signature: p.customer!.toPng()!,
              })
              setStep('staff')
            }}>
              Done. Hand back to staff
            </button>
          </div>
          {!customerDone && <p className="muted small">All four initials and the signature are needed.</p>}
        </div>
      )}

      {step === 'staff' && (
        <div className="signing-inner stack">
          <h1>Lessor / Owner: {view.lessor.staffName}</h1>
          {first && (
            <FieldShell label={`${view.payment.dueOnCollection} due on collection, paid by`} error={errors.method}>
              <select value={method} onChange={(e) => setMethod(e.currentTarget.value as PaymentMethod | '')}>
                <option value="">Choose…</option>
                {methodOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </FieldShell>
          )}
          <SignaturePad ref={(h) => { pads.current.staff = h }} label="Your signature" height={180} />
          {errors.staff && <p className="urgent small" role="alert">{errors.staff}</p>}
          <FormError error={errors.form} />
          <p className="muted small">
            {first
              ? 'Signing records the bond and first week, starts the rental and marks the car Rented.'
              : 'Signing replaces the earlier contract, which stays on record as Superseded.'}
          </p>
          <div className="row wrap">
            <button type="button" className="ghost" onClick={() => { setCustomerInk(null); setStep('customer') }}>
              Customer signs again
            </button>
            <button type="button" className="signing-next" disabled={busy} onClick={submit}>
              {busy ? 'Signing…' : first ? 'Sign and start rental' : 'Sign contract'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
