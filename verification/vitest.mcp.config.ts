import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { include: ['verification/mcp-clients.contract.ts'], testTimeout: 35000 } })
