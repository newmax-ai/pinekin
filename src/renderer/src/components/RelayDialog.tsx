import { useEffect, useRef, useState } from 'react'
import type { RelayAPI, RelayEvent, RelayItem, RelayPreview } from '../../../core/source-actions'
import { DsButton, DsDialog, DsDialogHeader } from './ui'
import { PairPicker } from './PairPicker'
import { taskLabels, type TaskPurpose } from '../../../core/source-actions'

export function RelayDialog({ id, api, onDismiss, returnFocus, initialRef }: {
  initialRef?: string
  id: string; api: RelayAPI; onDismiss(changed?: boolean): void; returnFocus: HTMLElement | null
}) {
  const [items, setItems] = useState<RelayItem[]>([])
  const [pairing, setPairing] = useState(false)
  const [events, setEvents] = useState<RelayEvent[]>()
  const [selected, setSelected] = useState<RelayItem>()
  const [plan, setPlan] = useState<RelayPreview>()
  const [busy, setBusy] = useState(false), [saved, setSaved] = useState(false), [unlink, setUnlink] = useState(false)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const generation = useRef(0)
  const conflict = !!plan?.repeated || !!plan?.count && !!plan.peerCount
  const [purpose, setPurpose] = useState<TaskPurpose>()
  const task = plan?.assignment
  const pending = plan && (saved ? { token: plan.token, count: plan.count, purpose } : plan.pending)
  function exportTask(kind: TaskPurpose) {
    if (!plan || !api.exportTask) return
    void run(async () => {
      if (await api.exportTask!(id, plan.token, kind)) { setPurpose(kind); setSaved(true) }
    })
  }
  const close = () => onDismiss()
  async function run(work: () => Promise<void>) {
    if (busy) return
    const current = generation.current
    setBusy(true); setError(''); setNotice('')
    try { await work() } catch (e) {
      if (generation.current === current) setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, ''))
    } finally { if (generation.current === current) setBusy(false) }
  }
  useEffect(() => {
    const current = ++generation.current
    void run(async () => {
      const result = await api.listRelay(id)
      if (current !== generation.current) return
      setItems(result)
      if (initialRef) {
        const item = result.find(row => row.ref === initialRef)
        if (!item?.available) throw new Error('关联已变化，请重新选择。')
        const preview = await api.previewRelay(id, item.ref)
        if (current === generation.current) { setSelected(preview); setPlan(preview) }
      }
    })
    return () => { generation.current++ }
  }, [id, api, initialRef])
  function choose(item?: RelayItem) {
    setSelected(item); setPlan(undefined); setSaved(false); setPurpose(undefined); setUnlink(false); setError(''); setNotice('')
    if (item?.available) void run(async () => {
      const preview = await api.previewRelay(id, item.ref)
      setSelected(preview); setPlan(preview)
    })
  }
  return <DsDialog titleId="relay-title" busy={busy} onDismiss={close} returnFocus={returnFocus} animateHeight>
    <DsDialogHeader titleId="relay-title" title="关联会话" closeLabel="关闭关联会话" busy={busy} onDismiss={close} />
    <div className="source-target-body" data-mode="continue">
      {pairing ? <PairPicker id={id} api={api} busy={busy} run={run} cancel={() => setPairing(false)} complete={async () => {
        setPairing(false); setEvents(undefined); setItems(await api.listRelay(id)); setNotice('已关联，仅记录之后新增的消息。')
      }} /> : !selected ? <>
        <p className="source-target-description">选择一条关联，核对双方新增的消息。不会新建会话或自动发送。</p>
        <div className="source-target-list">{items.map(item => <button key={item.ref} className="source-target-card" disabled={busy} onClick={() => choose(item)}>
          <span>{item.app} · {item.title}</span><span className="source-target-card-detail">{item.workspace || (item.available ? '查看' : '管理')}</span>
        </button>)}</div>
        {!busy && !items.length && !error && <p>暂无关联会话。</p>}
        {api.preparePair && api.linkPair && <DsButton disabled={busy} onClick={() => { setNotice(''); setError(''); setPairing(true) }}>关联已有会话</DsButton>}
        {api.relayTimeline && <details className="source-target-location" onToggle={event => {
          if (event.currentTarget.open) void run(async () => setEvents(await api.relayTimeline!(id)))
        }}>
          <summary>交接时间线</summary>
          <p className="source-target-description">仅展示可访问的迁移及每个方向最近一次人工确认。</p>
          {events?.map((event, index) => <div className="source-target-setting" key={index}>
            <strong className="source-target-destination-title">{event.from} → {event.to} · {event.kind === 'manual' ? '手动关联' : `${event.kind === 'migration' ? '迁入' : '确认收到'} ${event.count} 条`}</strong>
            <p className="source-target-description">分支 {event.branch}{event.parent && `（来自分支 ${event.parent}）`} · {event.at ? new Date(event.at).toLocaleString() : '未记录时间'}</p>
          </div>)}
          {events?.length === 0 && <p>请连接并刷新两端来源后查看。</p>}
        </details>}
      </> : <>
        <div className="source-target-setting-heading"><strong className="source-target-path">{selected.app} · {selected.title}</strong>
          <DsButton variant="ghost" size="small" disabled={busy} onClick={() => choose()}>返回列表</DsButton></div>
        {selected.workspace && <code className="source-target-path">{selected.workspace}</code>}
        {!selected.available && <p className="source-target-description">请连接双方来源并刷新，检查会话是否重复、未加载或已断开。</p>}
        {unlink ? <>
          <p>只删除这条本地关联及其确认进度，不删除两端的聊天记录。</p>
          <div className="source-target-options"><DsButton disabled={busy} onClick={() => setUnlink(false)}>取消</DsButton>
            <DsButton disabled={busy} onClick={() => void run(async () => { await api.unlinkRelay(id, selected.ref); onDismiss(true) })}>确认解除</DsButton></div>
        </> : <>
          {plan && <>
            <p className="source-target-destination-title">当前会话新增 {plan.count} 条 · {plan.app} 新增 {plan.peerCount} 条</p>
            {plan.sample && <><p className="source-target-location-label">当前会话首条新增节选</p><div className="source-target-setting-path">{plan.sample}</div></>}
            {plan.peerSample && <><p className="source-target-location-label">对方首条新增节选</p><div className="source-target-setting-path">{plan.peerSample}</div></>}
            <p className="source-target-description">{plan.repeated ? '新增内容疑似包含上次交接的原文，请人工核对，避免传回相同内容。' : conflict ? '两边都有新消息。请先手动核对分支，暂不打开或合并。' : '仅保存尚未确认的新增文本。打开会话不会发送文件。'}</p>
            {task && <p className="source-target-description">{taskLabels[task.purpose]} · {task.state === 'accepted' ? '发起方已验收' : task.state === 'returned' ? '结果已带回，等待发起方验收' : task.role === 'sender' ? '等待对方带回结果' : '处理后请从本会话带回结果'}</p>}
            {pending && <p className="source-target-description">{pending.purpose && `${taskLabels[pending.purpose]} · `}上次已保存 {pending.count} 条。请手动添加文件并发送，核实对方收到后再确认这 {pending.count} 条。</p>}
            {!conflict && !pending && api.exportTask && plan.count > 0 && <div className="source-target-options">
              {(!task || task.state === 'accepted') && <>
                <DsButton disabled={busy} onClick={() => exportTask('implement')}>保存开发任务</DsButton>
                <DsButton disabled={busy} onClick={() => exportTask('review')}>保存审查任务</DsButton>
              </>}
              {task?.role === 'receiver' && task.state === 'waiting' && <DsButton disabled={busy} onClick={() => exportTask('result')}>保存接力结果</DsButton>}
            </div>}
            {!conflict && task?.state === 'returned' && task.role === 'sender' && api.acceptTask && <DsButton disabled={busy} onClick={() => void run(async () => {
              await api.acceptTask!(id, plan.token); choose(); setNotice('已记录你对结果的验收。')
            })}>确认验收结果</DsButton>}
            <div className="source-target-options">
              {!conflict && plan.count > 0 && !saved && !pending?.purpose && !(task?.role === 'receiver' && task.state === 'waiting') && <DsButton variant="primary" disabled={busy} onClick={() => void run(async () => setSaved(await api.exportRelay(id, plan.token)))}>保存 {plan.count} 条新增</DsButton>}
              {!conflict && plan.count > 0 && api.exportBrief && <DsButton disabled={busy} title="仅摘录近期原文和决策、待办线索，不代替完整交接" onClick={() => void run(async () => {
                if (await api.exportBrief!(id, plan.token)) setNotice('摘录已保存，不改变交接进度。')
              })}>保存本地摘录</DsButton>}
              {!conflict && !plan.canOpen && <span className="source-target-description">请在 {plan.app} 手动定位这条会话。</span>}
              {!conflict && plan.canOpen && <DsButton disabled={busy} onClick={() => void run(async () => {
                const result = await api.openRelay(id, plan.token)
                setNotice(result.status === 'selected' ? `${result.app} 已确认选中会话，未发送文件。` : `已请求 ${result.app} 打开会话，未发送文件。`)
              })}>打开 {plan.app} 会话</DsButton>}
              {pending && <DsButton variant="primary" disabled={busy} onClick={() => void run(async () => {
                await api.confirmRelay(id, pending.token); choose(); setNotice('已按你的确认记录本次交接。')
              })}>确认对方已收到</DsButton>}
            </div>
          </>}
          <DsButton variant="ghost" size="small" disabled={busy} onClick={() => setUnlink(true)}>解除关联</DsButton>
        </>}
      </>}
      {busy && <p role="status">正在处理…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p className="source-target-path" role="alert">{error}</p>}
    </div>
  </DsDialog>
}
