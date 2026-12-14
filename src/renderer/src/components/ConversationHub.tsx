import { useEffect, useState } from 'react'
import type { ConversationNode, ConversationSegment } from '../../../core/source-actions'
import { sourceNames, type SourceEntry } from '../../../core/sources'
import { DsButton, DsDialog, DsDialogHeader } from './ui'
import { SourceIcon } from './SourceIcon'
import { taskLabels } from '../../../core/source-actions'

type Select = (entry: SourceEntry) => void
function Segment({ root, node, parent, onSelect }: { root: string; node: ConversationNode; parent?: number; onSelect: Select }) {
  const { entry } = node
  const [offset, setOffset] = useState(0), [snapshot, setSnapshot] = useState<string>()
  const [page, setPage] = useState<ConversationSegment>(), [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    setPage(undefined); setError(false)
    void window.staithe.sourceActions!.conversationSegment!(root, entry.id, offset, snapshot)
      .then(result => { if (active) setPage(result) }, () => { if (active) setError(true) })
    return () => { active = false }
  }, [root, entry.id, offset, snapshot])
  return <section className="source-target-location">
    <div className="source-target-setting-heading">
      <strong className="source-target-destination-title"><SourceIcon source={entry.source} /> {sourceNames[entry.source]} · {entry.title}</strong>
      <DsButton size="small" onClick={() => onSelect(entry)}>查看来源</DsButton>
    </div>
    {parent !== undefined && <p className="source-target-description">{node.manual ? '手动关联' : '迁入'} · 来自第 {parent} 段{page?.folded ? ` · 已折叠 ${page.folded} 条相同历史` : ''}</p>}
    {error ? <p role="alert">无法核对这段历史，请刷新来源后重试。</p> : !page ? <p role="status">正在读取…</p> : <>
      {page.work && <details className="source-target-location">
        <summary>工作状态</summary>
        {page.work.task && <p className="source-target-destination-title">{page.work.task.from} → {page.work.task.to} · {taskLabels[page.work.task.purpose]} · {{ waiting: '等待结果', returned: '等待验收', accepted: '已验收' }[page.work.task.state]}</p>}
        {page.work.checkpoints.map((point, i) => <p className="source-target-description" key={i}>{point.app} 已人工确认交接至 m{point.count} · {new Date(point.at).toLocaleString()}</p>)}
        <p className="source-target-description">{page.work.clues.length ? '以下为原文线索，未经核实。' : '本段暂无明确的目标、待办或进度线索。'}</p>
        {page.work.clues.map(clue => <div className="source-target-setting" key={clue.label}>
          <span className="source-target-location-label">{clue.label} · {clue.role === 'user' ? '用户' : '助手'} · m{clue.number}:{clue.line}</span>
          <p className="source-target-setting-path">{clue.text}</p>
        </div>)}
      </details>}
      {page.messages.map(item => <div key={item.number} className="source-target-setting">
        <span className="source-target-location-label">{item.role === 'user' ? '用户' : '助手'} · m{item.number}{item.clipped && ' · 节选，完整消息见来源'}</span>
        <p className="source-target-setting-path">{item.content}</p>
      </div>)}
      <div className="source-target-options">
        {offset > 0 && <DsButton size="small" onClick={() => setOffset(offset - 25)}>上一页</DsButton>}
        {page.next !== undefined && <DsButton size="small" onClick={() => { setSnapshot(page.snapshot); setOffset(page.next!) }}>下一页</DsButton>}
      </div>
    </>}
  </section>
}

export function ConversationHub({ onDismiss, onSelect }: { onDismiss(): void; onSelect: Select }) {
  const [groups, setGroups] = useState<ConversationNode[][]>(), [error, setError] = useState(false)
  const [group, setGroup] = useState<ConversationNode[]>(), [query, setQuery] = useState('')
  const [limit, setLimit] = useState(3)
  useEffect(() => {
    let active = true
    void window.staithe.sourceActions!.conversationGroups!().then(value => { if (active) setGroups(value) }, () => { if (active) setError(true) })
    return () => { active = false }
  }, [])
  const visible = groups?.filter(items => items.some(({ entry }) => [entry.title, sourceNames[entry.source], entry.workspace].join(' ').toLowerCase().includes(query.trim().toLowerCase())))
  return <DsDialog titleId="hub-title" busy={false} onDismiss={onDismiss}>
    <DsDialogHeader titleId="hub-title" title="跨 App 对话" onDismiss={onDismiss} />
    <div className="source-target-body conversation-hub" data-mode="continue">
      {group ? <>
        <DsButton size="small" onClick={() => setGroup(undefined)}>返回对话列表</DsButton>
        <p className="source-target-description">按关联关系分段展示，不按时间合并分支。</p>
        {group.slice(0, limit).map(node => <Segment key={node.entry.id} node={node} root={group[0].entry.id} onSelect={onSelect}
          parent={node.parentId ? group.findIndex(item => item.entry.id === node.parentId) + 1 : undefined} />)}
        {limit < group.length && <DsButton onClick={() => setLimit(n => n + 3)}>加载更多分段</DsButton>}
      </> : <>
        <input className="source-target-setting-path" type="search" aria-label="搜索跨 App 对话" placeholder="搜索标题、App 或工作区" value={query} onChange={event => setQuery(event.target.value)} />
        {error ? <p role="alert">无法读取关联索引。</p> : !visible ? <p role="status">正在读取…</p> : !visible.length ? <p className="source-target-description">{query ? '未找到匹配的对话。' : '暂无可见关联。请先连接两端来源，在会话中选择「在其他 App 继续」。'}</p> :
          <div className="source-target-list">{visible.map(items => <button key={items[0].entry.id} className="source-target-card" onClick={() => { setLimit(3); setGroup(items) }}>
            <span>{items[0].entry.title}</span><span className="source-target-card-detail">{[...new Set(items.map(node => sourceNames[node.entry.source]))].join(' · ')} · {items.length} 段</span>
          </button>)}</div>}
      </>}
    </div>
  </DsDialog>
}
