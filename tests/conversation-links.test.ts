import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConversationLinks, sessionKey } from '../src/main/conversation-links'
import { HandoffService } from '../src/main/handoff-service'
import { registerHandoffIpc } from '../src/main/handoff-ipc'
import type { SourceTransfer } from '../src/main/source-transfer'

const a = sessionKey('newmax', '/test/秘密.db', 'a'), b = sessionKey('codex', '/test/b.jsonl', 'b'), c = sessionKey('newmax', '/test/秘密.db', 'c')
const old = [{ role: 'user' as const, content: '旧问题🌲' }, { role: 'assistant' as const, content: '旧回答' }]
const extra = [{ role: 'user' as const, content: '新问题' }, { role: 'assistant' as const, content: '新回答\n  ' }]
const source: SourceTransfer = { source: 'newmax', sessionKey: a, title: '私密标题', snapshot: '私密快照', messages: old }
const current: SourceTransfer = { ...source, title: '目标', source: 'codex', sessionKey: b, messages: [...old, ...extra] }
let root: string, store: ConversationLinks, file: string
const receipt = randomUUID()
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pinekin-links-')); file = join(root, 'conversation-links.json'); store = new ConversationLinks(root)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
it('多跳接续与并发分支共享对话 ID，重启重试不重复，不保存原文或位置', async () => {
  const [id, fork] = await Promise.all([store.record(source, 'codex', b, receipt), store.record(source, 'codex', sessionKey('codex', '/fork', 'b'), randomUUID())])
  expect(id).toBe(fork)
  expect(await store.record(current, 'newmax', c, randomUUID())).toBe(id)
  const restored = new ConversationLinks(root)
  expect(await restored.record(source, 'codex', b, receipt)).toBe(id)
  expect(await restored.incoming(b)).toMatchObject({ conversationId: id, from: 'newmax', count: 2 })
  expect(await restored.incoming(sessionKey('codex', '/another/b.jsonl', 'b'))).toBeUndefined()
  expect(await restored.incoming(a)).toBeUndefined()
  const raw = await readFile(file, 'utf8')
  expect(JSON.parse(raw).links).toHaveLength(3)
  expect(raw).not.toMatch(/旧问题|新回答|私密|秘密|jsonl/)
  await expect(store.record(current, 'newmax', a, randomUUID())).rejects.toThrow('冲突')
  await expect(store.record(source, 'codex', c, receipt)).rejects.toThrow('冲突')
  await expect(store.record({ ...source, messages: extra }, 'codex', b, receipt)).rejects.toThrow('冲突')
  expect(await readFile(file, 'utf8')).toBe(raw)
})
it('只导出迁移后的新轮次，重复读取不推进；改写、调序、缩短或未关联时拒绝', async () => {
  await store.record(source, 'codex', b, receipt)
  for (const messages of [old.slice(1), [...old].reverse(), [...extra, ...old], [{ ...old[0], role: 'assistant' as const }, old[1]]]) {
    await expect(store.delta({ ...current, messages })).rejects.toThrow('历史')
  }
  await expect(store.delta({ ...current, messages: old })).rejects.toThrow('没有新增')
  expect((await store.delta(current)).messages).toEqual(extra)
  expect((await store.delta(current)).messages).toEqual(extra)
  await store.remove('newmax', receipt)
  expect(await store.incoming(b)).toBeDefined()
  await store.remove('codex', receipt)
  await expect(store.delta(current)).rejects.toThrow('关联')
})
it('索引异常或链接文件不覆盖；故障解除后继续记录', async () => {
  await writeFile(file, '{')
  await expect(store.record(source, 'codex', b, receipt)).rejects.toThrow()
  expect(await store.track(source, 'codex', '/test/b.jsonl', 'b', receipt)).toBe('failed')
  expect(await readFile(file, 'utf8')).toBe('{')
  await rm(file)
  if (process.platform !== 'win32') {
    const other = join(root, 'other'); await writeFile(other, '{"version":1,"links":[]}'); await symlink(other, file)
    await expect(store.record(source, 'codex', b, receipt)).rejects.toThrow(); await rm(file)
  }
  await store.record(source, 'codex', b, receipt)
  expect(await store.incoming(b)).toBeDefined()
})
it('具名增量通道只接收来源 ID，生成独立范围的文件，撤权后不可交付', async () => {
  await store.record(source, 'codex', b, receipt)
  const id = '1'.repeat(64), getEntry = vi.fn(async () => ({})), save = vi.fn(async (_text: string) => true)
  const service = new HandoffService({ getEntry, transfer: async () => current, save, copyFile: vi.fn(), links: store })
  const actions = new Map<string, (event: object, ...args: unknown[]) => Promise<unknown>>()
  registerHandoffIpc({ service, assertSender: () => {}, handle: (name, run) => { actions.set(name, run) } })
  const prepare = actions.get('pinekin:handoff-file-prepare-delta')!
  await expect(prepare({}, id, b)).rejects.toThrow('参数')
  await expect(prepare({}, 'invalid')).rejects.toThrow()
  const { token } = await prepare({}, id) as { token: string }
  await service.deliver(token, 'export')
  const text = save.mock.calls[0][0]
  expect(text).toContain('迁移后新增'); expect(text).toContain('新问题'); expect(text).toContain(JSON.stringify(extra[1].content))
  expect(text).not.toMatch(/完整可读文本投影|旧问题|旧回答/)
  const again = await prepare({}, id) as { token: string }
  getEntry.mockRejectedValueOnce(new Error('已断开'))
  await expect(service.deliver(again.token, 'export')).rejects.toThrow('已断开')
  expect(save).toHaveBeenCalledOnce()
})
