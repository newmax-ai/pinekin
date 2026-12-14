import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { sourceSchema, type BrowsableSource } from '../core/sources'
import type { HandoffInput } from '../core/handoff'
import type { SourceTransfer } from './source-transfer'
import type { TaskPurpose } from '../core/source-actions'

const key = z.string().regex(/^[a-f0-9]{64}$/)
const checkpoint = z.strictObject({ count: z.number().int().positive().max(100_000), digest: key, start: z.number().int().positive(), evidence: z.literal('user'), at: z.iso.datetime() })
const linkSchema = z.strictObject({
  assignment: z.strictObject({ senderOrigin: z.boolean(), purpose: z.enum(['implement', 'review']), state: z.enum(['waiting', 'returned', 'accepted']) }).optional(),
  createdAt: z.iso.datetime().optional(), originConfirmed: checkpoint.optional(), targetConfirmed: checkpoint.optional(),
  conversationId: z.uuid(), receipt: z.uuid(), from: sourceSchema, to: sourceSchema,
  manualTarget: z.strictObject({ count: z.number().int().positive().max(100_000), digest: key }).optional(),
  origin: key, target: key, count: z.number().int().positive().max(100_000), digest: key,
})
export type Link = z.infer<typeof linkSchema>
interface ManualEndpoint { key: string; source: BrowsableSource; count: number; digest: string }
const storeSchema = z.strictObject({ version: z.literal(1), links: z.array(linkSchema).max(10_000) })
const conflict = '本地会话关联冲突，未覆盖原记录。'

/** 只在主进程从已授权条目或目标回执计算。不同数据位置的同名、同 ID 会话不合并。 */
export function sessionKey(app: BrowsableSource, location: string, nativeId: string) {
  return createHash('sha256').update(JSON.stringify([app, location, nativeId])).digest('hex')
}
export function digest(messages: HandoffInput['messages'], count: number) {
  const hash = createHash('sha256')
  for (let i = 0; i < count; i++) hash.update(JSON.stringify([messages[i].role, messages[i].content])).update('\n')
  return hash.digest('hex')
}

/** 一个主进程共享一个实例；索引不是授权凭据，也不保存历史正文。 */
export class ConversationLinks {
  private readonly path: string
  private pending = Promise.resolve()
  constructor(root: string) { this.path = join(root, 'conversation-links.json') }

