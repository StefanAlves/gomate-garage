import { createServerFn } from '@tanstack/react-start'
import { getCookie, getRequestIP } from '@tanstack/react-start/server'
import { notFound } from '@tanstack/react-router'
import { z } from 'zod'
import { fieldErrors, idSchema, rentalDocumentUploadSchema, signContractSchema } from '~/lib/schemas'
import { garageToday } from '~/lib/period'
import { SESSION_COOKIE, staffForSession } from './auth.server'
import * as contracts from './contracts.server'

// Contract RPCs (SPECs/rental-contracts.md). Signing needs the signed-in staff
// member, who signs for the garage. Same conventions as garage.functions.ts.

type Result<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> }

async function currentStaff() {
  const staff = await staffForSession(getCookie(SESSION_COOKIE))
  if (!staff) throw new Response('Sign in required', { status: 401 })
  return staff
}

const signFailure: Record<contracts.SignFailure, string> = {
  not_found: 'That contract no longer exists.',
  not_draft: 'This contract has already been signed.',
  rental_closed: 'This rental was cancelled or has ended, so its contract can no longer be signed.',
  customer_incomplete: "The customer's details are incomplete. Add them on the customer's page, then sign.",
  method_required: 'Choose how the money due on collection was paid.',
  car_not_available: 'The car is no longer Ready, so the rental cannot start. Set it back to Ready first.',
  not_image: 'That file is not a JPEG, PNG or WebP image',
}

function signResult(out: contracts.SignOutcome): Result<{ rentalId: number }> {
  if (out.ok) return { ok: true, value: { rentalId: out.rentalId } }
  if (out.reason === 'not_found') throw notFound()
  const field = out.reason === 'method_required' ? 'method' : out.reason === 'not_image' ? 'file' : 'form'
  return { ok: false, errors: { [field]: signFailure[out.reason] } }
}

export const getContract = createServerFn({ method: 'GET' })
  .validator(z.object({ rentalId: z.coerce.number().int().positive(), contractId: z.coerce.number().int().positive() }))
  .handler(async ({ data }) => {
    const staff = await currentStaff()
    const page = await contracts.contractView(data.contractId, { staffName: staff.name, today: garageToday() })
    if (!page || page.summary.rentalId !== data.rentalId) throw notFound()
    return page
  })

const pngBytes = (dataUrl: string) => new Uint8Array(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'))

export const signContract = createServerFn({ method: 'POST' })
  .validator(signContractSchema)
  .handler(async ({ data }) => {
    const staff = await currentStaff()
    const out = await contracts.signContract(data.contractId, {
      signatures: {
        initials: {
          payment: pngBytes(data.initials.payment),
          late_payment: pngBytes(data.initials.late_payment),
          insurance: pngBytes(data.initials.insurance),
          return: pngBytes(data.initials.return),
        },
        customerSignature: pngBytes(data.customerSignature),
        staffSignature: pngBytes(data.staffSignature),
      },
      method: data.method,
      staffId: staff.id,
      // On Vercel the client's address comes in X-Forwarded-For, set by Vercel's proxy.
      ip: getRequestIP({ xForwardedFor: !!process.env.VERCEL }) ?? null,
      now: new Date(),
    })
    return signResult(out)
  })

const formData = (input: unknown) => {
  if (!(input instanceof FormData)) throw new Error('Expected form data')
  return Object.fromEntries(input) as Record<string, unknown>
}

/**
 * Multipart upload of a photo of a paper Contract: with `contractId`, marks
 * that Contract signed on paper; without it, files the paper contract of a
 * Rental from before Contracts.
 */
export const uploadRentalPaper = createServerFn({ method: 'POST' })
  .validator(formData)
  .handler(async ({ data }): Promise<Result<{ rentalId: number }>> => {
    const parsed = rentalDocumentUploadSchema.safeParse(data)
    if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error) }
    const { rentalId, contractId, method, file } = parsed.data
    const scan = { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name || null }
    const notImage = { ok: false as const, errors: { file: 'That file is not a JPEG, PNG or WebP image' } }
    if (contractId == null) {
      const id = await contracts.uploadPaperContract(rentalId, scan)
      if (id === 'not_found') throw notFound()
      return id == null ? notImage : { ok: true, value: { rentalId } }
    }
    const staff = await currentStaff()
    const page = await contracts.contractView(contractId, { staffName: staff.name, today: garageToday() })
    if (!page || page.summary.rentalId !== rentalId) throw notFound()
    return signResult(await contracts.markSignedOnPaper(contractId, { scan, method, staffId: staff.id, now: new Date() }))
  })

export const cancelPendingRental = createServerFn({ method: 'POST' })
  .validator(idSchema)
  .handler(async ({ data }): Promise<Result<null>> => {
    switch (await contracts.cancelPendingRental(data.id, new Date())) {
      case 'not_found':
        throw notFound()
      case 'not_pending':
        return { ok: false, errors: { form: 'Only a rental waiting for its contract can be cancelled.' } }
      case 'ok':
        return { ok: true, value: null }
    }
  })
