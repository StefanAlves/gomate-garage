import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { z } from 'zod'
import { getContract } from '~/server/contracts.functions'
import { ContractDocument } from '~/components/contract-document'
import { ContractBadge } from '~/components/rental-contracts'

// One Contract as A4 print-ready HTML (SPECs/rental-contracts.md). Saving or
// sharing a PDF goes through the browser's print dialog; nothing is made on
// the server.

const paramsSchema = z.object({ rentalId: z.coerce.number().int().positive(), contractId: z.coerce.number().int().positive() })

export const Route = createFileRoute('/rentals/$rentalId_/contracts/$contractId')({
  loader: async ({ params }) => {
    const parsed = paramsSchema.safeParse(params)
    if (!parsed.success) throw notFound()
    return getContract({ data: parsed.data })
  },
  head: ({ loaderData }) => ({ meta: [{ title: `Agreement ${loaderData?.view.number ?? ''} · Garage` }] }),
  component: ContractPage,
})

function ContractPage() {
  const { summary, view, images, signedOn, rentalStatus, missing } = Route.useLoaderData()
  const rentalId = String(summary.rentalId)
  const canSign = summary.status === 'draft' && missing.length === 0 && (rentalStatus === 'pending' || rentalStatus === 'active')
  return (
    <div className="stack">
      <div className="contract-toolbar stack tight">
        <Link to="/rentals/$rentalId" params={{ rentalId }} className="muted small">← Rental</Link>
        <div className="row wrap">
          <h1>Agreement {view.number}</h1>
          <ContractBadge status={summary.status} />
          {summary.signedOnPaper && <span className="badge muted">Signed on paper</span>}
        </div>
        {summary.status === 'draft' && (
          <p className="notice warn small">
            Not signed yet. This draft shows the current details of the customer, car and rental.
            {missing.length > 0 && <> Add the customer's {missing.join(', ')} before signing.</>}
          </p>
        )}
        {summary.status === 'superseded' && (
          <p className="notice small">A later signed contract on this rental replaces this one. It is kept for the record.</p>
        )}
        <div className="row wrap">
          <button type="button" onClick={() => window.print()}>Print / Save as PDF</button>
          {canSign && (
            <Link to="/rentals/$rentalId/contracts/$contractId/sign" params={{ rentalId, contractId: String(summary.id) }} className="button ghost">
              Sign on this device
            </Link>
          )}
          {summary.scanId && (
            <a href={`/api/rental-documents/${summary.scanId}`} target="_blank" rel="noreferrer" className="button ghost">Photo of signed paper</a>
          )}
        </div>
        <p className="muted small">
          To send it to the customer from a phone: Print / Save as PDF, then use Share in the print preview (e.g. WhatsApp).
        </p>
      </div>
      <ContractDocument view={view} images={images} signedOn={signedOn} />
    </div>
  )
}
