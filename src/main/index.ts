import { app, BrowserWindow, ipcMain, dialog, clipboard, ClipboardItem, shell, type IpcMainInvokeEvent } from 'electron'
import { join, dirname } from 'node:path'
import { SourceActions } from './source-actions'
import { McpShare } from './mcp-share'
import { mcpConfig, shareClients } from '../core/mcp-config'
import { McpPairing } from './mcp-pairing'
import { ConversationLinks } from './conversation-links'
import { registerRelayIpc, RelayService } from './relay'
import { CodexTarget } from './codex-target'
import { registerCodexTargetIpc } from './codex-target-ipc'
import { NativeTargets, nativeAdaptersForPlatform } from './native-targets'
import { NewMaxTarget } from './newmax-target'
import { createNewMaxTargetAdapter } from './newmax-target-adapter'
import { registerNativeTargetIpc } from './native-targets-ipc'
import { HandoffService } from './handoff-service'
import { registerHandoffIpc } from './handoff-ipc'
import { copyHandoffFile, saveHandoffFile } from './handoff-io'
import { CodexProjectSelection } from './codex-project'
import { readCodexProjectCatalog } from './codex-project-catalog'
import { resolveCodexBinary, resolveCodexApplication } from './codex-target-runtime'
import { resolveNewMaxApplication, resolveNewMaxWindowsApplication } from './newmax-application'
import { CodexTargetSetup, checkCodexDirectory } from './codex-target-setup'
import { registerTextExportIpc } from './text-export-ipc'
import { fileURLToPath } from 'node:url'
import { open } from 'node:fs/promises'
import { z } from 'zod'
import { Library } from './library'
import { ImportCoordinator } from './imports'
import { readImportFile } from './import-file'
import { getBackgroundTestMode, getTestWindowOptions, getWindowChrome, presentWindow } from './window-options'
import { MAX_BYTES, idSchema, makeBundle, makeHandoff, parseDeepLink } from '../core/session'
import { getAppIconFilename, setDevelopmentDockIcon } from './app-icon'
import { SourceBrowser } from './source-browser'
import { autoConnectSource, waitForFirstScan } from './source-discovery'
import { connectionIdSchema, entryIdSchema, sourceCheckSchema, sourceQuerySchema, sourceReadCursorSchema, sourceSchema } from '../core/sources'

const here = dirname(fileURLToPath(import.meta.url))
const appIconPath = join(here, '../../resources', getAppIconFilename(process.platform))
let window: BrowserWindow | null = null
let rendererReady = false
let pendingId: string | null = null
let importer: ImportCoordinator | undefined
let choosingImport = false
let handoffService: HandoffService | undefined
let relay: RelayService | undefined
let mcp: McpShare | undefined
// 显示名与存储身份分离，沿用旧包名对应的目录，不搬动或重写已有档案。
const dataOverride = !app.isPackaged && (process.env.STAITHE_DATA_DIR || process.env.EMBER_DATA_DIR)
app.setPath('userData', dataOverride || join(app.getPath('appData'), '@newmax-ai/ember'))
app.setName('Pinekin')
const backgroundTesting = getBackgroundTestMode(app.isPackaged, process.env.STAITHE_TEST_BACKGROUND)
if (backgroundTesting && process.platform === 'darwin') app.setActivationPolicy('accessory')

