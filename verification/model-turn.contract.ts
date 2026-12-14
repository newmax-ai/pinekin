import { it, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { McpShare } from '../src/main/mcp-share'
import { SourceBrowser } from '../src/main/source-browser'
import { startTurns } from './turn-lab'

it('同一 Codex 线程三轮：NewMax 原文进入模型请求、增量不重复、撤销后拒绝', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pk-turn-'))), cwd = join(root, 'work')
  const path = join(root, 'newmax.db'), db = new DatabaseSync(path)
  const source = new SourceBrowser(join(root, 'pinekin'), { home: root, env: {} })
  const share = new McpShare(source)
  let turns: Awaited<ReturnType<typeof startTurns>> | undefined
  try {
    await mkdir(cwd)
    db.exec(`CREATE TABLE conversations(id TEXT PRIMARY KEY,title TEXT,source TEXT,created_at INTEGER,updated_at INTEGER,forked_from_id TEXT,is_private INTEGER,message_count INTEGER,workspace_id TEXT);
      CREATE TABLE workspaces(id TEXT PRIMARY KEY,path TEXT,name TEXT);
      CREATE TABLE messages(seq INTEGER,id TEXT,conversation_id TEXT,role TEXT,content TEXT,timestamp INTEGER,data TEXT);
      INSERT INTO conversations VALUES('one','合成接续','app',1,1,NULL,0,0,'w')`)
    db.prepare('INSERT INTO workspaces VALUES(?,?,?)').run('w', cwd, '合成工作区')
    const add = (seq: number, content: string) => {
      const message = { id: `m${seq}`, role: 'user', timestamp: seq + 1, content }
      db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?,?)').run(seq, message.id, 'one', 'user', content, message.timestamp, JSON.stringify(message))
      db.prepare('UPDATE conversations SET message_count=?,updated_at=?').run(seq + 1, seq + 1)
    }
    const first = randomUUID(), second = randomUUID(), revoked = randomUUID()
    add(0, `代号 ${first}，主色松绿色，仅本地保存`)
    const con = await source.connect('newmax', path); await source.waitForScan(con.id)
    const [entry] = (await source.page({})).items
    expect(entry.workspace).toBe(cwd)
    const grant = await share.grant(entry.id, 'codex')
    turns = await startTurns(root, cwd, grant)
    const a = await turns.run('通过 Pinekin 读取先前的项目约束。', 'pinekin_get_context', {})
    expect(a.before).not.toContain(first); expect(a.output).toContain(first); expect(a.output).toContain('松绿色')
    expect(a.output).toContain('仅本地保存'); expect(a.reply).toContain(first)
    expect(a.cursor).toBeTruthy()
    const threadId = turns.threadId
    expect(threadId).toBeTruthy()
    await turns.close(); turns = undefined
    turns = await startTurns(root, cwd, grant, threadId)
    expect(turns.threadId).toBe(threadId)
    add(1, `新增要求 ${second}`)
    await source.refresh(con.id); await source.waitForScan(con.id)
    const b = await turns.run('通过 Pinekin 只读取新增要求。', 'pinekin_get_changes', { cursor: a.cursor })
    expect(b.before).toContain(first); expect(b.before).not.toContain(second)
    expect(b.output).toContain(second); expect(b.output).not.toContain(first)
    expect(b.reply).toContain(second); expect(b.cursor).toBeTruthy()
    expect(share.status()?.calls).toEqual(['pinekin_get_context', 'pinekin_get_changes'])
    share.clear(); add(2, revoked)
    const c = await turns.run('再次检查新增内容。', 'pinekin_get_changes', { cursor: b.cursor })
    expect(c.output).not.toContain(revoked); expect(c.output).toMatch(/无法读取|error|失败/i); expect(c.cursor).toBeUndefined()
  } finally { await turns?.close(); share.clear(); db.close(); await rm(root, { recursive: true, force: true }) }
})
