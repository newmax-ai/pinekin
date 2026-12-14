import { useEffect, useState } from 'react'
import type { HandoffAPI } from '../../../core/handoff'
import { DsButton, DsDialog, DsDialogHeader } from './ui'

export function BriefDialog({ id, api, close }: { id: string; api: HandoffAPI; close(): void }) {
  const [draft, setDraft] = useState<{ token: string; preview: string }>()
  const [busy, setBusy] = useState(false), [saved, setSaved] = useState(false), [error, setError] = useState('')
  useEffect(() => {
    let active = true, token: string | undefined
    const discard = () => { if (token) void api.discardHandoffFile!(token).catch(() => {}) }
    const timer = window.setTimeout(() => {
      void api.prepareContextBrief!(id).then(result => {
        token = result.token
        if (active) setDraft(result); else discard()
      }, () => { if (active) setError('无法生成简报，请检查授权和可读文本。') })
    }, 0)
    return () => { active = false; window.clearTimeout(timer); discard() }
  }, [id, api])
  async function save() {
    if (busy || !draft) return
    setBusy(true); setError('')
    try { setSaved((await api.deliverHandoffFile!(draft.token, 'export')).status === 'exported') }
    catch { setError('保存失败或预览已过期，请重新生成简报。') }
    finally { setBusy(false) }
  }
  return <DsDialog titleId="brief-title" onDismiss={close} busy={busy}>
    <DsDialogHeader titleId="brief-title" title="工作简报" onDismiss={close} busy={busy} />
    <div className="source-target-body conversation-hub" data-mode="continue">
      {draft ? <pre className="source-target-setting-path">{draft.preview}</pre> : !error && <p role="status">正在本地整理…</p>}
      {error && <p role="alert">{error}</p>}
      {saved ? <p role="status">工作简报已保存，未发送。</p> : <DsButton variant="primary" disabled={!draft || busy} onClick={save}>保存工作简报</DsButton>}
    </div>
  </DsDialog>
}
