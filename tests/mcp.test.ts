import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdir, mkdtemp, realpath, rm, readFile } from 'node:fs/promises'
import { McpPairing } from '../src/main/mcp-pairing'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { McpShare } from '../src/main/mcp-share'
import { mcpConfig } from '../src/core/mcp-config'
import type { SourceEntry } from '../src/core/sources'
import type { SourceTransfer } from '../src/main/source-transfer'

let root: string, share: McpShare, entry: SourceEntry, data: SourceTransfer, secret: string
const id = 'a'.repeat(64)
const clients: ReturnType<typeof spawn>[] = []
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'pk-mcp-')))
  entry = { id, title: '测试构建', workspace: root, sourceSessionId: 'synthetic', connectionId: 'one', source: 'codex', availability: 'readable', updatedAt: '', project: '' }
  data = { title: entry.title, source: 'codex', snapshot: 'one', sessionKey: 'b'.repeat(64), messages: [{ role: 'user', content: '仅测试上下文' }] }
  share = new McpShare({ getEntry: async () => ({ ...entry }), sessionKeyFor: () => data.sessionKey!, transfer: async () => data })
})
afterEach(async () => { for (const child of clients.splice(0)) child.kill(); share.clear(); await rm(root, { recursive: true, force: true }); vi.restoreAllMocks() })
async function client(socket: string, caller = 'codex', cwd = root, token = secret) {
  const child = spawn(process.execPath, [resolve('scripts/pinekin-mcp.mjs'), caller, socket], { cwd, env: { PINEKIN_GRANT: token }, stdio: 'pipe' })
  clients.push(child)
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let seq = 0
  async function rpc(method: string, params: unknown) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }) + '\n')
    const next = await lines.next(); if (next.done) throw new Error('进程意外退出')
    const reply = JSON.parse(next.value); expect(reply.id).toBe(seq); return reply.result
  }
  expect((await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: caller, version: 'test' } })).capabilities.tools).toBeDefined()
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  expect((await rpc('tools/list', {})).tools.map((tool: { name: string }) => tool.name)).toEqual(expect.arrayContaining(['pinekin_get_context', 'pinekin_get_changes', 'pinekin_search_conversations', 'pinekin_get_latest_context', 'pinekin_get_handoff']))
  return (name: string, args: object = {}) => rpc('tools/call', { name, arguments: args })
}
it.skipIf(process.platform === 'win32')('项目允许列表不外扩，句柄及游标绑定会话，拒绝跨项目与过期身份', async () => {
  const other = 'c'.repeat(64), outside = 'd'.repeat(64)
  const entries = new Map([entry, { ...entry, id: other, title: '另一个', updatedAt: '2026-12-14' }, { ...entry, id: outside, workspace: root + '/sub' }].map(e => [e.id, e]))
  share = new McpShare({ getEntry: async key => entries.get(key)!, sessionKeyFor: e => e.id,
    transfer: async key => ({ ...data, sessionKey: key, messages: [{ role: 'user', content: key === other ? '决定：青色' : '原文' }] }) })
  await expect(share.grant(id, 'codex', undefined, [outside])).rejects.toThrow()
  const grant = await share.grant(id, 'codex', undefined, [other]); const call = await client(grant.socket, 'codex', root, grant.token)
  const read = async (name: string, args = {}) => JSON.parse((await call(name, args)).content[0].text)
  const items = await read('pinekin_search_conversations')
  expect(items).toHaveLength(2); expect(JSON.stringify(items)).not.toContain(other)
  expect((await call('pinekin_get_context', { ref: outside })).isError).toBe(true)
  const latest = await read('pinekin_get_latest_context'); expect(latest.messages[0].content).toContain('青色')
  const ref = items.find((item: {title: string}) => item.title === '另一个').ref
  expect((await read('pinekin_get_handoff', { ref })).brief).toContain('青色')
  expect((await read('pinekin_get_changes', { cursor: latest.cursor })).messages).toEqual([])
  entries.get(other)!.workspace = '/different'
  expect((await call('pinekin_get_context', { ref })).isError).toBe(true)
  expect((await call('pinekin_get_changes', { cursor: latest.cursor })).isError).toBe(true)
})
it.skipIf(process.platform === 'win32')('稳定配对跨重启复用，但授权、游标和访问记录不继承，解除后旧密钥失效', async () => {
  const pair = new McpPairing(root)
  const bound = await pair.create('codex')
  const call = await client(bound.socket, 'codex', root, bound.token)
  expect((await call('pinekin_get_context')).isError).toBe(true)
  const grant = await share.grant(id, 'codex')
  await pair.publish(grant)
  const first = JSON.parse((await call('pinekin_get_context')).content[0].text)
  expect(first.messages[0].content).toBe('仅测试上下文')
  expect(share.status()?.calls).toEqual(['pinekin_get_context'])
  const saved = await readFile(bound.socket, 'utf8')
  expect(saved).not.toContain(bound.token); expect(saved).not.toContain(grant.token)
  share.clear(); expect((await call('pinekin_get_context')).isError).toBe(true)
  const restarted = new McpPairing(root)
  expect(await restarted.has('codex')).toBe(true)
  await restarted.publish(await share.grant(id, 'codex'))
  expect((await call('pinekin_get_changes', { cursor: first.cursor })).isError).toBe(true)
  expect((await call('pinekin_get_context')).isError).not.toBe(true)
  await restarted.forget('codex'); share.clear()
  const next = await restarted.create('codex'); await restarted.publish(await share.grant(id, 'codex'))
  expect((await call('pinekin_get_context')).isError).toBe(true)
  expect((await (await client(next.socket, 'codex', root, next.token))('pinekin_get_context')).isError).not.toBe(true)
})
it.skipIf(process.platform === 'win32')('真实 stdio 进程：单会话查找、分页、增量、改写和即时撤销', async () => {
  const { socket, token } = await share.grant(id, 'codex'); secret = token
  const call = await client(socket)
  const result = (response: any) => JSON.parse(response.content[0].text)
  const items = result(await call('pinekin_search_conversations', { query: '构建' }))
  expect(items).toHaveLength(1); expect(items[0].title).toBe('测试构建')
  expect(result(await call('pinekin_search_conversations', { query: '不存在' }))).toEqual([])
  const first = result(await call('pinekin_get_context'))
  expect(first.messages[0].content).toBe('仅测试上下文')
  data.messages.push({ role: 'assistant', content: '只有这段新增' })
  const delta = result(await call('pinekin_get_changes', { cursor: first.cursor }))
  expect(delta.messages).toEqual([data.messages[1]])
  data.messages[0].content = '字'.repeat(15999) + '🌲结束'
  const part = result(await call('pinekin_get_context'))
  const rest = result(await call('pinekin_get_changes', { cursor: part.cursor }))
  expect(part.hasMore).toBe(true)
  expect(part.messages[0].content + rest.messages[0].content).toBe(data.messages[0].content)
  data.messages[0].content = '改写'
  expect((await call('pinekin_get_changes', { cursor: first.cursor })).isError).toBe(true)
  expect((await call('pinekin_get_context', { path: '/tmp' })).isError).toBe(true)
  expect((await call('pinekin_unlink')).isError).toBe(true)
  share.clear()
  expect((await call('pinekin_get_context')).isError).toBe(true)
})
it.skipIf(process.platform === 'win32').each(['deepseek', 'qwen-code'] as const)('%s 的实验配置可由本地桥读取，其他调用方不可复用', async caller => {
  const grant = await share.grant(id, caller)
  const config = JSON.parse(mcpConfig(resolve('scripts/pinekin-mcp.mjs'), grant))
  const server = caller === 'deepseek' ? config[0].config : config.mcpServers.pinekin
  if (caller === 'deepseek') expect(server.transport).toBe('stdio')
  expect(server.args[1]).toBe(caller)
  const call = await client(server.args[2], caller, root, server.env.PINEKIN_GRANT)
  expect(JSON.stringify(await call('pinekin_get_context'))).toContain('仅测试上下文')
  const other = await client(server.args[2], 'codex', root, server.env.PINEKIN_GRANT)
  expect((await other('pinekin_get_context')).isError).toBe(true)
})
it.skipIf(process.platform === 'win32')('不允许跨项目、跨调用方、授权过期或来源被替换', async () => {
  const { socket, token } = await share.grant(id, 'claude-code'); secret = token
  await mkdir(join(root, 'other'))
  for (const call of [await client(socket), await client(socket, 'claude-code', root, '0'.repeat(64)), await client(socket, 'claude-code', join(root, 'other'))]) {
    const result = await call('pinekin_get_context'); expect(result.isError).toBe(true); expect(JSON.stringify(result)).not.toContain('仅测试上下文')
  }
  const call = await client(socket, 'claude-code')
  expect((await call('pinekin_get_context')).isError).not.toBe(true)
  data.sessionKey = 'c'.repeat(64)
  expect((await call('pinekin_get_context')).isError).toBe(true)
  data.sessionKey = 'b'.repeat(64)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3600000)
  expect((await call('pinekin_get_context')).isError).toBe(true)
  share.clear(); entry.workspace = undefined
  await expect(share.grant(id, 'codex')).rejects.toThrow('工作区')
})
