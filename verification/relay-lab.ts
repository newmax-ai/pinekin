import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

const run = promisify(execFile)
interface Lab { data: string; logs: string; sandbox: string; profile: string; workspace: string; binary: string }

/** 显式指定可信开发构建；所有测试写入只在新建的独立目录中进行。 */
export async function withLab(test: (lab: Lab) => Promise<void>) {
  const client = process.env.PINEKIN_TEST_NEWMAX, app = process.env.PINEKIN_CODEX_TEST_APP
  if (process.platform !== 'darwin' || !client || !app || !isAbsolute(client) || !isAbsolute(app)) throw Error('需在 macOS 指定可信 NewMax 主开发仓库和 Codex 应用包绝对路径。')
  const root = await mkdtemp('/private/tmp/pk-relay-')
  try {
    const [data, logs, sandbox, profile, workspace, tmp] = ['service', 'logs', 'isolated', 'pinekin', 'project', 'tmp'].map(name => join(root, name))
    for (const dir of [data, logs, sandbox, profile, workspace, tmp]) await mkdir(dir, { mode: 0o700 })
    const modules = await realpath(join(client, 'node_modules')), host = join(root, 'host.mjs')
    const binary = join(root, 'CodexCLI.app/Contents/MacOS/codex')
    await run('/usr/bin/ditto', [join(app, 'Contents/Resources/codex-cli/CodexCLI.app'), join(root, 'CodexCLI.app')])
    const version = JSON.parse(await readFile(join(client, 'package.json'), 'utf8')).version
    const env = { HOME: profile, TMPDIR: tmp, PATH: '/usr/bin:/bin', NODE_PATH: modules }
    const entry = join(root, 'fixture.ts')
    await writeFile(entry, `import { ConversationStore } from ${JSON.stringify(join(client, 'electron/conversationStore'))}
      import { startNativeConversationTransferRuntime } from ${JSON.stringify(join(client, 'electron/nativeConversationTransferRuntime'))}
      const dataPath=process.env.NEWMAX_USER_DATA_DIR, defaultWorkspacePath=process.cwd()
      const store=new ConversationStore(dataPath+'/newmax.db')
      store.saveWorkspace({ id:'lab',name:'合成测试项目',path:defaultWorkspacePath,createdAt:1,lastUsedAt:1 })
      const runtime=await startNativeConversationTransferRuntime({store,dataPath,appVersion:${JSON.stringify(version)},defaultWorkspacePath,
        register:()=>{},sender:()=>null,target:()=>null})
      const close=async()=>{await runtime.stop();store.close();process.exit(0)}
      process.once('SIGTERM',close);process.stdin.once('end',close);process.stdin.resume();console.log('LAB_READY')`)
    await run(join(modules, '.bin/esbuild'), [entry, '--bundle', '--platform=node', '--format=esm', '--external:electron', '--external:better-sqlite3', `--outfile=${host}`], { cwd: workspace, env })
    const policy = `(version 1)(allow default)(deny network-outbound (remote ip "*:*") )(deny network-inbound (local ip "*:*") )
      (deny file-read-data (subpath "/Users"))(allow file-read-data (subpath ${JSON.stringify(modules)}))
      (deny file-write* (subpath "/Users"))(deny mach-lookup (global-name "com.apple.securityd") (global-name "com.apple.securityd.xpc"))`
    const child = spawn('/usr/bin/sandbox-exec', ['-p', policy, join(modules, 'electron/dist/Electron.app/Contents/MacOS/Electron'), host],
      { cwd: workspace, env: { ...env, ELECTRON_RUN_AS_NODE: '1', NEWMAX_USER_DATA_DIR: data }, stdio: 'pipe', timeout: 80000 })
    const closed = once(child, 'close'); child.stderr.resume()
    try {
      const lines = createInterface({ input: child.stdout })
      const timer = setTimeout(() => child.kill('SIGKILL'), 10000)
      let ready = false
      try { for await (const line of lines) if (line === 'LAB_READY') { ready = true; break } } finally { clearTimeout(timer) }
      if (!ready || await realpath(join(data, 'newmax.db')) !== join(data, 'newmax.db')) throw Error('隔离服务未就绪')
      await test({ data, logs, sandbox, profile, workspace, binary })
    } finally {
      child.stdin.end()
      const timer = setTimeout(() => child.kill('SIGKILL'), 4000)
      try { await closed } finally { clearTimeout(timer) }
    }
  } finally { await rm(root, { recursive: true, force: true }) }
}
