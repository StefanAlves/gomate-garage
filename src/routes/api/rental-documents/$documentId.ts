import { createFileRoute } from '@tanstack/react-router'
import { readRentalDocument } from '~/server/contracts.server'

// Serves one Contract signature, initial or paper-contract photo. Private like
// the customer ID photos: staff only (see start.ts), never cached by shared caches.
export const Route = createFileRoute('/api/rental-documents/$documentId')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const id = Number(params.documentId)
        const doc = Number.isInteger(id) && id > 0 ? await readRentalDocument(id) : null
        if (!doc) return new Response('Not found', { status: 404 })
        return new Response(new Uint8Array(doc.body), {
          headers: {
            'Content-Type': doc.mimeType,
            'Content-Disposition': 'inline',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      },
    },
  },
})
