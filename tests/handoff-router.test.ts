import { expect, it } from 'vitest'
import { handoffRoutes, nativeOutcome } from '../src/core/handoff-router'
const original = { available: true, app: 'Codex' }
it('已有会话优先，文件保底，不把已经连接的来源冒充原生目标', () => {
  const targets = [{ id: 'newmax' as const, name: 'NewMax', implemented: true, available: true }, { id: 'cindy' as const, name: 'Cindy', available: false }]
  expect(handoffRoutes({ original, targets, hasRelay: true, shareWorkspace: '/work' }, { relay: true, native: true, share: true, file: true }).map(r => r.id)).toEqual(['relay', 'native', 'share', 'file'])
  expect(handoffRoutes({ original, targets: [targets[1]] }, { relay: true, native: true, share: true, file: true }).map(r => r.id)).toEqual(['pair', 'file'])
  expect(handoffRoutes({ original, targets, hasRelay: true }, { relay: false, native: false, share: false, file: false })).toEqual([])
})
it('系统请求、正式窗口确认和已创建未打开互相独立', () => {
  expect(nativeOutcome({ app: 'Codex', opened: true })).toBe('open-requested')
  expect(nativeOutcome({ app: 'NewMax', opened: true })).toBe('selected')
  expect(nativeOutcome({ app: 'NewMax', opened: false })).toBe('not-opened')
})
