import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { include: ['verification/relay.contract.ts'], testTimeout: 90000 } })
