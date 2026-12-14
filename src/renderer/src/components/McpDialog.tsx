import { useEffect, useState } from 'react'
import type { McpAPI } from '../../../core/source-actions'
import { clientLabel, shareClients, type ShareClient } from '../../../core/mcp-config'
import { DsButton, DsDialog, DsDialogHeader } from './ui'

export function McpDialog({ id, title, workspace, api, onDismiss, returnFocus }: {
  id: string; title: string; workspace: string; api: McpAPI; onDismiss(): void; returnFocus: HTMLElement | null
}) {
  const [status, setStatus] = useState<Awaited<ReturnType<McpAPI['mcpStatus']>>>()
  const [pairs, setPairs] = useState<ShareClient[]>()
  const [pairConfig, setPairConfig] = useState('')
  async function pair(caller: ShareClient) {
    setBusy(true); setError(''); setPairConfig('')
    try {
      if (pairs?.includes(caller)) await api.mcpForget!(caller)
      else setPairConfig(await api.mcpPair!(caller))
      setPairs(await api.mcpPairs!())
    } catch { setError('配对操作失败，请重新打开面板核对。') }
    finally { setBusy(false) }
  }
  const [config, setConfig] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    if (api.mcpPairs && api.mcpPair && api.mcpForget) void api.mcpPairs().then(value => { if (live) setPairs(value) }, () => { if (live) setError('无法读取配对状态。') })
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
      setPairConfig('')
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
        {pairs && <details className="source-target-location"><summary>管理长期配对</summary>
          <p className="source-target-description">配对只保存连接方式，不授予会话权限。每次授权后，持有该配置的客户端可读取指定会话。私钥仅显示一次，请保存在可信的本机配置中。</p>
          <div className="source-target-options">{shareClients.map(caller => <DsButton key={caller} disabled={busy} onClick={() => void pair(caller)}>
            {pairs.includes(caller) ? `解除 ${clientLabel[caller]} 配对` : `配对 ${clientLabel[caller]}`}</DsButton>)}</div>
          {pairConfig && <textarea aria-label="仅本次显示的配对配置" readOnly rows={5} className="source-target-setting-path" value={pairConfig} />}
        </details>}
      </>}
      {status && <>
        <p className="source-target-description">{status.id === id ? '此会话' : '另一条会话'}已授权给 {clientLabel[status.caller as ShareClient]}，至 {new Date(status.expires).toLocaleTimeString()}。关闭面板不会停止分享。</p>
        {config && <><p className="source-target-description">以下配置含临时密钥，仅在本次面板显示。仅交给可信的本机客户端，不要提交到仓库。需要 Node.js，启动目录须与上方工作区相同。</p>
          <details><summary>显示临时配置</summary><pre className="source-target-setting-path">{config}</pre></details></>}
        {!config && pairs?.includes(status.caller as ShareClient) && <p className="source-target-description">已配对，可复用原配置。</p>}
        <p className="source-target-description">最近调用：{status.calls?.join('、') || '暂无'}</p>
        <DsButton disabled={busy} onClick={() => void api.mcpStatus().then(setStatus, () => setError('刷新失败'))}>刷新记录</DsButton>
        <DsButton disabled={busy} onClick={() => void change()}>停止分享</DsButton>
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </DsDialog>
}
