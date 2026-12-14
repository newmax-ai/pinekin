import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { sourceNames, type SourceContent } from '../../../core/sources'
import { SourceIcon } from './SourceIcon'
import { targetRoutes, type TargetChoice } from '../../../core/handoff-router'
import type { RelayAPI, SourceActionCapabilities } from '../../../core/source-actions'
import { RelayDialog } from './RelayDialog'
import { McpDialog } from './McpDialog'
import { BriefDialog } from './BriefDialog'
import type { McpAPI } from '../../../core/source-actions'
import { buildSourceTranscript } from '../../../core/source-transcript'
import { DsButton, DesignIcon, DsDialogPresence, DsDialog, DsDialogHeader } from './ui'
import { handoffRoutes, nativeOutcome, type RouteId } from '../../../core/handoff-router'
import { SourceTargetDialog } from './SourceTargetDialog'
import { SourceReadNotesDialog } from './SourceReadNotes'
import { DsMenu } from './DsMenu'
import { Toast, type ToastMessage } from './Toast'
import { restoreFocusWithoutTooltip } from './Tooltip'
import './SourceActions.css'

const handoffUnavailable = '文件交接接口尚未加载，请在方便时更新或重启当前 Pinekin 主实例。'
export type SourceActionFeedback = { id: string; message: ToastMessage }

