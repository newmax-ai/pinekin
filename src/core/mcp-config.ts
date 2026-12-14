export const shareClients = ['codex', 'claude-code', 'qwen-code', 'deepseek'] as const
export type ShareClient = typeof shareClients[number]
export const clientLabel: Record<ShareClient, string> = {
  codex: 'Codex', 'claude-code': 'Claude Code', 'qwen-code': 'Qwen Code（实验）', deepseek: 'DeepSeek Harness（实验）',
}

/** 只生成配置片段，绝不自行写入客户端。工作区须由客户端实际启动目录匹配。 */
export function mcpConfig(script: string, { caller, socket, token }: { caller: ShareClient; socket: string; token: string }) {
  const args = [script, caller, socket]
  if (caller === 'codex') return `[mcp_servers.pinekin]\ncommand = "node"\nargs = ${JSON.stringify(args)}\nenv = { PINEKIN_GRANT = "${token}" }`
  const server = { command: 'node', args, env: { PINEKIN_GRANT: token } }
  if (caller === 'deepseek') return JSON.stringify([{ id: 'mcp-pinekin', name: '@deepseek-ai/dsh-mcp-client',
    config: { serverName: 'pinekin', transport: 'stdio', ...server } }], null, 2)
  return JSON.stringify({ mcpServers: { pinekin: server } }, null, 2)
}
