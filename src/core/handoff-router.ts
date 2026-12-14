import type { NativeTransferResult, SourceActionCapabilities } from './source-actions'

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
