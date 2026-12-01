'use client'

import { useEffect, useState } from 'react'
import { AdminButton, AdminPanel } from '@/components/admin/AdminUi'

export function AdminTestVoucherControl() {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const endpoint = '/api/admin/gift-test-voucher'

  useEffect(() => {
    const controller = new AbortController()
    fetch(endpoint, {cache:'no-store',signal:controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error()
        const result = await response.json()
        if (!controller.signal.aborted) { setEnabled(result.enabled); setError('') }
      })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load the voucher status.') })
    return () => controller.abort()
  }, [reload])

  async function toggle() {
    if (enabled === null || busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:!enabled})})
      if (!response.ok) throw new Error()
      setEnabled((await response.json()).enabled)
    } catch {
      setEnabled(null)
      setError('Could not confirm the change. Reload the current status.')
    } finally { setBusy(false) }
  }

  return <AdminPanel className="p-5">
    <h2 className="text-xl font-semibold">Christmas gift · Test discount code</h2>
    <p className="mt-2 max-w-xl text-sm leading-6 text-[var(--admin-page-muted)]">Anyone with the code can pay US$1 per gift order, including prepaid shipping. It works for both editions and can be reused while enabled.</p>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <span role="status">{enabled === null ? (error ? 'Status unavailable' : 'Loading…') : enabled ? 'Enabled' : 'Disabled'}</span>
      {enabled !== null && <AdminButton onClick={toggle} disabled={busy}>{busy ? 'Saving…' : enabled ? 'Disable voucher' : 'Enable voucher'}</AdminButton>}
      {error && <AdminButton onClick={() => { setError(''); setReload(value => value+1) }}>Reload status</AdminButton>}
    </div>
    {error && <p role="alert" className="mt-2 text-sm">{error}</p>}
  </AdminPanel>
}
