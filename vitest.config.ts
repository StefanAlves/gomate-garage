import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from 'vitest/config'

// Tests run server modules directly against an in-memory SQLite database.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'node',
    // Uploaded files (signatures, scans) go to a scratch folder, never data/uploads.
    env: { DATABASE_PATH: ':memory:', UPLOADS_PATH: join(tmpdir(), `garage-test-uploads-${process.pid}`) },
    include: ['src/**/*.test.ts'],
  },
})
