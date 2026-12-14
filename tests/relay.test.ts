import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { SourceBrowser } from '../src/main/source-browser'
import { codexFixture } from './fixtures/codex'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConversationLinks } from '../src/main/conversation-links'
import { RelayService, registerRelayIpc } from '../src/main/relay'
import type { SourceEntry } from '../src/core/sources'
import type { SourceTransfer } from '../src/main/source-transfer'

const a = 'a'.repeat(64), b = 'b'.repeat(64), c = 'c'.repeat(64)
const user = (content: string) => ({ role: 'user' as const, content })
const entry = (id: string): SourceEntry => ({ id, connectionId: randomUUID(), source: id === a ? 'newmax' : 'codex', sourceSessionId: randomUUID(),
  availability: 'readable', title: '同名会话', updatedAt: '2026-12-14', project: '', workspace: `/project/${id[0]}` })
let root: string, links: ConversationLinks, relay: RelayService, entries: Map<string, SourceEntry>, texts: Map<string, SourceTransfer>
const save = vi.fn(async (_text: string, guard: () => Promise<void>) => { await guard(); return true })
const openOriginal = vi.fn(async (_id: string, guard: () => void) => { guard(); return { status: 'requested' as const, app: 'NewMax' } })
const getEntry = async (id: string) => { const item = entries.get(id); if (!item) throw new Error('已断开'); return item }
function create() {
  return new RelayService({ links, save, openOriginal, canOpen: async () => true, source: { getEntry, sessionKeyFor: item => item.id,
    linkedEntries: keys => new Map([...entries].filter(([id]) => keys.has(id))),
    transfer: async id => { await getEntry(id); return texts.get(id)! } } })
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pinekin-relay-')); links = new ConversationLinks(root)
  entries = new Map([a, b, c].map(id => [id, entry(id)]))
  texts = new Map([...entries].map(([id, item]) => [id, { source: item.source, sessionKey: id, title: '旧标题', snapshot: id,
    messages: id === b ? [user('原问题'), user('新问题')] : [user('原问题')] }]))
  await links.record(texts.get(a)!, 'codex', b, randomUUID())
  relay = create(); save.mockClear(); openOriginal.mockClear()
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
async function preview(id = b) {
  const [item] = await relay.list(id)
  return relay.preview(id, item.ref)
}
it('P0.3 同名分支逐条选择，只向已授权原会话请求打开；两端变化必须重新核对', async () => {
  await links.record(texts.get(a)!, 'codex', c, randomUUID())
  expect(await relay.list(a)).toHaveLength(2)
  const plan = await preview()
  expect(plan).toMatchObject({ count: 1, peerCount: 0, sample: '新问题', workspace: '/project/a' })
  expect(await relay.open(b, plan.token)).toMatchObject({ status: 'requested' })
  expect(openOriginal).toHaveBeenCalledWith(a, expect.any(Function))
  entries.get(a)!.workspace = '/changed'
  await expect(relay.open(b, plan.token)).rejects.toThrow('变化')
  entries.delete(a)
  await expect(relay.preview(b, plan.ref)).rejects.toThrow(/授权|断开/)
  expect(openOriginal).toHaveBeenCalledOnce()
  await relay.unlink(b, plan.ref)
  expect(await relay.list(b)).toEqual([])
  expect(await relay.list(c)).toHaveLength(1)
})
it('P0.3 双方均有新增时显示两侧预览，禁止直接定位或导出', async () => {
  texts.get(a)!.messages.push(user('另一分支'))
  const plan = await preview()
  expect(plan).toMatchObject({ count: 1, peerCount: 1, peerSample: '另一分支' })
  await expect(relay.open(b, plan.token)).rejects.toThrow('双端')
  await expect(relay.export(b, plan.token)).rejects.toThrow('双端')
  expect(save).not.toHaveBeenCalled(); expect(openOriginal).not.toHaveBeenCalled()
})
it('P0.4 保存不推进；用户确认仅更新发送端，重启后反向接力不重复', async () => {
  const plan = await preview()
  await expect(relay.confirm(b, plan.token)).rejects.toThrow()
  expect(await relay.export(b, plan.token)).toBe(true)
  expect(save.mock.calls[0][0]).not.toContain('原问题')
  expect((await preview()).count).toBe(1)
  texts.get(a)!.messages.push(user('第二次带回'))
  await relay.confirm(b, plan.token)
  await expect(relay.confirm(b, plan.token)).rejects.toThrow()
  links = new ConversationLinks(root); relay = create()
  const reverse = await preview(a)
  expect(reverse).toMatchObject({ count: 1, peerCount: 0 })
  await relay.export(a, reverse.token); await relay.confirm(a, reverse.token)
  texts.get(b)!.messages.push(user('第三次'))
  const next = await preview()
  expect(next.count).toBe(1)
  await relay.export(b, next.token)
  expect(save.mock.calls[2][0]).not.toMatch(/新问题|原问题/)
  expect(save.mock.calls[2][0]).toContain('第三次')
  expect(await readFile(join(root, 'conversation-links.json'), 'utf8')).not.toMatch(/原问题|新问题|第二次|第三次|project/)
})
it('P0.4 不把取消、过期令牌、历史改写或撤权视为已收到', async () => {
  const plan = await preview()
  save.mockResolvedValueOnce(false)
  expect(await relay.export(b, plan.token)).toBe(false)
  await expect(relay.confirm(b, plan.token)).rejects.toThrow()
  await relay.export(b, plan.token)
  await expect(relay.confirm(a, plan.token)).rejects.toThrow()
  texts.get(b)!.messages[1] = user('改写')
  await expect(relay.confirm(b, plan.token)).rejects.toThrow('变化')
  const corrected = await preview()
  expect(corrected.pending).toBeUndefined()
  expect(corrected.sample).toBe('改写')
  relay.clear()
  await expect(relay.open(b, plan.token)).rejects.toThrow()
  const again = await preview()
  save.mockImplementationOnce(async (_, guard) => { entries.delete(a); await guard(); return true })
  await expect(relay.export(b, again.token)).rejects.toThrow()
  expect((await links.incoming(b))?.targetConfirmed).toBeUndefined()
})
it('关闭面板再预览时可确认刚才保存的精确范围，不把后来追加的消息计入', async () => {
  const plan = await preview()
  await relay.export(b, plan.token)
  texts.get(b)!.messages.push(user('保存后又写了一条'))
  const reopened = await preview()
  expect(reopened.pending).toEqual({ token: plan.token, count: 1 })
  await relay.confirm(b, reopened.pending!.token)
  expect(await preview()).toMatchObject({ count: 1, sample: '保存后又写了一条' })
})
it('反向消息完全复制刚确认的段时阻止回环，不凭相同首句裁剪', async () => {
  const plan = await preview()
  await relay.export(b, plan.token); await relay.confirm(b, plan.token)
  texts.get(a)!.messages.push(user('新问题'))
  const reverse = await preview(a)
  expect(reverse.repeated).toBe(true)
  await expect(relay.export(a, reverse.token)).rejects.toThrow('重复')
})
it('加载的合成日志存在相同原生 ID 时不提供匹配，断开重复位置后恢复', async () => {
  const base = await realpath(root), browser = new SourceBrowser(join(base, 'local'))
  async function add(name: string) {
    const dir = join(base, name); await mkdir(dir); await writeFile(join(dir, 'a.jsonl'), codexFixture())
    const connection = await browser.connect('codex', dir); await browser.waitForScan(connection.id)
    return connection.id
  }
  await add('one')
  const [first] = (await browser.page({})).items, key = browser.sessionKeyFor(first)
  const duplicate = await add('two')
  expect(browser.linkedEntries(new Set([key])).size).toBe(0)
  await browser.disconnect(duplicate)
  expect(browser.linkedEntries(new Set([key])).get(key)?.id).toBe(first.id)
})
it('中心续页绑定快照和折叠位置，长消息显式标出节选', async () => {
  texts.get(b)!.messages.push(...Array.from({ length: 26 }, () => user('长'.repeat(2050))))
  const page = await relay.segment(a, b, 0)
  expect(page.next).toBe(25); expect(page.messages[1].clipped).toBe(true)
  expect((await relay.segment(a, b, 25, page.snapshot)).messages[0].number).toBe(27)
  texts.get(b)!.snapshot = 'new'
  await expect(relay.segment(a, b, 25, page.snapshot)).rejects.toThrow('变化')
})
it('对话中心只列授权连通组，当两侧原文前缀均匹配时才折叠迁入部分', async () => {
  const groups = await relay.groups()
  expect(groups).toHaveLength(1)
  expect(groups[0].map(node => node.entry.id)).toEqual([a, b])
  expect(JSON.stringify(groups)).not.toContain('原问题')
  expect(await relay.segment(a, b, 0)).toMatchObject({ folded: 1, messages: [{ number: 2, content: '新问题' }] })
  texts.get(a)!.messages[0] = user('另一个问题')
  expect((await relay.segment(a, b, 0)).folded).toBe(0)
  await expect(relay.segment(a, c, 0)).rejects.toThrow()
  entries.delete(a)
  expect(await relay.groups()).toEqual([])
  await expect(relay.segment(a, b, 0)).rejects.toThrow()
})
it('迁移时间线跨跳展示，解除中间关联后隔离剩余分支', async () => {
  entries.get(c)!.source = 'newmax'
  await links.record(texts.get(b)!, 'newmax', c, randomUUID())
  const events = await relay.timeline(a)
  expect(events.map(event => [event.from, event.to])).toEqual([['NewMax', 'Codex'], ['Codex', 'NewMax']])
  expect(JSON.stringify(events)).not.toMatch(/原问题|新问题|project/)
  await relay.unlink(a, (await relay.list(a))[0].ref)
  expect(await relay.timeline(a)).toEqual([])
  expect(await relay.timeline(c)).toHaveLength(1)
})
it('按需导出摘录只引用本端，不改变方向进度，不能确认收到', async () => {
  const plan = await preview()
  await relay.brief(b, plan.token)
  expect(save.mock.calls[0][0]).toContain('m2')
  expect(save.mock.calls[0][0]).not.toContain('原问题')
  await expect(relay.confirm(b, plan.token)).rejects.toThrow('先保存')
})
it('手动接力：两侧历史不同，各从人工选定的起点续读，不伪装迁移或发送', async () => {
  entries.get(c)!.source = 'workbuddy'; texts.get(c)!.source = 'workbuddy'
  texts.get(c)!.messages = [user('独立的旧任务'), user('旧内容'), user('不同的条数')]
  const draft = await relay.preparePair(b, c)
  expect(draft).toMatchObject({ left: { count: 2 }, right: { count: 3 } })
  expect(await relay.list(c)).toEqual([])
  await expect(relay.link(a, draft.token)).rejects.toThrow()
  await relay.link(b, draft.token)
  await expect(relay.link(b, draft.token)).rejects.toThrow()
  expect((await relay.timeline(c)).at(-1)?.kind).toBe('manual')
  await expect(links.delta(texts.get(c)!)).rejects.toThrow('关联')
  texts.get(c)!.messages.push(user('带回本轮'))
  const plan = await preview(c)
  expect(plan).toMatchObject({ count: 1, peerCount: 0 })
  await relay.export(c, plan.token); await relay.confirm(c, plan.token)
  expect(save.mock.calls[0][0]).not.toContain('旧内容')
  expect((await preview(c)).count).toBe(0)
  expect(openOriginal).not.toHaveBeenCalled()
})
it('手动接力：拒绝同端、预览后正文改变、断开以及合并已有链', async () => {
  await expect(relay.preparePair(a, a)).rejects.toThrow()
  const stale = await relay.preparePair(a, c)
  texts.get(c)!.messages.push(user('新内容'))
  await expect(relay.link(a, stale.token)).rejects.toThrow('变化')
  const existing = await relay.preparePair(a, b)
  await expect(relay.link(a, existing.token)).rejects.toThrow('关联')
  const draft = await relay.preparePair(a, c)
  entries.delete(c); await expect(relay.link(a, draft.token)).rejects.toThrow()
  expect(await links.incoming(c)).toBeUndefined()
})
it('具名通道严格校验 ID、参数个数、发送者和预览身份', async () => {
  const routes = new Map<string, (event: object, ...args: unknown[]) => Promise<unknown>>()
  const guard = vi.fn()
  registerRelayIpc({ service: relay, handle: (name, run) => routes.set(name, run), assertSender: guard })
  const call = (name: string, ...args: unknown[]) => routes.get('pinekin:relay-' + name)!({}, ...args)
  expect(await call('list', b)).toHaveLength(1)
  await expect(call('list', 'file:///bad')).rejects.toThrow()
  await expect(call('open', b, randomUUID(), '/bad')).rejects.toThrow()
  const plan = await preview()
  await expect(call('open', a, plan.token)).rejects.toThrow()
  guard.mockImplementation(() => { throw new Error('非主窗口') })
  await expect(call('unlink', b, plan.ref)).rejects.toThrow('非主窗口')
  expect(await relay.list(b)).toHaveLength(1)
})
