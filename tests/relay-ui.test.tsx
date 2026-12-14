// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SourceActions } from '../src/renderer/src/components/SourceActions'
import type { StaitheAPI } from '../src/core/types'
import type { SourceContent } from '../src/core/sources'
const id = 'a'.repeat(64)
const content: SourceContent = { session: { id, title: '当前', source: 'codex', updatedAt: '', tags: [], demo: false, messages: [{ role: 'user', content: '你好' }] }, warnings: [] }
const item = { ref: 'ref', app: 'NewMax', title: '原会话', workspace: '/work', available: true }
const plan = { ...item, token: 'token', count: 1, peerCount: 0, sample: '<img src=x>', peerSample: '' }
const api = { inspect: vi.fn(), listRelay: vi.fn(), previewRelay: vi.fn(), openRelay: vi.fn(), exportRelay: vi.fn(), confirmRelay: vi.fn(), unlinkRelay: vi.fn() }
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  api.inspect.mockResolvedValue({ original: { available: true, app: 'Codex' }, targets: [], hasRelay: true })
  api.listRelay.mockResolvedValue([item]); api.previewRelay.mockResolvedValue(plan); api.exportRelay.mockResolvedValue(true)
  api.openRelay.mockResolvedValue({ app: 'NewMax', status: 'requested' }); api.confirmRelay.mockResolvedValue(undefined)
  window.staithe = { sourceActions: api } as unknown as StaitheAPI
})
afterEach(() => { cleanup(); vi.clearAllMocks() })
async function show() {
  render(<SourceActions entryId={id} content={content} />)
  fireEvent.click(screen.getByRole('button', { name: '更多会话操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '关联会话' }))
  fireEvent.click(await screen.findByRole('button', { name: /NewMax.*原会话/ }))
  await screen.findByText('<img src=x>')
  expect(document.querySelector('img[src=x]')).toBeNull()
}
it('预览不打开也不发送，用户先保存再手动确认', async () => {
  await show()
  expect(api.openRelay).not.toHaveBeenCalled()
  expect(screen.queryByText('确认对方已收到')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '保存 1 条新增' }))
  const confirm = await screen.findByRole('button', { name: '确认对方已收到' })
  expect(api.confirmRelay).not.toHaveBeenCalled()
  fireEvent.click(confirm)
  await waitFor(() => expect(api.confirmRelay).toHaveBeenCalledWith(id, 'token'))
})
it('重新进入面板时确认保存过的旧范围，而非当前预览的所有消息', async () => {
  api.previewRelay.mockResolvedValueOnce({ ...plan, count: 3, pending: { token: 'old', count: 1 } })
  await show()
  fireEvent.click(screen.getByRole('button', { name: '确认对方已收到' }))
  await waitFor(() => expect(api.confirmRelay).toHaveBeenCalledWith(id, 'old'))
})
it('双端新增不开放直接定位，解绑需要二次确认', async () => {
  api.previewRelay.mockResolvedValueOnce({ ...plan, peerCount: 1, peerSample: '另一条' })
  await show(); expect(screen.getByText('另一条')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '打开 NewMax 会话' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '解除关联' }))
  expect(api.unlinkRelay).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '确认解除' }))
  await waitFor(() => expect(api.unlinkRelay).toHaveBeenCalledWith(id, 'ref'))
})
