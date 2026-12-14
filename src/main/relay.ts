import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { buildHandoff } from '../core/handoff'
import { entryIdSchema, sourceNames, type SourceEntry } from '../core/sources'
import type { ConversationNode, ConversationSegment, RelayEvent, RelayItem, RelayPreview } from '../core/source-actions'
import { relayBrief } from '../core/relay-brief'
import { workClues } from '../core/context-engine'
import { taskLabels, taskPurposes, type TaskPurpose } from '../core/source-actions'
import { ConversationLinks, digest, type Link } from './conversation-links'
import type { SourceBrowser } from './source-browser'
import type { SourceTransfer } from './source-transfer'
import type { SourceActions } from './source-actions'

type Guard = () => void
interface Dependencies {
  links: ConversationLinks
  source: Pick<SourceBrowser, 'getEntry' | 'sessionKeyFor' | 'linkedEntries' | 'transfer'>
  openOriginal: SourceActions['openOriginal']
  canOpen(entry: SourceEntry): Promise<boolean>
  newmax?: { configured(): Promise<boolean>; reopen(receipt: string, threadId: string, guard: Guard): Promise<{ status: 'selected'; app: string }> }
  save(text: string, guard: () => Promise<void>): Promise<boolean>
}
interface Plan {
  id: string; ref: string; expires: number; saved: boolean; identities: string; link: Link; origin: boolean
  sender: Stamp; peer: Stamp; conflict: boolean; canOpen: boolean; repeated: boolean; purpose?: TaskPurpose
}
type Stamp = { count: number; digest: string }
const changed = '会话、工作区或交接进度已变化，请重新预览。'
function stamp(input: SourceTransfer): Stamp {
  return { count: input.messages.length, digest: digest(input.messages, input.messages.length) }
}
function checkPrefix(input: SourceTransfer, prior: Stamp) {
  if (input.messages.length < prior.count || digest(input.messages, prior.count) !== prior.digest) throw new Error(changed)
}
function summary(input: SourceTransfer, prior: Stamp) {
  checkPrefix(input, prior)
  const text = input.messages[prior.count]?.content ?? ''
  return { count: input.messages.length - prior.count, sample: text.length > 200 ? text.slice(0, 200) + '…' : text }
}
function describe(link: Link, origin: boolean, peer?: SourceEntry): RelayItem {
  return { ref: link.receipt, app: sourceNames[origin ? link.to : link.from], available: !!peer,
    title: peer?.title ?? '未定位到唯一的已授权会话', workspace: peer?.workspace }
}

