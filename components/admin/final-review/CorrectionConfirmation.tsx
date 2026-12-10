import { useEffect,useRef,useState } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { AdminButton } from '@/components/admin/AdminUi'

type PurchaseChoice = { itemId: string; displayId: string; pending: boolean }

export function CorrectionConfirmation({ job, draft, published, opening, shared, close, reopen, refresh }: {
  job:string; draft:number; published:number; opening:boolean; shared?:boolean; close:()=>void; reopen:(itemId?:string)=>Promise<void>; refresh:()=>Promise<void>
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [state,setState]=useState<{changedPages:number[];token:string}>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
  const independent = opening && shared
  const [choices, setChoices] = useState<PurchaseChoice[]>()
  const [itemId, setItemId] = useState('')
  useEffect(() => {
    if (!independent) return
    const abort = new AbortController()
    setChoices(undefined)
    setItemId('')
    setError('')
    async function loadChoices() {
      const response = await fetch('/api/admin/final-jobs/' + job + '/reopen?revision=' + published,
        { cache: 'no-store', signal: abort.signal })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not check purchases')
      if (!abort.signal.aborted) setChoices(result.choices)
    }
    void loadChoices().catch(error => {
      if (!abort.signal.aborted) setError(error instanceof Error ? error.message : 'Could not check purchases')
    })
    return () => abort.abort()
  }, [independent, job, published, attempt])
  const url='/api/admin/final-jobs/'+job+'/cancel-corrections'
  useEffect(()=>{const el=dialog.current;el?.showModal();return ()=>el?.close()},[])
  useEffect(()=>{
    if(opening)return
    const abort=new AbortController()
    async function inspect() {
      const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        signal:abort.signal,body:JSON.stringify({draft})})
      const data=await res.json()
      if(!res.ok)throw new Error(data.error || 'Cannot check this draft')
      if(!abort.signal.aborted){setState(data);setError('')}
    }
    inspect().catch(e=>{if(!abort.signal.aborted)setError(e.message)})
    return ()=>abort.abort()
  },[url,draft,opening,attempt])
  const count=state?.changedPages.length ?? 0
  const title=opening?'Open a correction draft?':!state?'Check working draft':count?'Discard changes to '+count+' '+(count===1?'page?':'pages?'):'Return to released PDF?'
  async function confirm(){
    if (busy || (independent && !choices?.some(choice => choice.itemId === itemId && !choice.pending))) return
    setError('')
    setBusy(true)
    try {
      if(opening)await reopen(independent ? itemId : undefined)
      else {
        if(!state)return
        const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({draft,token:state.token})})
        if(!res.ok)throw new Error((await res.json()).error || 'Could not restore PDF')
        await refresh()
      }
      close()
    }catch(e){setState(undefined);setError(e instanceof Error?e.message:'Unable to complete action')}
    finally{setBusy(false)}
  }
  return <dialog ref={dialog} onCancel={e=>{e.preventDefault();if(!busy)close()}} aria-labelledby="correction-title" className="m-auto w-[min(28rem,94vw)] rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-card)] p-6 text-[var(--admin-page-ink)] shadow-xl backdrop:bg-black/45">
    <div className="flex items-center justify-between"><span className="rounded-xl bg-amber-100 p-3 text-amber-900"><RotateCcw size={20}/></span><button disabled={busy} aria-label="Close" onClick={close}><X size={20}/></button></div>
    <h2 id="correction-title" className="my-3 text-xl font-bold">{independent ? 'Which book needs changes?' : title}</h2>
    {independent && <fieldset disabled={busy} className="mb-4 grid max-h-[36vh] gap-2 overflow-y-auto">
      <legend className="mb-2 text-sm">Only the selected book will get a separate draft.</legend>
      {!choices && !error && <p role="status">Checking purchases…</p>}
      {choices?.length === 0 && <p role="status">No unprinted books are available for corrections.</p>}
      {choices?.map(choice => (
        <label key={choice.itemId} className="flex items-center gap-3 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-surface)] p-3 has-checked:border-[var(--admin-accent-dp)]">
          <input type="radio" name="purchase" disabled={choice.pending} checked={itemId === choice.itemId}
            onChange={() => setItemId(choice.itemId)} />
          <span className="break-all text-sm"><strong>#{choice.displayId}</strong> · Book {choice.itemId.slice(0,8).toUpperCase()}
            {choice.pending && <span className="block">Awaiting upgrade payment confirmation</span>}
          </span>
        </label>
      ))}
    </fieldset>}
    <p className="text-sm leading-6">{opening?'Customers keep the published PDF while you edit the working pages.':
      state?count?'Changes to pages '+state.changedPages.map(n=>n+1).join(', ')+' will be discarded.':'No pages or approvals have changed.':'Checking the latest page changes…'}</p>
    <p className="my-4 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-surface)] p-3 text-sm">{opening?'Verify the print package again before print release.':'The customer keeps the same PDF and original review deadline. No email will be sent.'}</p>
    {error && <p role="alert">{error} <button onClick={()=>setAttempt(attempt+1)}>Refresh</button></p>}
    <div className="mt-4 flex justify-end gap-2"><AdminButton disabled={busy} tone="secondary" onClick={close}>{opening?'Cancel':'Keep editing'}</AdminButton>
      <AdminButton disabled={busy || (!opening && !state) || Boolean(independent && !itemId)} tone={count?'danger':'primary'} onClick={()=>void confirm()}>{busy && independent ? 'Copying and verifying…' : opening?'Open draft':count?'Discard & restore':'Restore Rev '+published}</AdminButton></div>
  </dialog>
}
