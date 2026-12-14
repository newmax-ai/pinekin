import { it, expect } from 'vitest'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { mkdtemp, realpath, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { McpShare } from '../src/main/mcp-share'

// 仅显式运行。临时 HOME、只读工具、合成正文，不发起模型轮次，不改用户配置。
for (const caller of ['codex', 'claude-code'] as const) it(`安装客户端：${caller}`, async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'pk-cli-'))), cwd = join(temp, 'project')
  const id = 'f'.repeat(64), key = 'a'.repeat(64), marker = '合成标记青色松果'
  const share = new McpShare({ getEntry: async () => ({ id, connectionId: 'synthetic', source: 'codex', project: '', workspace: cwd, title: '合成', updatedAt: '', availability: 'readable' }),
    sessionKeyFor: () => key, transfer: async () => ({ source: 'codex', title: '合成', sessionKey: key, snapshot: 'synthetic', messages: [{ role: 'user', content: marker }] }) })
  try {
    await mkdir(cwd)
    const { token, socket } = await share.grant(id, caller)
    const script = resolve('scripts/pinekin-mcp.mjs'), args = [script, caller, socket]
    const env = { HOME: temp, PATH: process.env.PATH, CODEX_HOME: temp, CLAUDE_CONFIG_DIR: temp, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_TELEMETRY: '1', PINEKIN_GRANT: token }
    if (caller === 'claude-code') {
      const run = promisify(execFile)
      await run('claude', ['mcp', 'add', '--scope', 'local', 'pinekin', '--', process.execPath, ...args], { cwd, env, timeout: 10000 })
      const { stdout } = await run('claude', ['mcp', 'list'], { cwd, env, timeout: 15000 })
      expect(/pinekin.*Connected/i.test(stdout)).toBe(true)
      return
    }
    const config = `[mcp_servers.pinekin]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(args)}\nenv_vars = ["PINEKIN_GRANT"]\ncwd = ${JSON.stringify(cwd)}\n`
    await writeFile(join(temp, 'config.toml'), config, { mode: 0o600 })
    const child = spawn('codex', ['app-server', '--listen', 'stdio://'], { cwd, env, stdio: 'pipe', timeout: 25000 })
    child.stderr.resume()
    try {
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
      let sequence = 0
      const request = async (method: string, params: unknown) => {
        const id = ++sequence
        child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
        for (;;) {
          const line = await lines.next(); if (line.done) throw new Error(`${method} 无应答`)
          const data = JSON.parse(line.value); if (data.id !== id) continue
          if (data.error) throw new Error(`${method} 失败：${data.error.code}`)
          return data.result
        }
      }
      await request('initialize', { clientInfo: { name: 'pinekin_test', version: '0.1.0' }, capabilities: { experimentalApi: true } })
      child.stdin.write('{"method":"initialized"}\n')
      const { thread } = await request('thread/start', { cwd, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only' })
      await request('mcpServerStatus/list', {})
      const result = await request('mcpServer/tool/call', { threadId: thread.id, server: 'pinekin', tool: 'pinekin_get_context', arguments: {} })
      expect(JSON.stringify(result.content).includes(marker)).toBe(true)
    } finally { child.kill() }
  } finally { share.clear(); await rm(temp, { recursive: true, force: true }) }
})