export function SourceActions({ entryId, content, disabled = false, snapshotNotice, onFeedbackChange }: {
  entryId: string; content?: SourceContent; disabled?: boolean; snapshotNotice?: string
  onFeedbackChange?(feedback?: SourceActionFeedback): void
}) {
  const [capabilities, setCapabilities] = useState<{ id: string; value?: SourceActionCapabilities; error?: string }>()
  const [attempt, setAttempt] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [routerId, setRouterId] = useState<string>()
  const [briefId, setBriefId] = useState<string>()
  const routerTrigger = useRef<HTMLButtonElement>(null)
  const [readingNotesId, setReadingNotesId] = useState<string>()
  const [relayId, setRelayId] = useState<string>()
  const [shareId, setShareId] = useState<string>()
  const [targetMode, setTargetMode] = useState<'continue' | 'configure'>()
  const targetEpoch = useRef(0), currentDisabled = useRef(disabled)
  currentDisabled.current = disabled
  const epoch = targetEpoch.current
  const [busyId, setBusyId] = useState('')
  const [feedback, setFeedback] = useState<{ id: string; text: string; error?: boolean }>()
  const [copied, setCopied] = useState<{ id: string }>()
  const pending = useRef(new Set<string>())
  const currentId = useRef(entryId)
  currentId.current = entryId
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const alive = useRef(true), fileEpoch = useRef(0), fileToken = useRef<string | undefined>(undefined)
  const api = window.staithe.sourceActions
  const relay = api?.listRelay && api.previewRelay && api.openRelay && api.exportRelay && api.confirmRelay && api.unlinkRelay ? api as RelayAPI : undefined
  // 旧 preload 未提供平台时保留原有 macOS 行为；macOS 与 Windows 复制真实文件，其余平台走文件保存。
  const nonMac = !!window.staithe.platform && window.staithe.platform !== 'darwin'
  const saveHandoff = nonMac && window.staithe.platform !== 'win32'
  const handoffLabel = saveHandoff ? '保存接续文件' : '复制接续文件'
  const capability = capabilities?.id === entryId ? capabilities : undefined
  const showNativeTargets = capability?.value ? capability.value.targets.some(target => target.implemented
    ?? (target.available === true || target.id === 'codex' || target.id === 'newmax')) : !nonMac && !capability?.error
  const transcript = useMemo(() => content ? buildSourceTranscript(content, snapshotNotice) : undefined, [content, snapshotNotice])
  const busy = busyId === entryId
  const hasMessages = !!content?.session.messages.length
  const routes = capability?.value && relay ? handoffRoutes(capability.value, {
    relay: !!(capability.value.hasRelay || api?.preparePair && api.linkPair), native: !!api?.continueInTarget,
    brief: !!api?.prepareContextBrief,
    share: !!(api?.mcpGrant && api.mcpStatus && api.mcpStop), file: !!(api?.prepareHandoffFile && api.deliverHandoffFile && api.discardHandoffFile),
  }) : []
  const [choice, setChoice] = useState<TargetChoice>()
  const [choices, setChoices] = useState<TargetChoice[]>()
  useEffect(() => {
    if (routerId !== entryId || !api || !relay || !content || !capability?.value) return
    let active = true
    const state = capability.value
    setChoices(undefined)
    void Promise.all([relay.listRelay(entryId), api.mcpPairs?.().catch(() => []) ?? []]).then(([links, pairs]) => {
      if (active) setChoices(targetRoutes(api.continueInTarget ? state.targets : [], links, pairs, content.session.source,
        !!(state.shareWorkspace && api.mcpGrant && api.mcpStop && api.mcpStatus)))
    }).catch(() => { if (active) setChoices([]) })
    return () => { active = false }
  }, [routerId, entryId, api, relay, content, capability])
  function route(id: RouteId, selected?: TargetChoice) {
    if (disabled || busy || currentId.current !== entryId) return
    setRouterId(undefined); setChoice(selected)
    if (id === 'native') chooseTarget('continue')
    else if (id === 'share') setShareId(entryId)
    else if (id === 'brief') setBriefId(entryId)
    else if (id === 'file') void run('handoff-save')
    else setRelayId(entryId)
  }
  const status = feedback?.id === entryId ? feedback : undefined

  function releaseFile() {
    const token = fileToken.current
    fileToken.current = undefined
    if (token) void api?.discardHandoffFile?.(token).catch(() => {})
  }
  useLayoutEffect(() => { fileEpoch.current++; releaseFile() }, [entryId, disabled])
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; fileEpoch.current++; releaseFile() }
  }, [api])
  useEffect(() => {
    let active = true
    setCapabilities(undefined); setFeedback(undefined); setMenuOpen(false)
    if (!api) {
      setCapabilities({ id: entryId, value: { original: { available: false, app: '', reason: '当前版本尚未提供原会话打开能力。' }, targets: [] } })
      return
    }
    void api.inspect(entryId).then(value => { if (active) setCapabilities({ id: entryId, value }) })
      .catch(error => { if (active) setCapabilities({ id: entryId, error: error instanceof Error ? error.message : String(error) }) })
    return () => { active = false }
  }, [entryId, api, attempt])
  useEffect(() => {
    if (!status || status.error) return
    const timer = setTimeout(() => setFeedback(current => current === status ? undefined : current), 3000)
    return () => clearTimeout(timer)
  }, [status])
  useEffect(() => { setCopied(undefined) }, [entryId, content, disabled])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(current => current === copied ? undefined : current), 3000)
    return () => clearTimeout(timer)
  }, [copied])
  const toast = useMemo<ToastMessage | undefined>(() => status || capability?.error ? {
    text: status?.text ?? capability!.error!, error: status?.error || !status,
    ...(status ? { onDismiss: () => setFeedback(undefined) } : { retry: { label: '重试检查', onClick: () => setAttempt(value => value + 1) } }),
  } : undefined, [status, capability?.error])
  useEffect(() => { onFeedbackChange?.(toast ? { id: entryId, message: toast } : undefined) }, [entryId, toast, onFeedbackChange])
  useEffect(() => () => onFeedbackChange?.(undefined), [onFeedbackChange])
  useLayoutEffect(() => {
    if (!menuOpen) return
    const anchor = trigger.current, root = container.current, popup = menu.current
    if (!anchor || !root || !popup) return
    const position = () => {
      const button = anchor.getBoundingClientRect(), parent = root.getBoundingClientRect()
      // 使用布局宽度，避免进场 scale 让右侧避让少算几像素。
      const width = popup.offsetWidth || popup.getBoundingClientRect().width
      const left = Math.max(8, Math.min(button.left, window.innerWidth - width - 8))
      // 相对操作容器定位，但锚点始终取 more 本身，避免按钮换行后落到整组底部。
      popup.style.left = `${left - parent.left}px`
      popup.style.top = `${button.bottom + 6 - parent.top}px`
    }
    position()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(position)
    observer?.observe(root); observer?.observe(anchor); observer?.observe(popup)
    window.addEventListener('resize', position)
    document.addEventListener('scroll', position, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', position, true)
    }
  }, [menuOpen])
  useEffect(() => {
    if (!menuOpen) return
    menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [menuOpen])
  useEffect(() => { closeTarget() }, [entryId])
  useEffect(() => { setReadingNotesId(undefined); setRelayId(undefined); setShareId(undefined); setRouterId(undefined); setBriefId(undefined); setChoice(undefined); setChoices(undefined) }, [entryId, disabled, !!content])
  useEffect(() => { if (disabled) { setMenuOpen(false); closeTarget() } }, [disabled])
  function closeTarget() { targetEpoch.current += 1; setTargetMode(undefined); setChoice(undefined) }
  function chooseTarget(mode: 'continue' | 'configure') { targetEpoch.current += 1; setMenuOpen(false); setFeedback(undefined); setTargetMode(mode) }
  function closeMenu() { setMenuOpen(false); if (trigger.current) restoreFocusWithoutTooltip(trigger.current) }
  function menuKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(); return }
    if (event.key === 'Tab') { setMenuOpen(false); return }
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? (index + 1) % items.length : event.key === 'ArrowUp' ? (index + items.length - 1) % items.length : undefined
    if (next !== undefined) { event.preventDefault(); items[next]?.focus() }
  }
  async function run(kind: 'open' | 'copy' | 'export' | 'handoff-copy' | 'handoff-save' | 'delta-save') {
    if (pending.current.has(entryId) || disabled) return
    const id = entryId, requestEpoch = fileEpoch.current
    const active = () => alive.current && currentId.current === id && !currentDisabled.current && requestEpoch === fileEpoch.current
    pending.current.add(id); setBusyId(id); setFeedback(undefined); closeMenu()
    if (kind === 'handoff-copy') setCopied(undefined)
    let token: string | undefined
    try {
      let text: string | undefined
      if (kind === 'handoff-copy' || kind === 'handoff-save' || kind === 'delta-save') {
        const prepare = kind === 'delta-save' ? api?.prepareDeltaFile : api?.prepareHandoffFile
        if (!prepare || !api?.deliverHandoffFile || !api.discardHandoffFile) throw new Error(handoffUnavailable)
        const prepared = await prepare(id)
        token = prepared.token
        if (!active()) return
        fileToken.current = token
        const result = await api.deliverHandoffFile(token, kind === 'handoff-copy' ? 'copy-file' : 'export')
        if (result.status === 'file-copied') {
          text = '文件已复制'
          if (active() && kind === 'handoff-copy') setCopied({ id })
        } else if (result.status === 'exported') text = kind === 'delta-save' ? '迁移后新增文本已保存，未发送到其他 App。' : '文件已保存'
      } else if (kind === 'open') {
        if (!api || !capability?.value?.original.available) return
        const result = await api.openOriginal(id)
        text = `已请求 ${result.app} 打开原会话`
      } else {
        if (!transcript?.text || transcript.error) throw new Error(transcript?.error ?? '当前没有可复制的文本。')
        if (kind === 'copy') { await window.staithe.copy(transcript.text); text = transcript.partial ? '已复制当前片段' : '已复制会话文本' }
        else if (api && await api.exportText(transcript.text)) text = transcript.partial ? '已导出当前片段' : '已导出聊天记录'
      }
      if (text && active()) setFeedback({ id, text })
    } catch (error) {
      const text = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
      if (active()) setFeedback({ id, text: text.includes('No handler registered') ? handoffUnavailable : text, error: true })
    } finally {
      if (fileToken.current === token) fileToken.current = undefined
      if (token) void api?.discardHandoffFile?.(token).catch(() => {})
      pending.current.delete(id)
      if (alive.current && currentId.current === id) setBusyId('')
    }
  }
  return <div className="source-actions" ref={container}>
    <div className="source-actions-buttons" aria-busy={disabled || busy || (!!api && !capability)}>
      <DsButton ref={trigger} aria-label="更多会话操作" aria-haspopup="menu" aria-expanded={menuOpen} disabled={disabled || busy || !content}
        variant="tertiary" iconOnly iconRelaxed onClick={() => setMenuOpen(value => !value)}><DesignIcon name="more" /></DsButton>
      {relay && <DsButton ref={routerTrigger} aria-haspopup="dialog" disabled={disabled || busy || !hasMessages || !routes.length}
        onClick={() => { setChoices(undefined); setMenuOpen(false); setRouterId(entryId) }}>在其他 App 继续</DsButton>}
      {api && <DsButton variant="primary" aria-label={copied?.id === entryId ? '已复制' : handoffLabel} title={`${saveHandoff ? '保存' : '复制'}包含完整可读历史的通用 Markdown 文件；原附件需另行添加`}
        disabled={disabled || busy} onClick={() => void run(saveHandoff ? 'handoff-save' : 'handoff-copy')}>
        <span className="source-copy-label"><span className="source-copy-size" aria-hidden="true">{handoffLabel}</span>
          <span className="source-copy-text">{copied?.id === entryId ? '已复制' : handoffLabel}</span></span>
      </DsButton>}
    </div>
    <DsMenu open={menuOpen} ref={menu} className="source-actions-menu" aria-label="更多会话操作" onKeyDown={menuKeys}
      onBlur={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== trigger.current) setMenuOpen(false) }}>
      <div role="group" aria-label="复制与导出">
        <button role="menuitem" disabled={!hasMessages} onClick={() => void run('copy')}><DesignIcon name="copy" size={16} />{transcript?.partial ? '复制当前片段' : '复制会话文本'}</button>
        <button role="menuitem" disabled={!api || !hasMessages} onClick={() => void run('export')}><DesignIcon name="download" size={16} />{transcript?.partial ? '导出当前片段' : '导出聊天记录'}</button>
      </div>
      <div className="source-actions-menu-separator" role="separator" />
      <div role="group" aria-label="接续与迁移">
        {relay && (capability?.value?.hasRelay || api?.preparePair && api.linkPair) && <button role="menuitem" aria-haspopup="dialog" onClick={() => { setMenuOpen(false); setRelayId(entryId) }}><DesignIcon name="history" size={16} />关联会话</button>}
        <button role="menuitem" disabled={!api || !hasMessages} onClick={() => void run('handoff-save')}><DesignIcon name="download" size={16} />保存完整接续文件</button>
        {capability?.value?.canExportDelta && api?.prepareDeltaFile && <button role="menuitem" disabled={!hasMessages} onClick={() => void run('delta-save')}
          title="只保存自原生迁移以来新增的可读消息，重复保存不会跳过上次导出的内容"><DesignIcon name="download" size={16} />保存迁移后新增文本</button>}
        {showNativeTargets && (api?.continueInTarget || api?.continueInCodex) && <button role="menuitem" disabled={!hasMessages} onClick={() => chooseTarget('continue')}><DesignIcon name="history" size={16} />原生历史迁移（高级）</button>}
      </div>
      <div className="source-actions-menu-separator" role="separator" />
      <div role="group" aria-label="设置与说明">
        {api?.mcpStatus && api.mcpGrant && api.mcpStop && capability?.value?.shareWorkspace && <button role="menuitem" aria-haspopup="dialog" onClick={() => { setMenuOpen(false); setShareId(entryId) }}><DesignIcon name="link" size={16} />MCP 只读分享</button>}
        {showNativeTargets && (api?.configureTarget || api?.configureCodex) && <button role="menuitem" disabled={!hasMessages} onClick={() => chooseTarget('configure')}><DesignIcon name="settings" size={16} />接续目标设置</button>}
        {api && capability?.value?.original.available && <button role="menuitem" title="定位原 App 中的这条会话，不创建副本"
          disabled={disabled || busy} onClick={() => void run('open')}><DesignIcon name="history" size={16} />查看原会话</button>}
        <button role="menuitem" aria-haspopup="dialog" onClick={() => { setMenuOpen(false); setReadingNotesId(entryId) }}><DesignIcon name="info" size={16} />读取说明</button>
      </div>
    </DsMenu>
    {briefId === entryId && !disabled && content && api && <BriefDialog key={entryId} id={entryId} api={api} close={() => setBriefId(undefined)} />}
    {routerId === entryId && !disabled && content && <DsDialog titleId="route-title" busy={false} onDismiss={() => setRouterId(undefined)} returnFocus={routerTrigger.current}>
      <DsDialogHeader titleId="route-title" title="在其他 App 继续" onDismiss={() => setRouterId(undefined)} />
      <div className="source-target-body" data-mode="continue">
        <p className="source-target-description">选择目标 App，再核对会话或项目。不会自动发送消息或授权。</p>
        {!choices ? <p role="status">正在检查关联…</p> : choices.length > 0 && <div className="source-target-list" aria-label="目标 App">
          {choices.map(item => <button className="source-target-card" key={item.ref ?? item.target} onClick={() => route(item.route, item)}>
            <SourceIcon source={item.target} /><span>{sourceNames[item.target]}</span><span className="source-target-card-detail">{item.detail}</span>
          </button>)}
        </div>}
        <p className="source-target-location source-target-destination-title">更多接续方式</p>
        <div className="source-target-list">{routes.map(item => <button className="source-target-card" key={item.id} onClick={() => route(item.id)}>
          <span>{item.label}</span><span className="source-target-card-detail">{item.detail}</span>
        </button>)}</div>
      </div>
    </DsDialog>}
    <DsDialogPresence>{shareId === entryId && api && content && capability?.value?.shareWorkspace && !disabled && <McpDialog key={entryId} id={entryId} preferred={choice?.route === 'share' ? choice.target : undefined} title={content.session.title} workspace={capability.value.shareWorkspace} api={api as McpAPI} returnFocus={trigger.current} onDismiss={() => { setShareId(undefined); setChoice(undefined) }} />}</DsDialogPresence>
    <DsDialogPresence>{relayId === entryId && relay && content && !disabled && <RelayDialog key={entryId} id={entryId} api={relay} initialRef={choice?.ref} returnFocus={trigger.current}
      onDismiss={changed => { if (currentId.current === entryId) { setRelayId(undefined); setChoice(undefined); if (changed) setAttempt(value => value + 1) } }} />}</DsDialogPresence>
    <DsDialogPresence>{readingNotesId === entryId && content && !disabled && <SourceReadNotesDialog warnings={content.warnings}
      returnFocus={trigger.current} onDismiss={() => setReadingNotesId(undefined)} />}</DsDialogPresence>
    <DsDialogPresence>{targetMode && api && <SourceTargetDialog key={`${entryId}-${targetMode}-${epoch}`} entryId={entryId} api={api}
      initialTarget={choice?.route === 'native' ? choice.target : undefined} targets={capability?.value?.targets ?? []} loadingTargets={!capability?.value && !capability?.error} mode={targetMode}
      isActive={() => currentId.current === entryId && !currentDisabled.current && targetEpoch.current === epoch}
      returnFocus={trigger.current} onDismiss={closeTarget} onSettings={() => chooseTarget('configure')}
      onConfigured={() => { if (currentId.current === entryId && targetEpoch.current === epoch) { closeTarget(); setFeedback({ id: entryId, text: '已更新接续目标位置。' }) } }}
      onComplete={result => {
        if (currentId.current === entryId && targetEpoch.current === epoch) {
          closeTarget()
          const outcome = nativeOutcome(result)
          const text = result.opened ? `${result.status === 'existing' ? '已复用' : '已创建并核验'} ${result.messageCount} 条文本历史，${outcome === 'selected' ? `${result.app} 已确认选中会话` : `已请求 ${result.app} 打开`}。`
            : `${result.status === 'existing' ? '已复用' : '已创建'} ${result.messageCount} 条文本历史，但未能打开 ${result.app}：${result.error ?? '未确认打开'}。再次接续可重试，不会重复创建。`
          const link = result.link === 'saved' ? '已在本机关联会话。' : result.link === 'failed' ? '本地关联未保存，无法识别新增文本。' : ''
          if (result.link === 'saved') setCapabilities(previous => previous?.id === entryId && previous.value ? { id: entryId, value: { ...previous.value, hasRelay: true } } : previous)
          setFeedback({ id: entryId, error: !result.opened || result.link === 'failed', text: text + link })
        }
      }} />}</DsDialogPresence>
    {!onFeedbackChange && <Toast message={toast} className="source-actions-feedback" />}
  </div>
}
