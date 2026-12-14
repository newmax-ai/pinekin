import { z } from 'zod'
import type { BrowsableSource } from './sources'
import type { HandoffAPI } from './handoff'

export interface SourceActionAvailability {
  available: boolean
  app: string
  reason?: string
}
export interface SourceNativeTarget {
  id: BrowsableSource; name: string; configured?: boolean
  // 注册适配与运行时可用性分开；配置失败不等于未实现。旧主进程可能没有此字段。
  implemented?: boolean
  // 旧主进程缺少此字段时，只兼容已有的 Codex 适配，不推断其他目标可写。
  available?: boolean; reason?: string; destinationKind?: 'folder' | 'workspace'
}
export interface RelayItem {
  ref: string; app: string; title: string; workspace?: string; available: boolean
}
export const taskPurposes = ['implement', 'review', 'result'] as const
export type TaskPurpose = typeof taskPurposes[number]
export const taskLabels = { implement: '开发实现', review: '代码审查', result: '带回结果' } as const
export interface RelayPreview extends RelayItem {
  assignment?: { role: 'sender' | 'receiver'; purpose: 'implement' | 'review'; state: 'waiting' | 'returned' | 'accepted' }
  repeated?: boolean; pending?: { token: string; count: number; purpose?: TaskPurpose }
  token: string; count: number; peerCount: number; sample: string; peerSample: string; canOpen: boolean
}
export interface RelayEvent {
  from: string; to: string; at?: string; count: number; branch: number; parent?: number; kind: 'migration' | 'confirmation' | 'manual'
}
export interface PairSide { app: string; title: string; workspace?: string; count: number }
export interface PairPreview { token: string; left: PairSide; right: PairSide }
export interface ConversationNode { entry: import('./sources').SourceEntry; parentId?: string; manual?: boolean }
export interface WorkContext {
  task?: { from: string; to: string; purpose: 'implement' | 'review'; state: 'waiting' | 'returned' | 'accepted' }
  checkpoints: { app: string; count: number; at: string }[]
  clues: { label: string; number: number; line: number; role: string; text: string }[]
}
export interface ConversationSegment {
  work: WorkContext
  folded: number; snapshot: string; next?: number
  messages: { number: number; role: string; content: string; clipped: boolean }[]
}
export interface RelayAPI {
  conversationGroups?(): Promise<ConversationNode[][]>
  conversationSegment?(root: string, id: string, offset: number, snapshot?: string): Promise<ConversationSegment>
  preparePair?(id: string, other: string): Promise<PairPreview>
  linkPair?(id: string, token: string): Promise<void>
  relayTimeline?(id: string): Promise<RelayEvent[]>
  exportBrief?(id: string, token: string): Promise<boolean>
  listRelay(id: string): Promise<RelayItem[]>
  previewRelay(id: string, ref: string): Promise<RelayPreview>
  openRelay(id: string, token: string): Promise<{ status: 'requested' | 'selected'; app: string }>
  exportRelay(id: string, token: string): Promise<boolean>
  exportTask?(id: string, token: string, purpose: TaskPurpose): Promise<boolean>
  acceptTask?(id: string, token: string): Promise<void>
  confirmRelay(id: string, token: string): Promise<void>
  unlinkRelay(id: string, ref: string): Promise<void>
}
export interface SourceActionCapabilities {
  shareWorkspace?: string
  hasRelay?: boolean
  canExportDelta?: boolean
  original: SourceActionAvailability
  // 仅已注册原生目标；是否可创建由 available 明确说明，不由来源连接推断。
  targets: SourceNativeTarget[]
}
export interface NativeTransferResult {
  link?: 'saved' | 'failed'
  status: 'created' | 'existing'; receipt: string; threadId: string; app: string; messageCount: number; opened: boolean; error?: string
}
export interface CodexTransferResult extends NativeTransferResult { app: 'Codex' }
export type CodexSetupMode = 'automatic' | 'directory' | 'application'
export const targetSetupModeSchema = z.enum(['automatic', 'directory', 'application'])
export const continueDestinationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('standalone') }),
  z.strictObject({ kind: z.literal('project'), token: z.uuid() }),
])
export type NativeContinueDestination = z.infer<typeof continueDestinationSchema>
export interface NativeTargetPreview {
  app: string; applicationPath?: string; applicationName?: string; dataPath: string; token?: string; configured: boolean
  locationSource: 'saved' | 'default' | 'environment' | 'custom'
  canChooseApplication: boolean; reason?: string
}
export interface CodexTargetPreview extends NativeTargetPreview { app: 'Codex' }
export interface CodexProjectPreview { token: string; path: string; name: string }
export interface CodexSavedProject { id: string; name: string; path: string; reason?: string }
export interface CodexProjectList { projects: CodexSavedProject[]; warning?: string }
export type CodexContinueDestination = NativeContinueDestination
export interface McpAPI {
  mcpStatus(): Promise<{ id: string; caller: string; expires: number; calls?: string[]; size?: number } | null>
  mcpGrantProject?(id: string, caller: import('./mcp-config').ShareClient, extra: string[]): Promise<{ config: string; expires: number }>
  mcpPairs?(): Promise<import('./mcp-config').ShareClient[]>
  mcpPair?(caller: import('./mcp-config').ShareClient): Promise<string>
  mcpForget?(caller: import('./mcp-config').ShareClient): Promise<void>
  mcpGrant(id: string, caller: import('./mcp-config').ShareClient): Promise<{ config: string; expires: number }>
  mcpStop(): Promise<void>
}
export interface SourceActionsAPI extends HandoffAPI, Partial<RelayAPI>, Partial<McpAPI> {
  inspect(id: string): Promise<SourceActionCapabilities>
  openOriginal(id: string): Promise<{ status: 'requested'; app: string }>
  exportText(text: string): Promise<boolean>
  inspectTarget?(target: BrowsableSource, mode?: CodexSetupMode): Promise<NativeTargetPreview | null>
  configureTarget?(target: BrowsableSource, token: string): Promise<boolean>
  listTargetProjects?(target: BrowsableSource, id: string): Promise<CodexProjectList>
  chooseTargetProject?(target: BrowsableSource, id: string, projectId?: string): Promise<CodexProjectPreview | null>
  continueInTarget?(id: string, target: BrowsableSource, destination: NativeContinueDestination): Promise<NativeTransferResult>
  inspectCodexTarget?(mode?: CodexSetupMode): Promise<CodexTargetPreview | null>
  configureCodex?(token: string): Promise<boolean>
  listCodexProjects?(id: string): Promise<CodexProjectList>
  chooseCodexProject?(id: string, projectId?: string): Promise<CodexProjectPreview | null>
  continueInCodex?(id: string, destination: CodexContinueDestination): Promise<CodexTransferResult>
  rollbackTargetTransfer?(target: BrowsableSource, receipt: string): Promise<void>
  rollbackTransfer?(receipt: string): Promise<void>
}