  private async read(): Promise<Link[]> {
    try {
      const before = await lstat(this.path)
      if (!before.isFile()) throw new Error('关联索引不是普通文件。')
      const handle = await open(this.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const stat = await handle.stat()
        if (!stat.isFile() || stat.ino !== before.ino || stat.dev !== before.dev || stat.size > 8 * 1024 * 1024) throw new Error('关联索引已变化或超限。')
        const { links } = storeSchema.parse(JSON.parse(await handle.readFile('utf8')))
        const targets = new Set<string>(), receipts = new Set<string>(), conversations = new Map<string, string>()
        for (const link of links) {
          const receipt = `${link.to}:${link.receipt}`
          if (targets.has(link.target) || receipts.has(receipt) || link.origin === link.target) throw new Error(conflict)
          targets.add(link.target); receipts.add(receipt)
          for (const endpoint of [link.origin, link.target]) {
            if (conversations.has(endpoint) && conversations.get(endpoint) !== link.conversationId) throw new Error(conflict)
            conversations.set(endpoint, link.conversationId)
          }
        }
        return links
      } finally { await handle.close() }
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error }
  }
  private mutate<T>(change: (links: Link[]) => T, guard = () => {}): Promise<T> {
    const operation = this.pending.then(async () => {
      const links = await this.read(), before = JSON.stringify(links)
      guard()
      const result = change(links)
      if (JSON.stringify(links) !== before) {
        const temporary = `${this.path}.${randomUUID()}.tmp`
        const text = JSON.stringify(storeSchema.parse({ version: 1, links }))
        if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw new Error('关联索引超过容量限制。')
        await writeFile(temporary, text, { flag: 'wx', mode: 0o600 })
        try { guard(); await rename(temporary, this.path) } finally { await rm(temporary, { force: true }) }
      }
      return result
    })
    this.pending = operation.then(() => {}, () => {})
    return operation
  }
  record(input: SourceTransfer, to: Link['to'], target: string, receipt: string) {
    return this.mutate(links => {
      const origin = key.parse(input.sessionKey), count = input.messages.length
      const previous = links.find(item => item.to === to && item.receipt === receipt)
      const fingerprint = digest(input.messages, count)
      if (previous) {
        if (previous.origin !== origin || previous.target !== target || previous.from !== input.source || previous.digest !== fingerprint || previous.count !== count) throw new Error(conflict)
        return previous.conversationId
      }
      if (target === origin || links.some(item => item.target === target || item.origin === target)) throw new Error(conflict)
      const conversationId = links.find(item => item.target === origin || item.origin === origin)?.conversationId ?? randomUUID()
      links.push({ conversationId, receipt, origin, target, from: input.source, to, count, digest: fingerprint, createdAt: new Date().toISOString() })
      return conversationId
    })
  }
  // 原生事务已经完成，索引故障不能把已创建的目标误报为创建失败。
  async track(input: SourceTransfer, to: Link['to'], location: string, nativeId: string, receipt: string) {
    try {
      await this.record(input, to, sessionKey(to, location, nativeId), receipt)
      return 'saved' as const
    } catch { return 'failed' as const }
  }
  remove(to: Link['to'], receipt: string) {
    return this.mutate(links => {
      const i = links.findIndex(item => item.to === to && item.receipt === receipt)
      if (i >= 0) links.splice(i, 1)
    })
  }
  manual(left: ManualEndpoint, right: ManualEndpoint, guard: () => void) {
    return this.mutate(links => {
      const existing = (endpoint: ManualEndpoint) => links.find(link => link.origin === endpoint.key || link.target === endpoint.key)
      if (left.key === right.key || left.source === right.source || existing(left) && existing(right)) throw new Error('不能重复关联或合并已有会话链。')
      const [a, b] = existing(right) ? [right, left] : [left, right]
      links.push({ conversationId: existing(a)?.conversationId ?? randomUUID(), receipt: randomUUID(), createdAt: new Date().toISOString(),
        origin: a.key, from: a.source, target: b.key, to: b.source, count: a.count, digest: a.digest,
        manualTarget: { count: b.count, digest: b.digest } })
    }, guard)
  }
  async allLinks() { await this.pending; return this.read() }
  async conversation(endpoint: string) {
    await this.pending
    const links = await this.read()
    const id = links.find(item => item.origin === endpoint || item.target === endpoint)?.conversationId
    return id ? links.filter(item => item.conversationId === id) : []
  }
  async related(endpoint: string) {
    await this.pending
    return (await this.read()).filter(item => item.origin === endpoint || item.target === endpoint)
  }
  async acceptTask(expected: Link, origin: boolean, guard: () => void) {
    return this.mutate(links => {
      const current = links.find(item => item.target === expected.target)
      if (!current || JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('关联已变化，请重新预览。')
      if (current.assignment?.state !== 'returned' || current.assignment.senderOrigin !== origin) throw new Error('仅发起方可以验收已带回的结果。')
      current.assignment.state = 'accepted'
    }, guard)
  }
  async updatePair(expected: Link, guard: () => void, confirmation?: { origin: boolean; count: number; digest: string; purpose?: TaskPurpose }) {
    return this.mutate(links => {
      const i = links.findIndex(item => item.target === expected.target)
      if (i < 0 || JSON.stringify(links[i]) !== JSON.stringify(expected)) throw new Error('关联已变化，请重新预览。')
      if (!confirmation) { links.splice(i, 1); return }
      const field = confirmation.origin ? 'originConfirmed' : 'targetConfirmed'
      const { count, digest } = confirmation
      const start = expected[field]?.count ?? (!confirmation.origin && expected.manualTarget ? expected.manualTarget.count : expected.count)
      if (count <= start) throw new Error('不能重复确认。')
      const task = links[i].assignment
      if (confirmation.purpose === 'result') {
        if (!task || task.state !== 'waiting' || task.senderOrigin === confirmation.origin) throw new Error('当前方向不能带回结果。')
        task.state = 'returned'
      } else if (confirmation.purpose) {
        if (task && task.state !== 'accepted') throw new Error('请先完成当前接力。')
        links[i].assignment = { senderOrigin: confirmation.origin, purpose: confirmation.purpose, state: 'waiting' }
      }
      links[i][field] = { count, digest, start, evidence: 'user', at: new Date().toISOString() }
    }, guard)
  }
  async incoming(target: string) {
    await this.pending
    return (await this.read()).find(item => item.target === target)
  }
  async delta(input: HandoffInput & { sessionKey?: string }) {
    const link = input.sessionKey && await this.incoming(input.sessionKey)
    if (!link || link.manualTarget || link.to !== input.source) throw new Error('没有可用的迁移关联，请重新选择会话。')
    if (input.messages.length < link.count || digest(input.messages, link.count) !== link.digest) {
      throw new Error('迁入的历史已变化或不完整，无法确定新增范围。请检查原文或另行保存完整接续文件。')
    }
    if (input.messages.length === link.count) throw new Error('迁移后没有新增的可读文本。')
    return { ...input, title: '迁移后新增文本', messages: input.messages.slice(link.count), baseline: link.count }
  }
}
