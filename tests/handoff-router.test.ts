import { expect, it } from 'vitest'
import { handoffRoutes, nativeOutcome, targetRoutes } from '../src/core/handoff-router'

it('按目标选择：多分支保留每条入口，优先关联，配对不等于授权，不可用原生目标不出现', () => {
  const targets = [{ id: 'newmax' as const, name: 'NewMax', available: true }, { id: 'codex' as const, name: 'Codex', available: false }]
  const related = ['a', 'b'].map(ref => ({ ref, app: 'NewMax', title: ref, available: true }))
  const choices = targetRoutes(targets, related, ['claude-code'], 'codex', true)
  expect(choices.slice(0, 2).map(item => item.ref)).toEqual(['a', 'b'])
  expect(choices.some(item => item.target === 'newmax' && item.route === 'native')).toBe(false)
  expect(choices.some(item => item.target === 'codex')).toBe(false)
  expect(choices.find(item => item.target === 'claude-code')?.detail).toContain('需授权')
  expect(targetRoutes(targets, [], [], 'codex', false).map(item => item.target)).toEqual(['newmax'])
})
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
