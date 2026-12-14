import { useEffect, useState } from 'react'
import type { McpAPI } from '../../../core/source-actions'
import { clientLabel, shareClients, type ShareClient } from '../../../core/mcp-config'
import { DsButton, DsDialog, DsDialogHeader } from './ui'

export function McpDialog({ id, title, workspace, api, onDismiss, returnFocus }: {
  id: string; title: string; workspace: string; api: McpAPI; onDismiss(): void; returnFocus: HTMLElement | null
}) {
  const [status, setStatus] = useState<Awaited<ReturnType<McpAPI['mcpStatus']>>>()
  const [config, setConfig] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void api.mcpStatus().then(value => { if (live) setStatus(value) }, () => { if (live) setError('无法检查分享状态。') })
    return () => { live = false }
  }, [api])
  useEffect(() => {
    if (!status) return
    const timer = window.setTimeout(() => { setStatus(null); setConfig('') }, Math.max(0, status.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [status])
  async function change(caller?: ShareClient) {
    setBusy(true); setError('')
    try {
      if (!caller) { await api.mcpStop(); setStatus(null); setConfig(''); return }
      const result = await api.mcpGrant(id, caller)
      setStatus({ id, caller, expires: result.expires }); setConfig(result.config)
    } catch { setError('操作未完成，请核对工作区和来源授权后重试。') }
    finally { setBusy(false) }
  }
  return <DsDialog titleId="mcp-title" busy={busy} onDismiss={onDismiss} returnFocus={returnFocus} animateHeight>
    <DsDialogHeader titleId="mcp-title" title="MCP 只读分享" onDismiss={onDismiss} busy={busy} />
    <div className="source-target-body" data-mode="continue">
      <strong className="source-target-path">{title}</strong><code className="source-target-path">{workspace}</code>
      {status === null && <>
        <p className="source-target-description">允许所选客户端在此目录读取本会话标题、可读原文及后续新增消息，有效期 15 分钟。客户端可能将内容发给模型。不会自动更改客户端配置。</p>
        <div className="source-target-options">{shareClients.map(caller => <DsButton key={caller} disabled={busy} onClick={() => void change(caller)}>授权给 {clientLabel[caller]}</DsButton>)}</div>
      </>}
      {status && <>
        <p className="source-target-description">{status.id === id ? '此会话' : '另一条会话'}已授权给 {clientLabel[status.caller as ShareClient]}，至 {new Date(status.expires).toLocaleTimeString()}。关闭面板不会停止分享。</p>
        {config && <><p className="source-target-description">以下配置含临时密钥，仅在本次面板显示。仅交给可信的本机客户端，不要提交到仓库。需要 Node.js，启动目录须与上方工作区相同。</p>
          <details><summary>显示临时配置</summary><pre className="source-target-setting-path">{config}</pre></details></>}
        <DsButton disabled={busy} onClick={() => void change()}>停止分享</DsButton>
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </DsDialog>
}