/** 只保存短期预览凭据和指纹；授权、工作区、关联和文本在动作时重新核对。 */
export class RelayService {
  private plans = new Map<string, Plan>()
  private generation = 0
  private working = false
  constructor(private readonly deps: Dependencies) {}
  private pairing?: { id: string; other: string; token: string; expires: number; signature: string }
  clear() { this.generation++; this.plans.clear(); this.pairing = undefined }
  private async pairingSnapshot(id: string, other: string, guard: Guard) {
    const source = this.deps.source
    const read = async (entryId: string) => {
      guard()
      const entry = await source.getEntry(entryId), key = source.sessionKeyFor(entry)
      if (entry.kind && entry.kind !== 'conversation') throw new Error('仅支持主会话。')
      const input = await source.transfer(entryId, guard)
      guard()
      if (key !== input.sessionKey || entry.source !== input.source) throw new Error(changed)
      const point = { key, source: entry.source, ...stamp(input) }
      const side = { app: sourceNames[entry.source], title: entry.title, workspace: entry.workspace, count: point.count }
      return { point, side, connection: entry.connectionId }
    }
    if (id === other) throw new Error('不能关联自身。')
    const left = await read(id), right = await read(other)
    if (left.point.source === right.point.source) throw new Error('请选择另一个 App 的会话。')
    const entries = source.linkedEntries(new Set([left.point.key, right.point.key]))
    if (entries.get(left.point.key)?.id !== id || entries.get(right.point.key)?.id !== other) throw new Error('来源身份不唯一或已断开。')
    return { left, right, signature: JSON.stringify([left, right]) }
  }
  async preparePair(id: string, other: string, guard: Guard = () => {}) {
    const generation = this.generation
    const { left, right, signature } = await this.pairingSnapshot(id, other, guard)
    if (generation !== this.generation) throw new Error(changed)
    const token = randomUUID()
    this.pairing = { id, other, token, signature, expires: Date.now() + 300_000 }
    return { token, left: left.side, right: right.side }
  }
  async link(id: string, token: string, guard: Guard = () => {}) {
    const plan = this.pairing
    if (!plan || plan.id !== id || plan.token !== token) throw new Error('请重新选择要关联的会话。')
    const check = () => {
      guard()
      if (this.pairing !== plan || plan.expires <= Date.now()) throw new Error('关联预览已过期。')
    }
    check()
    const { left, right, signature } = await this.pairingSnapshot(id, plan.other, check)
    if (signature !== plan.signature) throw new Error(changed)
    await this.deps.links.manual(left.point, right.point, check)
    if (this.pairing === plan) this.pairing = undefined
  }
  private async relations(id: string) {
    const source = this.deps.source
    const local = await source.getEntry(id), key = source.sessionKeyFor(local)
    const links = await this.deps.links.related(key)
    return { key, links }
  }
  async list(id: string): Promise<RelayItem[]> {
    const { key, links } = await this.relations(id)
    const loaded = this.deps.source.linkedEntries(new Set(links.map(link => key === link.origin ? link.target : link.origin)))
    return links.map(link => describe(link, link.origin === key, loaded.get(link.origin === key ? link.target : link.origin)))
  }
  async groups(): Promise<ConversationNode[][]> {
    const links = await this.deps.links.allLinks()
    if (!links.length) return []
    const entries = this.deps.source.linkedEntries(new Set(links.flatMap(l => [l.origin, l.target])))
    const children = new Map<string, Link[]>(), incoming = new Map<string, Link>()
    for (const link of links) {
      if (entries.get(link.origin)?.source !== link.from || entries.get(link.target)?.source !== link.to) continue
      if (!children.has(link.origin)) children.set(link.origin, [])
      children.get(link.origin)!.push(link); incoming.set(link.target, link)
    }
    const groups: ConversationNode[][] = []
    for (const key of children.keys()) {
      if (incoming.has(key)) continue
      const group: ConversationNode[] = [], queue = new Set([key])
      for (const current of queue) {
        const edge = incoming.get(current)
        group.push({ entry: entries.get(current)!, parentId: edge && entries.get(edge.origin)!.id, manual: !!edge?.manualTarget })
        for (const child of children.get(current) ?? []) queue.add(child.target)
      }
      groups.push(group)
    }
    return groups.sort((a, b) => b[0].entry.updatedAt.localeCompare(a[0].entry.updatedAt))
  }
  async segment(root: string, id: string, offset: number, snapshot?: string, guard: Guard = () => {}): Promise<ConversationSegment> {
    const locate = async () => {
      const node = (await this.groups()).find(group => group[0].entry.id === root)?.find(item => item.entry.id === id)
      if (!node) throw new Error('会话已断开或不属于当前对话。')
      guard(); return node
    }
    const node = await locate(), source = this.deps.source
    const input = await source.transfer(id, guard)
    if (input.sessionKey !== source.sessionKeyFor(node.entry) || (offset && !snapshot)) throw new Error(changed)
    let folded = 0
    const link = node.parentId && input.sessionKey ? await this.deps.links.incoming(input.sessionKey) : undefined
    if (node.parentId && !node.manual && input.sessionKey) {
      const parent = await source.transfer(node.parentId, guard)
      if (link && parent.sessionKey === link.origin && [input, parent].every(item => item.messages.length >= link.count && digest(item.messages, link.count) === link.digest)) folded = link.count
    }
    const current = await locate()
    if (current.parentId !== node.parentId || current.manual !== node.manual || source.sessionKeyFor(current.entry) !== input.sessionKey) throw new Error(changed)
    const revision = `${input.snapshot}:${folded}`
    if (snapshot !== undefined && revision !== snapshot) throw new Error(changed)
    const start = folded + offset
    const messages = input.messages.slice(start, start + 25).map(({ role, content }, i) => {
      const excerpt = Array.from(content.slice(0, 4096)).slice(0, 2048).join('')
      return { number: start + i + 1, role, content: excerpt, clipped: excerpt.length !== content.length }
    })
    const work: ConversationSegment['work'] = { clues: workClues(input, folded), checkpoints: [] }
    if (link) {
      if (!current.parentId || source.sessionKeyFor(await source.getEntry(current.parentId)) !== link.origin) throw new Error(changed)
      const from = sourceNames[link.from], to = sourceNames[link.to]
      const task = link.assignment
      if (task) work.task = { from: task.senderOrigin ? from : to, to: task.senderOrigin ? to : from, state: task.state, purpose: task.purpose }
      for (const [point, app] of [[link.originConfirmed, from], [link.targetConfirmed, to]] as const) {
        if (point) work.checkpoints.push({ app, count: point.count, at: point.at })
      }
    }
    guard()
    return { messages, work, snapshot: revision, folded, next: start + messages.length < input.messages.length ? offset + messages.length : undefined }
  }
  async timeline(id: string): Promise<RelayEvent[]> {
    const source = this.deps.source, key = source.sessionKeyFor(await source.getEntry(id))
    const links = await this.deps.links.conversation(key)
    if (!links.length) return []
    const entries = source.linkedEntries(new Set(links.flatMap(link => [link.origin, link.target])))
    // 解除关联可能将同一历史 ID 分成多组，只有当前仍连通且授权的记录可见。
    const adjacency = new Map<string, Link[]>()
    for (const link of links) {
      if (entries.get(link.origin)?.source !== link.from || entries.get(link.target)?.source !== link.to) continue
      for (const node of [link.origin, link.target]) {
        if (!adjacency.has(node)) adjacency.set(node, [])
        adjacency.get(node)!.push(link)
      }
    }
    const reachable = new Set([key])
    for (const node of reachable) for (const link of adjacency.get(node) ?? []) {
      reachable.add(link.origin); reachable.add(link.target)
    }
    const events: RelayEvent[] = [], branches = new Map<string, number>()
    for (const link of links) {
      if (!reachable.has(link.origin) || !reachable.has(link.target)) continue
      const branch = branches.size + 1, parent = branches.get(link.origin)
      branches.set(link.target, branch)
      const from = sourceNames[link.from], to = sourceNames[link.to]
      events.push({ branch, parent, kind: link.manualTarget ? 'manual' : 'migration', from, to, at: link.createdAt, count: link.count })
      for (const [point, reverse] of [[link.originConfirmed, false], [link.targetConfirmed, true]] as const) {
        if (point) events.push({ branch, parent, kind: 'confirmation', from: reverse ? to : from, to: reverse ? from : to, at: point.at, count: point.count - point.start })
      }
    }
    return events.sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
  }
  private async select(id: string, ref: string) {
    const { key, links } = await this.relations(id)
    const matches = links.filter(link => link.receipt === ref)
    if (matches.length !== 1) throw new Error('找不到唯一的本机关联，请刷新。')
    return { link: matches[0], origin: matches[0].origin === key }
  }
  async unlink(id: string, ref: string, guard: Guard = () => {}) {
    const { link } = await this.select(id, ref)
    await this.deps.links.updatePair(link, guard)
    for (const [key, plan] of this.plans) if (plan.ref === ref) this.plans.delete(key)
  }
  private async pair(id: string, ref: string) {
    const { link, origin } = await this.select(id, ref)
    const entries = this.deps.source.linkedEntries(new Set([link.origin, link.target]))
    const a = entries.get(link.origin), b = entries.get(link.target)
    if (!a || !b || a.source !== link.from || b.source !== link.to || (origin ? a : b).id !== id) {
      throw new Error('双方需授权且身份唯一。请刷新来源，检查会话是否重复、未加载或已断开。')
    }
    const identities = JSON.stringify([link, ...[a, b].map(item => [item.id, item.connectionId, item.sourceSessionId, item.workspace, item.project])])
    return { link, origin, identities, local: origin ? a : b, peer: origin ? b : a }
  }
  private async readPair(id: string, ref: string, guard: Guard) {
    const pair = await this.pair(id, ref)
    guard()
    const read = async (entry: SourceEntry, key: string) => {
      const input = await this.deps.source.transfer(entry.id, guard)
      guard()
      if (input.sessionKey !== key || input.source !== entry.source) throw new Error(changed)
      return input
    }
    const { link, origin } = pair
    const local = await read(pair.local, origin ? link.origin : link.target)
    const peer = await read(pair.peer, origin ? link.target : link.origin)
    if ((await this.pair(id, ref)).identities !== pair.identities) throw new Error(changed)
    guard()
    return { pair, local, peer }
  }
  async preview(id: string, ref: string, guard: Guard = () => {}): Promise<RelayPreview> {
    const generation = this.generation
    const { pair, local, peer } = await this.readPair(id, ref, guard)
    const { origin, link, identities } = pair
    const prior = origin ? link.originConfirmed ?? link : link.targetConfirmed ?? link.manualTarget ?? link
    const received = origin ? link.targetConfirmed : link.originConfirmed
    const current = summary(local, prior), other = summary(peer, received ?? (origin ? link.manualTarget ?? link : link))
    // 比较上次反向交接的整段，不能靠首句猜测或直接删除疑似重复的用户输入。
    const size = received ? received.count - received.start : 0
    const repeated = !!received && size > 0 && current.count >= size &&
      digest(local.messages.slice(prior.count, prior.count + size), size) === digest(peer.messages.slice(received.start, received.count), size)
    const canOpen = pair.peer.source === 'newmax' && this.deps.newmax
      ? origin && !link.manualTarget && !!pair.peer.sourceSessionId && await this.deps.newmax.configured().catch(() => false)
      : await this.deps.canOpen(pair.peer)
    guard()
    if (generation !== this.generation) throw new Error(changed)
    const token = randomUUID(), now = Date.now()
    for (const [key, plan] of this.plans) if (plan.expires <= now) this.plans.delete(key)
    if (this.plans.size >= 64) this.plans.delete(this.plans.keys().next().value!)
    let pending: RelayPreview['pending']
    for (const [key, plan] of this.plans) {
      if (!plan.saved || plan.id !== id || plan.identities !== identities) continue
      // 旧文件对应的前缀已被改写时，只废弃该确认资格，不阻塞新的预览。
      if (local.messages.length < plan.sender.count || peer.messages.length < plan.peer.count ||
        digest(local.messages, plan.sender.count) !== plan.sender.digest || digest(peer.messages, plan.peer.count) !== plan.peer.digest) {
        this.plans.delete(key)
        continue
      }
      pending = { token: key, count: plan.sender.count - prior.count, ...(plan.purpose && { purpose: plan.purpose }) }
    }
    this.plans.set(token, { id, ref, link, origin, identities, canOpen, repeated, expires: now + 15 * 60_000, saved: false,
      sender: stamp(local), peer: stamp(peer), conflict: current.count > 0 && other.count > 0 })
    const assignment: RelayPreview['assignment'] = link.assignment && { state: link.assignment.state, purpose: link.assignment.purpose,
      role: link.assignment.senderOrigin === origin ? 'sender' : 'receiver' }
    return { ...describe(link, origin, pair.peer), token, ...current, canOpen, repeated, pending, assignment, peerCount: other.count, peerSample: other.sample }
  }
  private async execute<T>(id: string, token: string, guard: Guard, confirm: boolean,
    run: (plan: Plan, input: SourceTransfer, peer: SourceEntry, check: Guard) => Promise<T>) {
    if (this.working) throw new Error('正在处理交接，请稍候。')
    const plan = this.plans.get(token)
    if (!plan || plan.id !== id) throw new Error('预览无效，请重新选择会话。')
    const check = () => {
      guard()
      if (this.plans.get(token) !== plan || plan.expires <= Date.now()) throw new Error('预览已过期，请重新选择会话。')
    }
    check()
    if (plan.repeated) throw new Error('检测到可能重复的交接内容，请人工核对。')
    if (plan.conflict) throw new Error('双端均有新增，请先人工核对分支。')
    if (confirm && !plan.saved) throw new Error('请先保存本次交接文件。')
    this.working = true
    try {
      const { pair, local, peer } = await this.readPair(id, plan.ref, check)
      if (plan.identities !== pair.identities || !confirm && (plan.sender.count !== local.messages.length || plan.peer.count !== peer.messages.length)) throw new Error(changed)
      // 用户核实接收时允许追加新轮次，但只能确认已导出的前缀，不能吞掉期间新增的内容。
      checkPrefix(local, plan.sender); checkPrefix(peer, plan.peer)
      return await run(plan, local, pair.peer, check)
    } finally { this.working = false }
  }
  open(id: string, token: string, guard: Guard = () => {}) {
    return this.execute(id, token, guard, false, async (plan, _, peer, check) => {
      if (!plan.canOpen) throw new Error('此会话不支持定位，请手动打开。')
      if (peer.source === 'newmax' && this.deps.newmax) {
        if (!plan.origin || plan.link.manualTarget || !peer.sourceSessionId) throw new Error('请在 NewMax 手动定位。')
        return this.deps.newmax.reopen(plan.link.receipt, peer.sourceSessionId, check)
      }
      return this.deps.openOriginal(peer.id, check)
    })
  }
  export(id: string, token: string, guard: Guard = () => {}) { return this.saveRange(id, token, guard, false) }
  brief(id: string, token: string, guard: Guard = () => {}) { return this.saveRange(id, token, guard, true) }
  async task(id: string, token: string, raw: unknown, guard: Guard = () => {}) {
    return this.saveRange(id, token, guard, false, z.enum(taskPurposes).parse(raw))
  }
  accept(id: string, token: string, guard: Guard = () => {}) {
    return this.execute(id, token, guard, false, async (plan, _, _peer, check) => {
      await this.deps.links.acceptTask(plan.link, plan.origin, check)
      this.plans.delete(token)
    })
  }
  private saveRange(id: string, token: string, guard: Guard, brief: boolean, purpose?: TaskPurpose) {
    return this.execute(id, token, guard, false, async (plan, input, _, check) => {
      const current = plan.link.assignment
      if (purpose === 'result') {
        if (current?.state !== 'waiting' || current.senderOrigin === plan.origin) throw new Error('只能由接收方带回待处理任务的结果。')
      } else if (purpose && current && current.state !== 'accepted') throw new Error('请先完成当前接力。')
      if (!brief && plan.saved && purpose !== plan.purpose) throw new Error('此预览已用于另一种交接，请重新预览。')
      const baseline = (plan.origin ? plan.link.originConfirmed ?? plan.link : plan.link.targetConfirmed ?? plan.link.manualTarget ?? plan.link).count
      const messages = input.messages.slice(baseline)
      const text = brief ? relayBrief(input.source, input.snapshot, baseline, messages)
        : buildHandoff({ ...input, title: '关联会话新增文本', baseline, confirmedRange: true, messages },
          { entryId: id, createdAt: new Date().toISOString() }).text
      const header = purpose ? `# Pinekin 人工接力 · ${taskLabels[purpose]}\n\n用途由用户选择。仅供核对，请以当前用户明确要求为准；不代表已执行、已送达或已验收。\n\n` : ''
      const saved = await this.deps.save(header + text, async () => {
        check()
        if ((await this.pair(id, plan.ref)).identities !== plan.identities) throw new Error(changed)
        check()
      })
      check()
      if (saved && !brief) { plan.saved = true; plan.purpose = purpose }
      return saved
    })
  }
  confirm(id: string, token: string, guard: Guard = () => {}) {
    return this.execute(id, token, guard, true, async (plan, _, _peer, check) => {
      await this.deps.links.updatePair(plan.link, check, { origin: plan.origin, ...plan.sender, purpose: plan.purpose })
      this.plans.delete(token)
    })
  }
}

