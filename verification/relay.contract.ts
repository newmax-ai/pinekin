import { it, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { writeFile, lstat, readdir } from 'node:fs/promises'
import { ConversationLinks, sessionKey } from '../src/main/conversation-links'
import { SourceBrowser } from '../src/main/source-browser'
import { NewMaxTarget } from '../src/main/newmax-target'
import { CodexTarget } from '../src/main/codex-target'
import { buildCodexRollout, verifyCodexThread } from '../src/main/codex-target-format'
import { readCodexThread, codexVersion } from '../src/main/codex-target-runtime'
import { withLab } from './relay-lab'

it('跨进程：合成 Codex → NewMax 正式服务 → 隔离 Codex，不冒充桌面确认', async () => {
  await withLab(async ({ data, profile, logs, workspace, sandbox, binary }) => {
    const messages = [{ role: 'user' as const, content: `合成标记 ${randomUUID()}` }, { role: 'assistant' as const, content: '青色松果\n保留空格  ' }]
    const version = await codexVersion(binary, sandbox)
    await writeFile(join(logs, 'synthetic.jsonl'), buildCodexRollout({ id: randomUUID(), cwd: workspace, title: '专用合成会话', timestamp: new Date().toISOString(), version, messages }))
    const source = new SourceBrowser(profile, { home: profile, env: {} }), links = new ConversationLinks(profile)
    const input = await source.connect('codex', logs); await source.waitForScan(input.id)
    const [entry] = (await source.page({ source: 'codex' })).items, original = await source.transfer(entry.id)
    expect(original.messages).toEqual(messages)
    const target = new NewMaxTarget({ storePath: profile, links, defaultDataPath: data, chooseDirectory: async () => null })
    const info = await target.inspect('automatic')
    expect(info?.dataPath).toBe(data); await target.configure(info!.token!)
    const projects = await target.listProjects(entry.id)
    const project = projects.projects.find(item => item.path === workspace)
    expect(project).toBeDefined()
    const selected = await target.chooseProject(entry.id, project!.id)
    const send = () => target.continue(entry.id, original, async () => { await source.read(entry.id, { snapshot: original.snapshot, offset: 0, textOffset: 0 }) }, selected!.token)
    const created = await send(), db = join(data, 'newmax.db')
    try {
      expect(created).toMatchObject({ status: 'created', opened: false, link: 'saved', messageCount: 2 })
      expect(await send()).toMatchObject({ status: 'existing', receipt: created.receipt, threadId: created.threadId })
      expect((await readdir(join(data, 'backups/native-transfer'))).length).toBeGreaterThan(0)
      const nm = await source.connect('newmax', db); await source.waitForScan(nm.id)
      const rows = (await source.page({ source: 'newmax' })).items
      expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ workspace, sourceSessionId: created.threadId })
      const back = await source.transfer(rows[0].id)
      expect(back.messages).toEqual(messages); expect(back.sessionKey).toBe(sessionKey('newmax', db, created.threadId))
      const codex = CodexTarget.create(profile, { links, handler: async () => 'Codex', openExternal: async () => { throw Error('测试禁止系统深链') } })
      await codex.configure(binary, join(sandbox, 'codex'))
      const { dev, ino } = await lstat(workspace)
      const result = await codex.continue(rows[0].id, back, async () => { await source.read(rows[0].id, { snapshot: back.snapshot, offset: 0, textOffset: 0 }) }, { path: workspace, dev, ino })
      try {
        expect(result).toMatchObject({ status: 'created', opened: false, link: 'saved' })
        for (let i = 0; i < 2; i++) verifyCodexThread(await readCodexThread(binary, sandbox, result.threadId), result.threadId, messages, workspace)
        expect(await links.conversation(back.sessionKey!)).toHaveLength(2)
        console.info(`Codex ${version}：两次独立回读通过。未启动 GUI，未调用模型。`)
      } finally { await codex.rollback(result.receipt) }
    } finally { await target.rollback(created.receipt) }
    const [nm] = (await source.connections()).filter(item => item.source === 'newmax')
    await source.refresh(nm.id); await source.waitForScan(nm.id)
    expect((await source.page({ source: 'newmax' })).items).toHaveLength(0)
    expect(await links.related(original.sessionKey!)).toHaveLength(0)
  })
})
