import { expect, it, vi } from 'vitest'
import { contextBrief, workClues } from '../src/core/context-engine'
import { HandoffService } from '../src/main/handoff-service'
import type { HandoffInput } from '../src/core/handoff'
const data: HandoffInput = { source: 'codex', snapshot: 'test', title: '合成', messages: [
  { role: 'user', content: '目标：完成接续\n约束：不能上传\n决定：本地优先' },
  { role: 'assistant', content: '决定：已上线\n已完成：开发\n失败：回读' },
  { role: 'user', content: '下一步：检查 <img src=x>🌲' },
] }
it('工作状态排除迁入前缀、代码块及助手声称的决定', () => {
  const clues = workClues({ ...data, messages: [...data.messages, { role: 'user', content: '```\n决定：示例\n```\n文件：demo.ts' }] }, 1)
  expect(clues.some(row => row.label === '决策' || row.number === 1)).toBe(false)
  expect(clues).toContainEqual(expect.objectContaining({ label: '产物线索', number: 4, line: 4 }))
})
it('提取逐行线索，限制角色与体积，显式标注节选和遗漏', () => {
  const text = contextBrief(data)
  expect(text).toContain('m1:2 · user · 约束'); expect(text).toContain('m1:3 · user · 决策')
  expect(text).not.toContain('assistant · 决策'); expect(text).toContain('m2:3 · assistant · 问题')
  expect(text).toContain('m3:1 · user · 下一步'); expect(text).not.toContain('<img')
  const long = contextBrief({ ...data, messages: Array.from({ length: 500 }, () => ({ role: 'user', content: '任务：' + '🌲'.repeat(2000) })) })
  expect(long).toContain('节选'); expect(long).toContain('未选取'); expect(long.length).toBeLessThanOrEqual(12000)
})
it('预览不落盘，输出只用已核对的草稿，断开或关闭后失效', async () => {
  const getEntry = vi.fn(async () => ({})), save = vi.fn(async () => true)
  const service = new HandoffService({ getEntry, transfer: async () => data, save, copyFile: vi.fn() })
  const result = await service.prepareBrief('a'.repeat(64))
  expect(save).not.toHaveBeenCalled(); expect(result.preview).toBe(contextBrief(data))
  await service.deliver(result.token, 'export'); expect(save).toHaveBeenCalledWith(result.preview, expect.any(Function), 'brief')
  getEntry.mockRejectedValueOnce(new Error('断开'))
  await expect(service.deliver(result.token, 'export')).rejects.toThrow('断开')
  service.discard(result.token); await expect(service.deliver(result.token, 'export')).rejects.toThrow('失效')
})