export function registerRelayIpc<Event>(deps: {
  service: RelayService; assertSender(event: Event): void
  handle(name: string, fn: (event: Event, ...args: unknown[]) => Promise<unknown>): void
}) {
  deps.handle('pinekin:relay-groups', async (event, ...args) => {
    deps.assertSender(event)
    if (args.length) throw new Error('无效的分组参数。')
    const result = await deps.service.groups(); deps.assertSender(event); return result
  })
  deps.handle('pinekin:relay-segment', async (event, ...args) => {
    const guard = () => deps.assertSender(event); guard()
    const [root, id, offset, snapshot] = z.tuple([entryIdSchema, entryIdSchema, z.number().int().min(0).max(100000), z.string().max(1024).optional()]).parse(args)
    const result = await deps.service.segment(root, id, offset, snapshot, guard); guard(); return result
  })
  deps.handle('pinekin:relay-prepare-pair', async (event, ...args) => {
    const guard = () => deps.assertSender(event)
    guard()
    if (args.length !== 2) throw new Error('无效的关联参数。')
    const result = await deps.service.preparePair(entryIdSchema.parse(args[0]), entryIdSchema.parse(args[1]), guard)
    guard(); return result
  })
  deps.handle('pinekin:relay-task', async (event, ...args) => {
    const guard = () => deps.assertSender(event); guard()
    const [id, token, purpose] = z.tuple([entryIdSchema, z.uuid(), z.enum(taskPurposes)]).parse(args)
    const saved = await deps.service.task(id, token, purpose, guard); guard(); return saved
  })
  for (const action of ['list', 'timeline', 'preview', 'open', 'export', 'brief', 'confirm', 'unlink', 'link', 'accept'] as const) {
    deps.handle(`pinekin:relay-${action}`, async (event, ...args) => {
      const guard = () => deps.assertSender(event)
      guard()
      const single = action === 'list' || action === 'timeline'
      if (args.length !== (single ? 1 : 2)) throw new Error('无效的会话交接参数。')
      const id = entryIdSchema.parse(args[0])
      const result = single ? await deps.service[action](id) : await deps.service[action](id, z.uuid().parse(args[1]), guard)
      guard()
      return result
    })
  }
}
