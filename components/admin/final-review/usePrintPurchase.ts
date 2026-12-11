import { useEffect, useState } from 'react'
import { choosePrintPurchase, type PrintPurchase } from '@/lib/print-purchase'
import type { FinalJobDetail } from '@/lib/finalReview'
import type { LineSelector } from '@/lib/admin-production-materials'

type Roster = {lines:PrintPurchase[]; lineScoped:boolean}
type Detail = {legacy:boolean; artifact:FinalJobDetail['print_artifact']; dedication:FinalJobDetail['dedication_snapshot']}

function usePrintRead<T>(url:string | null, revision:number) {
  const [state,setState] = useState<{key:string; data?:T; error?:string}>()
  const key = url && url + ':' + revision
  useEffect(() => {
    if (!url || !key) return
    const controller = new AbortController()
    async function load() {
      const res = await fetch(url!,{cache:'no-store',signal:controller.signal})
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Unable to verify the selected book.')
      if (!controller.signal.aborted) setState({key:key!,data})
    }
    load().catch(e => { if (!controller.signal.aborted) setState({key,error:e.message}) })
    return () => controller.abort()
  },[url,key])
  return state?.key === key ? state : undefined
}

export function usePrintPurchase(job:string | null, initial?:LineSelector) {
  const [choice,setChoice] = useState<{job:string;item:string}>()
  const [revision,refresh] = useState(0)
  const url = job && '/api/admin/final-jobs/' + job + '/print-purchases'
  const roster = usePrintRead<Roster>(url,revision)
  const lines = roster?.data?.lines ?? []
  const selected = choosePrintPurchase(lines,initial,choice?.job === job ? choice.item : undefined)
  const scoped = roster?.data?.lineScoped
  const detail = usePrintRead<Detail>(url && scoped && selected ? url+'?item='+selected.item : null,revision)
  return {lines,selected,scoped,detail:detail?.data,error:roster?.error || detail?.error,
    loaded:!!roster?.data,ready:!!selected && (!scoped || !!detail?.data),
    select:(item:string) => {if (job) setChoice({job,item})},reload:() => refresh(n=>n+1)}
}
