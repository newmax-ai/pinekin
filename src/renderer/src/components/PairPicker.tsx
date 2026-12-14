import { useEffect, useState } from 'react'
import type { PairPreview, RelayAPI } from '../../../core/source-actions'
import { sourceNames, type SourcePage } from '../../../core/sources'
import { DsButton } from './ui'

export function PairPicker({ id, api, busy, run, cancel, complete }: {
  id: string; api: RelayAPI; busy: boolean; run(work: () => Promise<void>): Promise<void>
  cancel(): void; complete(): Promise<void>
}) {
  const [query, setQuery] = useState(''), [offset, setOffset] = useState(0)
  const [page, setPage] = useState<SourcePage>(), [error, setError] = useState('')
  const [plan, setPlan] = useState<PairPreview>()
  useEffect(() => {
    let active = true
    setPage(undefined); setError('')
    const timer = window.setTimeout(() => {
      void window.staithe.sources.page({ query, offset, limit: 20 }).then(result => {
        if (active) setPage(result)
      }, () => { if (active) setError('无法加载已授权会话，请刷新来源。') })
    }, 150)
    return () => { active = false; window.clearTimeout(timer) }
  }, [query, offset])
  const items = page?.items.filter(item => item.id !== id && (!item.kind || item.kind === 'conversation') && item.availability !== 'unsupported')
  return <>
    <p className="source-target-description">选择另一个 App 中的已有会话。双方从各自当前进度开始，不复制旧消息，也不标记已收到。</p>
    {plan ? <>
      {[plan.left, plan.right].map(side => <div className="source-target-setting" key={side.app}>
        <strong className="source-target-path">{side.app} · {side.title} · {side.count} 条</strong>
        <span className="source-target-description">{side.workspace || '未提供工作区'}</span>
      </div>)}
      <div className="source-target-options">
        <DsButton disabled={busy} onClick={() => setPlan(undefined)}>重新选择</DsButton>
        <DsButton variant="primary" disabled={busy} onClick={() => void run(async () => {
          await api.linkPair!(id, plan.token); await complete()
        })}>确认从现在开始关联</DsButton>
      </div>
    </> : <>
      <input type="search" aria-label="搜索已有会话" placeholder="搜索标题或项目" maxLength={200} value={query} disabled={busy}
        className="source-target-setting-path" onChange={event => { setQuery(event.target.value); setOffset(0) }} />
      {error ? <p role="alert">{error}</p> : !page ? <p role="status">正在读取会话…</p> : <>
        <div className="source-target-list">{items?.map(item => <button className="source-target-card" key={item.id} disabled={busy}
          onClick={() => void run(async () => setPlan(await api.preparePair!(id, item.id)))}>
          <span>{sourceNames[item.source]} · {item.title}</span><span className="source-target-card-detail">{item.workspace || item.project}</span>
        </button>)}</div>
        {!items?.length && <p>本页没有其他会话。</p>}
        <div className="source-target-options">
          {offset > 0 && <DsButton disabled={busy} onClick={() => setOffset(offset - 20)}>上一页</DsButton>}
          {page.hasMore && <DsButton disabled={busy} onClick={() => setOffset(offset + 20)}>下一页</DsButton>}
        </div>
      </>}
    </>}
    <DsButton variant="ghost" disabled={busy} onClick={cancel}>取消关联</DsButton>
  </>
}
