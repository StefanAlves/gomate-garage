import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { Button } from 'react-aria-components/Button'
import { rentalDocumentUploadSchema, type PaymentMethod, type RentalStatus } from '~/lib/schemas'
import { contractStatusLabel, formatDate, labelOptions, methodLabel } from '~/lib/format'
import { cancelPendingRental, uploadRentalPaper } from '~/server/contracts.functions'
import type { ContractSummary, RentalDocument } from '~/server/contracts.server'
import { FieldShell, FormError } from './form'

// The Contracts section of a Rental page (SPECs/rental-contracts.md): the
// current Contract, any draft awaiting signature, and Superseded ones, with
// Sign, Mark as signed on paper, Print / Share and Cancel.

const methodOptions = labelOptions(methodLabel)
const ACCEPT = 'image/jpeg,image/png,image/webp'

export function ContractBadge({ status }: { status: ContractSummary['status'] }) {
  return <span className={`badge contract-${status}`}>{contractStatusLabel[status]}</span>
}

export function ContractsSection({ rentalId, status, contracts, paper, missing }: {
  rentalId: number
  status: RentalStatus
  contracts: ContractSummary[]
  paper: RentalDocument[]
  missing: string[]
}) {
  const [paperFor, setPaperFor] = useState<ContractSummary | 'older' | null>(null)
  const draft = contracts.find((c) => c.status === 'draft')
  const open = status === 'pending' || status === 'active'
  const signable = draft && open

  return (
    <section className="panel stack" aria-labelledby="contracts-heading">
      <div className="row wrap between">
        <h2 id="contracts-heading">Contracts</h2>
        {status === 'pending' && <CancelPending rentalId={rentalId} />}
      </div>

      {signable && (
        <div className="notice warn stack tight">
          <strong>
            {draft.kind === 'start'
              ? 'Waiting for the contract to be signed. The rental starts, and the bond and first week are recorded, when it is.'
              : 'The new rent needs a signed contract. The new rent applies from its date either way.'}
          </strong>
          {missing.length > 0 && <span className="small">Before signing, add the customer's {missing.join(', ')}.</span>}
          <div className="row wrap">
            {missing.length === 0 && (
              <Link to="/rentals/$rentalId/contracts/$contractId/sign" className="button"
                params={{ rentalId: String(rentalId), contractId: String(draft.id) }}>
                Sign on this device
              </Link>
            )}
            <Link to="/rentals/$rentalId/contracts/$contractId" className="button ghost"
              params={{ rentalId: String(rentalId), contractId: String(draft.id) }}>
              View / print
            </Link>
            {missing.length === 0 && (
              <button type="button" className="ghost" onClick={() => setPaperFor(draft)}>Mark as signed on paper</button>
            )}
          </div>
        </div>
      )}

      {paperFor && (
        <PaperForm
          rentalId={rentalId}
          contract={paperFor === 'older' ? null : paperFor}
          onDone={() => setPaperFor(null)}
          onCancel={() => setPaperFor(null)}
        />
      )}

      {contracts.length === 0 && paper.length === 0 && (
        <p className="muted small">This rental started before contracts were made in the app.</p>
      )}

      {contracts.length > 0 && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>No.</th><th>Status</th><th className="hide-narrow">Rent from</th><th>Signed</th><th /></tr>
            </thead>
            <tbody>
              {contracts.map((c) => (
                <tr key={c.id}>
                  <td className="strong">{c.number}</td>
                  <td><ContractBadge status={c.status} /></td>
                  <td className="hide-narrow">{formatDate(c.rentFrom)}</td>
                  <td className="small">
                    {c.signedAt
                      ? <>{formatDate(c.signedAt)}{c.signedOnPaper ? ' on paper' : ''}{c.signedByName && <span className="muted"> · {c.signedByName}</span>}</>
                      : '—'}
                  </td>
                  <td className="row tight end">
                    <Link to="/rentals/$rentalId/contracts/$contractId" params={{ rentalId: String(rentalId), contractId: String(c.id) }}>
                      View
                    </Link>
                    {c.scanId && <a href={`/api/rental-documents/${c.scanId}`} target="_blank" rel="noreferrer">Scan</a>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {paper.length > 0 && (
        <ul className="stack tight small">
          {paper.map((d) => (
            <li key={d.id}>
              <a href={`/api/rental-documents/${d.id}`} target="_blank" rel="noreferrer">Paper contract</a>
              <span className="muted"> · added {formatDate(d.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}

      {contracts.length === 0 && status !== 'pending' && !paperFor && (
        <div>
          <button type="button" className="ghost" onClick={() => setPaperFor('older')}>Upload paper contract</button>
        </div>
      )}
    </section>
  )
}

/** A photo of a signed paper Contract: completes `contract`, or (null) files the paperwork of an older Rental. */
function PaperForm({ rentalId, contract, onDone, onCancel }: {
  rentalId: number
  contract: ContractSummary | null
  onDone: () => void
  onCancel: () => void
}) {
  const router = useRouter()
  const upload = useServerFn(uploadRentalPaper)
  const [file, setFile] = useState<File | null>(null)
  const [method, setMethod] = useState<PaymentMethod | ''>('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const first = contract?.kind === 'start'

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const checked = rentalDocumentUploadSchema.safeParse({ rentalId, contractId: contract?.id ?? '', method, file })
    if (!checked.success) return setErrors({ file: checked.error.issues[0]?.message ?? 'Choose a photo' })
    if (first && !method) return setErrors({ method: 'Choose how the money due on collection was paid' })
    setBusy(true)
    setErrors({})
    try {
      const body = new FormData()
      body.set('rentalId', String(rentalId))
      if (contract) body.set('contractId', String(contract.id))
      if (method) body.set('method', method)
      body.set('file', file!)
      const res = await upload({ data: body })
      if (!res.ok) return setErrors(res.errors)
      await router.invalidate()
      onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel stack form" onSubmit={submit} noValidate>
      <h3>{contract ? `Contract ${contract.number} signed on paper` : 'Upload paper contract'}</h3>
      <p className="muted small">
        {contract
          ? 'Take a clear photo of every signed page (one photo, or a scan). Saving completes the contract the same way as signing on the device.'
          : 'A photo or scan of the contract signed for this rental before contracts were made in the app.'}
      </p>
      <FieldShell label="Photo of the signed contract" error={errors.file}>
        <input type="file" accept={ACCEPT} capture="environment" onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)} />
      </FieldShell>
      {first && (
        <FieldShell label="Bond and first week paid by" error={errors.method}>
          <select value={method} onChange={(e) => setMethod(e.currentTarget.value as PaymentMethod | '')}>
            <option value="">Choose…</option>
            {methodOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </FieldShell>
      )}
      <FormError error={errors.form} />
      <div className="row">
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : contract ? 'Mark as signed' : 'Upload'}</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

/** Two-step, like DeleteButton, so no browser confirm() is needed. */
function CancelPending({ rentalId }: { rentalId: number }) {
  const router = useRouter()
  const navigate = useNavigate()
  const cancel = useServerFn(cancelPendingRental)
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  if (!armed) return <Button className="ghost danger" onPress={() => setArmed(true)}>Cancel rental</Button>
  return (
    <span className="row wrap">
      <span className="small">Cancel this rental and free the car?</span>
      <Button className="danger" isDisabled={busy} onPress={async () => {
        setBusy(true)
        try {
          const res = await cancel({ data: { id: rentalId } })
          if (!res.ok) return setError(Object.values(res.errors)[0])
          await router.invalidate()
          await navigate({ to: '/rentals/$rentalId', params: { rentalId: String(rentalId) } })
        } finally {
          setBusy(false)
          setArmed(false)
        }
      }}>
        {busy ? 'Cancelling…' : 'Yes, cancel'}
      </Button>
      <Button className="ghost" onPress={() => setArmed(false)}>Keep it</Button>
      {error && <span className="urgent small" role="alert">{error}</span>}
    </span>
  )
}