function deliverLink(value: string) {
  const id = parseDeepLink(value)
  if (!id) return
  if (window && rendererReady) window.webContents.send('staithe:open-session', id)
  else pendingId = id
  presentWindow(window, backgroundTesting)
}
function assertSender(event: IpcMainInvokeEvent) {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
    throw new Error('拒绝不可信的请求来源')
  }
}
function createWindow() {
  rendererReady = false
  window = new BrowserWindow({
    width: 1380, height: 900, minWidth: 1000, minHeight: 680,
    title: 'Pinekin', icon: appIconPath, backgroundColor: '#f5f2eb',
    ...getWindowChrome(process.platform),
    ...getTestWindowOptions(backgroundTesting),
    webPreferences: { preload: join(here, '../preload/index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true,
      ...(backgroundTesting ? { backgroundThrottling: false, focusOnNavigation: false } : {}) },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('did-start-loading', () => { importer?.clear(); handoffService?.clear(); relay?.clear(); mcp?.clear() })
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  window.on('closed', () => { window = null; rendererReady = false; importer?.clear(); handoffService?.clear(); relay?.clear(); mcp?.clear() })
  if (import.meta.env.DEV && process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(here, '../renderer/index.html'))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('open-url', (event, url) => { event.preventDefault(); deliverLink(url) })
  app.on('second-instance', (_event, argv) => {
    argv.forEach(deliverLink)
    presentWindow(window, backgroundTesting)
  })
  process.argv.forEach(deliverLink)
  void app.whenReady().then(async () => {
    setDevelopmentDockIcon(app.dock, appIconPath, { platform: process.platform, isPackaged: app.isPackaged, backgroundTesting })
    const library = new Library(app.getPath('userData'))
    const imports = new ImportCoordinator(library)
    importer = imports
    const sourceBrowser = new SourceBrowser(app.getPath('userData'), { home: app.getPath('home'), env: process.env })
    const codexApplication = async () => {
      const application = await app.getApplicationInfoForProtocol('codex://')
      return { ...application, ...await resolveCodexApplication(application.path) }
    }
    const applicationHandler = async (url: string) => {
      if (process.platform === 'darwin' && url.startsWith('codex:')) {
        await codexApplication()
        // 只有包身份和协议校验通过后才返回能力标识，不依赖可变的应用显示名。
        return 'Codex'
      }
      if (process.platform === 'darwin' && url.startsWith('newmax:')) {
        const name = app.getApplicationNameForProtocol(url)
        if (!name.trim()) return name
        const application = await app.getApplicationInfoForProtocol(url)
        await resolveNewMaxApplication(application.path)
        return 'NewMax'
      }
      if (process.platform === 'win32' && url.startsWith('newmax:')) {
        // 只在注册表身份校验通过后返回能力标识，不依赖可变的应用显示名。
        await resolveNewMaxWindowsApplication()
        return 'NewMax'
      }
      return app.getApplicationNameForProtocol(url)
    }
    const links = new ConversationLinks(app.getPath('userData'))
    const codexTarget = CodexTarget.create(app.getPath('userData'), {
      links,
      handler: applicationHandler, openExternal: url => shell.openExternal(url),
      applicationBinary: async () => (await codexApplication()).binary,
    })
    const codexDefaultHome = process.env.CODEX_HOME || join(app.getPath('home'), '.codex')
    const codexSetup = new CodexTargetSetup({
      platform: process.platform, defaultHome: codexDefaultHome, locationSource: process.env.CODEX_HOME ? 'environment' : 'default',
      saved: () => codexTarget.configuration(), application: codexApplication,
      resolveBinary: resolveCodexBinary, checkDirectory: checkCodexDirectory,
      configure: (binary, home, assertAllowed) => codexTarget.configure(binary, home, assertAllowed),
      chooseApplication: async () => {
        const associated = await app.getApplicationInfoForProtocol('codex://').catch(() => undefined)
        const result = await dialog.showOpenDialog(window!, { title: '选择提供 Codex 功能的应用', defaultPath: associated?.path ?? '/Applications', properties: ['openFile'] })
        return result.canceled ? null : result.filePaths[0] ?? null
      },
      chooseDirectory: async () => {
        const saved = await codexTarget.configuration()
        const result = await dialog.showOpenDialog(window!, { title: '选择 Codex 实际使用的数据目录', defaultPath: saved?.home ?? codexDefaultHome,
          properties: ['openDirectory', 'showHiddenFiles'] })
        return result.canceled ? null : result.filePaths[0] ?? null
      },
    })
    const codexProjects = new CodexProjectSelection(async () => {
      const result = await dialog.showOpenDialog(window!, {
        title: '选择接续对话的项目文件夹', buttonLabel: '在此项目继续', properties: ['openDirectory'],
      })
      return result.canceled ? null : result.filePaths[0] ?? null
    }, Date.now, async () => {
      await codexApplication()
      const saved = await codexTarget.configuration()
      return readCodexProjectCatalog(saved?.home ?? codexDefaultHome)
    })
    const codexAdapter = registerCodexTargetIpc<IpcMainInvokeEvent>({
      handle: (channel, handler) => { ipcMain.handle(channel, handler) }, assertSender, setup: codexSetup, target: codexTarget,
      configured: () => codexTarget.configured(), source: sourceBrowser, projects: codexProjects,
    })
    const newmaxTarget = new NewMaxTarget({
      links,
      storePath: app.getPath('userData'), defaultDataPath: process.env.NEWMAX_USER_DATA_DIR || join(app.getPath('home'), '.newmax'),
      chooseDirectory: async () => {
        const result = await dialog.showOpenDialog(window!, { title: '选择支持正式接续接口的 NewMax 数据目录',
          properties: ['openDirectory', 'showHiddenFiles'] })
        return result.canceled ? null : result.filePaths[0] ?? null
      },
    })
    const newmaxAdapter = createNewMaxTargetAdapter({ source: sourceBrowser, target: newmaxTarget })
    const nativeTargets = new NativeTargets({
      connections: () => sourceBrowser.connections(), adapters: nativeAdaptersForPlatform(process.platform, { codex: codexAdapter, newmax: newmaxAdapter }),
    })
    registerNativeTargetIpc<IpcMainInvokeEvent>({
      handle: (channel, handler) => { ipcMain.handle(channel, handler) }, assertSender, targets: nativeTargets,
    })
    handoffService = new HandoffService({
      links,
      getEntry: id => sourceBrowser.getEntry(id),
      transfer: (id, guard) => sourceBrowser.transfer(id, guard),
      copyFile: (text, guard) => copyHandoffFile(text, join(app.getPath('userData'), 'clipboard-handoffs'),
        data => clipboard.write([new ClipboardItem(data)]), guard),
      save: (text, guard, kind) => saveHandoffFile(text, async () => {
        const result = await dialog.showSaveDialog(window!, { title: kind === 'brief' ? '保存工作简报' : '导出完整接续文件', defaultPath: kind === 'brief' ? 'pinekin-brief.md' : 'pinekin-handoff.md', filters: [{ name: 'Markdown', extensions: ['md'] }] })
        return result.canceled ? null : result.filePath ?? null
      }, guard),
    })
    registerHandoffIpc<IpcMainInvokeEvent>({ handle: (channel, handler) => { ipcMain.handle(channel, handler) }, assertSender, service: handoffService })
    const sourceActions = new SourceActions({
      relayCapabilities: async entry => {
        const key = sourceBrowser.sessionKeyFor(entry), related = await links.related(key)
        return { hasRelay: !!related.length, canExportDelta: related.some(item => !item.manualTarget && item.target === key) }
      },
      getEntry: id => sourceBrowser.getEntry(id),
      handler: applicationHandler,
      openExternal: url => shell.openExternal(url),
      targets: () => nativeTargets.list(),
      platform: process.platform,
    })
    relay = new RelayService({ links, source: sourceBrowser, newmax: newmaxTarget,
      canOpen: async entry => (await sourceActions.inspectOriginal(entry)).state.available,
      openOriginal: (id, guard) => sourceActions.openOriginal(id, guard),
      save: (text, guard) => saveHandoffFile(text, async () => {
        const result = await dialog.showSaveDialog(window!, { title: '保存关联会话新增文本', defaultPath: 'pinekin-relay.md', filters: [{ name: 'Markdown', extensions: ['md'] }] })
        return result.canceled ? null : result.filePath ?? null
      }, guard),
    })
    registerRelayIpc<IpcMainInvokeEvent>({ handle: (channel, handler) => { ipcMain.handle(channel, handler) }, assertSender, service: relay })
    const sharing = new McpShare(sourceBrowser)
    mcp = sharing
    const checkMcp = (event: IpcMainInvokeEvent, args: unknown[], count: number) => {
      assertSender(event)
      if (args.length !== count) throw new Error('无效的分享参数。')
    }
    ipcMain.handle('pinekin:mcp-status', (event, ...args) => { checkMcp(event, args, 0); return sharing.status() })
    ipcMain.handle('pinekin:mcp-stop', (event, ...args) => { checkMcp(event, args, 0); sharing.clear() })
    const pairing = new McpPairing(app.getPath('userData'))
    const script = join(app.isPackaged ? process.resourcesPath : join(here, '../..'), 'scripts', 'pinekin-mcp.mjs')
    ipcMain.handle('pinekin:mcp-pairs', async (event, ...args) => {
      checkMcp(event, args, 0)
      const enabled = await Promise.all(shareClients.map(client => pairing.has(client)))
      assertSender(event); return shareClients.filter((_, i) => enabled[i])
    })
    ipcMain.handle('pinekin:mcp-pair', async (event, ...args) => {
      checkMcp(event, args, 1)
      const pair = await pairing.create(args[0], () => assertSender(event))
      assertSender(event); return mcpConfig(script, pair)
    })
    ipcMain.handle('pinekin:mcp-forget', async (event, ...args) => {
      checkMcp(event, args, 1)
      if (sharing.status()?.caller === args[0]) sharing.clear()
      await pairing.forget(args[0]); assertSender(event)
    })
    const grantMcp = (project: boolean) => async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      checkMcp(event, args, project ? 3 : 2)
      const guard = () => assertSender(event)
      if (project && !Array.isArray(args[2])) throw new Error('无效的项目分享范围。')
      const grant = await sharing.grant(entryIdSchema.parse(args[0]), args[1], guard, project ? args[2] : [])
      try {
        const paired = await pairing.has(grant.caller)
        if (paired) await pairing.publish(grant, guard)
        guard()
        return { config: paired ? '' : mcpConfig(script, grant), expires: grant.expires }
      } catch (error) { sharing.clear(); throw error }
    }
    ipcMain.handle('pinekin:mcp-grant', grantMcp(false))
    ipcMain.handle('pinekin:mcp-grant-project', grantMcp(true))
    let choosingSource = false
    ipcMain.handle('pinekin:source-actions-inspect', (event, id: unknown) => { assertSender(event); return sourceActions.inspect(entryIdSchema.parse(id)) })
    ipcMain.handle('pinekin:source-actions-open-original', (event, id: unknown) => { assertSender(event); return sourceActions.openOriginal(entryIdSchema.parse(id), () => assertSender(event)) })
    registerTextExportIpc<IpcMainInvokeEvent>({
      handle: (channel, handler) => { ipcMain.handle(channel, handler) }, assertSender,
      choose: async () => {
        const result = await dialog.showSaveDialog(window!, { title: '导出会话文本', defaultPath: 'pinekin-conversation.md', filters: [{ name: 'Markdown', extensions: ['md'] }] })
        return result.canceled ? null : result.filePath ?? null
      },
    })
    ipcMain.handle('pinekin:sources-connections', event => { assertSender(event); return sourceBrowser.connections() })
    ipcMain.handle('pinekin:sources-page', (event, query: unknown) => { assertSender(event); return sourceBrowser.page(sourceQuerySchema.parse(query)) })
    ipcMain.handle('pinekin:sources-read', (event, id: unknown, cursor: unknown) => { assertSender(event); return sourceBrowser.read(entryIdSchema.parse(id), sourceReadCursorSchema.parse(cursor ?? {})) })
    ipcMain.handle('pinekin:sources-refresh', (event, id: unknown) => { assertSender(event); return sourceBrowser.refresh(connectionIdSchema.parse(id)) })
    ipcMain.handle('pinekin:sources-check', (event, query: unknown) => { assertSender(event); return sourceBrowser.check(sourceCheckSchema.parse(query)) })
    ipcMain.handle('pinekin:sources-cancel', (event, id: unknown) => { assertSender(event); return sourceBrowser.cancel(connectionIdSchema.parse(id)) })
    ipcMain.handle('pinekin:sources-disconnect', (event, id: unknown) => {
      assertSender(event); const connection = connectionIdSchema.parse(id)
      relay?.clear(); mcp?.clear()
      return sourceBrowser.disconnect(connection)
    })
    ipcMain.handle('pinekin:sources-auto-connect', async (event, rawSource: unknown) => {
      assertSender(event)
      const source = sourceSchema.parse(rawSource)
      if (choosingSource) throw new Error('已有来源连接正在处理')
      choosingSource = true
      try {
        return await autoConnectSource(sourceBrowser, source, {
          home: app.getPath('home'), appData: app.getPath('appData'), platform: process.platform, env: process.env,
        }, () => assertSender(event))
      } finally { choosingSource = false }
    })
    ipcMain.handle('pinekin:sources-connect', async (event, rawSource: unknown) => {
      assertSender(event)
      const source = sourceSchema.parse(rawSource)
      if (choosingSource) throw new Error('已有来源位置选择正在处理')
      choosingSource = true
      try {
        const result = await dialog.showOpenDialog(window!, {
          title: '授权只读浏览所选位置的全部会话；不导入正文、不写入来源',
          properties: [source === 'newmax' || source === 'cindy' ? 'openFile' : 'openDirectory'],
        })
        assertSender(event)
        if (result.canceled || !result.filePaths[0]) return null
        const connection = await sourceBrowser.connect(source, result.filePaths[0])
        if (connection.status !== 'scanning') await sourceBrowser.refresh(connection.id)
        await waitForFirstScan(sourceBrowser, [connection.id])
        assertSender(event)
        return (await sourceBrowser.connections()).find(item => item.id === connection.id) ?? connection
      } finally { choosingSource = false }
    })
    ipcMain.handle('staithe:list', event => { assertSender(event); return library.list() })
    ipcMain.handle('staithe:ready', event => {
      assertSender(event); rendererReady = true
      if (pendingId) { window!.webContents.send('staithe:open-session', pendingId); pendingId = null }
    })
    ipcMain.handle('staithe:copy', (event, text: unknown) => {
      assertSender(event); return clipboard.writeText(z.string().max(MAX_BYTES * 2).parse(text))
    })
    ipcMain.handle('staithe:import-preview', async event => {
      assertSender(event)
      if (choosingImport) throw new Error('已有文件选择或导入预览正在处理')
      choosingImport = true
      imports.clear()
      try {
        const result = await dialog.showOpenDialog(window!, {
          title: '选择会话文件，只读预览后确认导入', properties: ['openFile'],
          filters: [{ name: 'Pinekin / Staithe / Ember / NewMax / Claude Code / Cindy / Codex / DeepSeek Harness 会话文件', extensions: ['json', 'jsonl', 'zst', 'zstd', 'cshare', 'xdtshare'] }],
        })
        assertSender(event)
        if (result.canceled || !result.filePaths[0]) return null
        const buffer = await readImportFile(result.filePaths[0])
        assertSender(event)
        return await imports.prepare(buffer)
      } finally { choosingImport = false }
    })
    ipcMain.handle('staithe:import-confirm', (event, token: unknown) => {
      assertSender(event); return imports.commit(z.uuid().parse(token))
    })
    ipcMain.handle('staithe:import-cancel', (event, token: unknown) => {
      assertSender(event); imports.cancel(z.uuid().parse(token))
    })
    ipcMain.handle('staithe:export', async (event, rawId: unknown, rawFormat: unknown, rawTarget: unknown) => {
      assertSender(event)
      const id = idSchema.parse(rawId)
      const format = z.enum(['bundle', 'markdown']).parse(rawFormat)
      const target = z.enum(['通用', 'NewMax', 'Claude Code', 'Codex']).parse(rawTarget)
      const session = (await library.list()).find(s => s.id === id)
      if (!session) throw new Error('未找到会话')
      const isBundle = format === 'bundle'
      const content = isBundle ? JSON.stringify(makeBundle(session), null, 2) : makeHandoff(session, target)
      if (isBundle && Buffer.byteLength(content) > MAX_BYTES) throw new Error('文本包超过 5 MB，无法保证重新导入；请改用 Markdown')
      const result = await dialog.showSaveDialog(window!, {
        title: '导出前请检查是否包含敏感内容', defaultPath: `pinekin-${id}.${isBundle ? 'staithe.json' : 'md'}`,
        filters: [{ name: isBundle ? 'Pinekin 会话包' : 'Markdown', extensions: [isBundle ? 'json' : 'md'] }],
      })
      if (result.canceled || !result.filePath) return false
      const file = await open(result.filePath, 'w', 0o600)
      try { await file.writeFile(content, 'utf8') } finally { await file.close() }
      return true
    })
    // 开发模式不注册系统协议；旧协议保留为兼容入口。
    if (app.isPackaged) {
      app.setAsDefaultProtocolClient('newmax-staithe')
      app.setAsDefaultProtocolClient('newmax-ember')
    }
    // 先将已有连接置为加载中，再创建窗口；扫描在后台继续，不阻塞首屏。
    // 配置读取失败仍会由 page/connections API 反馈给界面，不隐藏错误或覆盖配置。
    try { await sourceBrowser.restoreConnections() }
    catch (error) { console.error('恢复已授权来源失败：', error) }
    createWindow()
    app.on('activate', () => { if (!window) createWindow() })
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
