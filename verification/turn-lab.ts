import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { zstdDecompressSync } from 'node:zlib'

// 端点不知道测试标记，也不直接访问 MCP。它只能从 Codex 后续请求的工具返回值中取证。
export async function startTurns(root: string, cwd: string, grant: { socket: string; token: string }, resumeId?: string) {
  let before = '', output = '', tool = '', args = {}, callId = '', failure = '', count = 0
  let cursor: string | undefined
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/v1/responses') { res.writeHead(404).end(); return }
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const raw = Buffer.concat(chunks)
      const body = JSON.parse((req.headers['content-encoding'] === 'zstd' ? zstdDecompressSync(raw) : raw).toString())
      const id = `resp_${randomUUID()}`
      let item
      if (++count === 1) {
        before = JSON.stringify(body.input)
        const tools: { name?: string; tools?: { name: string }[] }[] = body.tools
        const namespace = tools.find(t => t.name === 'mcp__pinekin' && t.tools?.some(fn => fn.name === tool))?.name
        const name = namespace ? tool : tools.find(t => t.name === `mcp__pinekin__${tool}`)?.name
        if (!name) throw Error('本轮未公布 Pinekin 工具')
        item = { type: 'function_call', id: `fc_${randomUUID()}`, name, namespace, arguments: JSON.stringify(args), call_id: callId, status: 'completed' }
      } else if (count === 2) {
        const returned = body.input.find((x: { type: string; call_id?: string }) => x.type === 'function_call_output' && x.call_id === callId)
        if (!returned) throw Error('缺少对应调用的工具返回')
        output = typeof returned.output === 'string' ? returned.output : JSON.stringify(returned.output)
        cursor = output.replaceAll('\\', '').match(/"cursor"\s*:\s*"([a-f0-9-]{36})"/)?.[1]
        const text = output.match(/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/)?.[0] ?? '无新增数据'
        item = { type: 'message', id: `msg_${randomUUID()}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }
      } else throw Error('请求次数异常')
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      let sequence_number = 0
      const emit = (type: string, params: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence_number++, ...params })}\n\n`)
      emit('response.created', { response: { id, status: 'in_progress', output: [] } })
      emit('response.output_item.added', { item: { ...item, status: 'in_progress', ...(item.type === 'message' ? { content: [] } : { arguments: '' }) }, output_index: 0 })
      emit('response.output_item.done', { item, output_index: 0 })
      emit('response.completed', { response: { id, status: 'completed', output: [item] } }); res.end()
    } catch (e) { failure = e instanceof Error ? e.message : '端点错误'; res.writeHead(400).end() }
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address() as { port: number }
  const config = `model_provider="lab"
model="gpt-5"
[model_providers.lab]
name="Pinekin loopback"
base_url="http://127.0.0.1:${address.port}/v1"
wire_api="responses"
requires_openai_auth=false
supports_websockets=false
[features]
tool_search=false
[mcp_servers.pinekin]
command=${JSON.stringify(process.execPath)}
args=${JSON.stringify([resolve('scripts/pinekin-mcp.mjs'), 'codex', grant.socket])}
env_vars=["PINEKIN_GRANT"]
cwd=${JSON.stringify(cwd)}
required=true
`
  await writeFile(join(root, 'config.toml'), config, { mode: 0o600 })
  const child = spawn('codex', ['app-server', '--listen', 'stdio://'], { cwd, timeout: 40000, env: {
    HOME: root, CODEX_HOME: root, PATH: process.env.PATH, PINEKIN_GRANT: grant.token, NO_PROXY: '127.0.0.1', DISABLE_TELEMETRY: '1',
  } })
  child.stderr.resume()
  const closed = once(child, 'close')
  const close = async () => { server.close(); server.closeAllConnections(); child.kill(); await closed }
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  async function next() {
    const line = await lines.next()
    if (line.done) throw Error(failure || '客户端退出')
    return JSON.parse(line.value)
  }
  let sequence = 0
  async function request(method: string, params: object) {
    const id = ++sequence
    child.stdin.write(JSON.stringify({ method, params, id }) + '\n')
    for (;;) {
      const data = await next()
      if (data.id !== id) continue
      if (data.error) throw Error(`${method}: ${data.error.code}`)
      return data.result
    }
  }
  try {
    await request('initialize', { clientInfo: { name: 'pinekin_test', version: '0.1.0' }, capabilities: { experimentalApi: true } })
    child.stdin.write('{"method":"initialized"}\n')
    const options = { cwd, approvalPolicy: 'never', sandbox: 'read-only', modelProvider: 'lab' }
    const { thread } = resumeId ? await request('thread/resume', { ...options, threadId: resumeId })
      : await request('thread/start', { ...options, ephemeral: false })
    if (thread.cwd !== cwd || resumeId && thread.id !== resumeId) throw Error('恢复的线程或工作区不匹配')
    await request('mcpServerStatus/list', {})
    return { close, threadId: String(thread.id), async run(text: string, name: string, params: object) {
      count = 0; before = ''; output = ''; cursor = undefined; tool = name; args = params; callId = `call_${randomUUID()}`
      const { turn } = await request('turn/start', { threadId: thread.id, input: [{ type: 'text', text, text_elements: [] }] })
      let reply = ''
      for (;;) {
        const event = await next()
        if (event.params?.threadId !== thread.id) continue
        if (event.method === 'item/completed' && event.params.item.type === 'agentMessage') reply = event.params.item.text
        if (event.method === 'turn/completed' && event.params.turn.id === turn.id) {
          if (failure || event.params.turn.status !== 'completed' || count !== 2) throw Error(failure || `轮次异常 ${event.params.turn.status}，模型请求 ${count}`)
          return { before, output, cursor, reply }
        }
      }
    } }
  } catch (error) { await close(); throw error }
}
