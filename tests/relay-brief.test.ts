import { expect, it } from 'vitest'
import { relayBrief } from '../src/core/relay-brief'

it('本地摘录有起点、来源、角色、预算，助手说法不能冒充决定', () => {
  const text = relayBrief('codex', 'snapshot', 10, [
    { role: 'user', content: '决定：用青色' }, { role: 'assistant', content: '决定：已发布' },
    { role: 'user', content: '待办：检查' }, ...Array.from({ length: 25 }, () => ({ role: 'assistant' as const, content: '🌲'.repeat(2000) })),
  ])
  expect(text).toMatch(/Codex.*snapshot/)
  expect(text).toContain('m11 · user · 决策线索')
  expect(text).toContain('m13 · user · 待办线索')
  expect(text).not.toContain('assistant · 决策线索')
  expect(text).toContain('m38 · assistant')
  expect(text).toContain('省略'); expect(text).not.toContain('�')
  expect(text.length).toBeLessThan(9000)
})
