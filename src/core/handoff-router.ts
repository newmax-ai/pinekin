import type { NativeTransferResult, RelayItem, SourceActionCapabilities } from './source-actions'
import { browsableSources, sourceNames, type BrowsableSource } from './sources'
import { shareClients, type ShareClient } from './mcp-config'

export interface TargetChoice { target: BrowsableSource; route: 'relay' | 'native' | 'share'; detail: string; ref?: string }
export function targetRoutes(targets: SourceActionCapabilities['targets'], related: RelayItem[], pairs: ShareClient[], source: string, share: boolean) {
  const choices: TargetChoice[] = []
  const seen = new Set<string>([source])
  for (const item of related) {
    const target = browsableSources.find(id => sourceNames[id] === item.app)
    if (!target || source === target) continue
    seen.add(target)
    if (item.available) choices.push({ target, route: 'relay', ref: item.ref, detail: `返回已有会话 · ${item.title}${item.workspace ? ' · ' + item.workspace : ''}` })
  }
  for (const target of targets) {
    if (seen.has(target.id) || !target.available || target.implemented === false || !['codex', 'newmax'].includes(target.id)) continue
    choices.push({ target: target.id, route: 'native', detail: '迁移到新会话 · 先选择项目' }); seen.add(target.id)
  }
  if (share) for (const target of shareClients) {
    if (seen.has(target)) continue
    const experimental = target === 'deepseek' || target === 'qwen-code'
    choices.push({ target, route: 'share', detail: `${experimental ? '实验 · ' : ''}${pairs.includes(target) ? '已配对' : '需配置 MCP'} · 需授权` })
  }
  return choices
}

export type RouteId = 'relay' | 'pair' | 'native' | 'share' | 'brief' | 'file'
interface Bridge { relay: boolean; native: boolean; share: boolean; brief?: boolean; file: boolean }
export function handoffRoutes(state: SourceActionCapabilities, bridge: Bridge) {
  const routes: { id: RouteId; label: string; detail: string }[] = []
  if (bridge.relay && state.hasRelay) routes.push({ id: 'relay', label: '返回关联会话', detail: '核对双方新增，再选择如何交接' })
  if (bridge.relay && !state.hasRelay) routes.push({ id: 'pair', label: '关联已有会话', detail: '从两端各自的当前进度开始' })
  const targets = state.targets.filter(t => t.available && t.implemented !== false && (t.id === 'newmax' || t.id === 'codex'))
  if (bridge.native && targets.length) routes.push({ id: 'native', label: '迁移到新会话', detail: targets.map(t => t.name).join('、') + ' · 需核对项目' })
  if (bridge.share && state.shareWorkspace) routes.push({ id: 'share', label: '允许 Agent 读取', detail: '限当前工作区和会话，需授权' })
  if (bridge.brief && bridge.file) routes.push({ id: 'brief', label: '预览工作简报', detail: '本地整理，保留原文编号' })
  if (bridge.file) routes.push({ id: 'file', label: '保存接续文件', detail: '完整可读文本，手动添加到其他 App' })
  return routes
}
export function nativeOutcome(result: Pick<NativeTransferResult, 'opened' | 'app'>) {
  if (!result.opened) return 'not-opened'
  return result.app === 'NewMax' ? 'selected' : 'open-requested'
}
