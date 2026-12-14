import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { include: ['verification/model-turn.contract.ts'], testTimeout: 55000 } })
