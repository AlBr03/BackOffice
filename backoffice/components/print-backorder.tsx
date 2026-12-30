'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { backorderError, backorderFields } from '@/lib/backorders'
import type { ProductLine } from '@/lib/order-fields'
import { BackorderEditor } from './backorder-editor'

export function PrintBackorder({ orderId, itemId, line }: {
  orderId: string
  itemId: string
  line: ProductLine
}) {
  const router = useRouter()
  const [edit, setEdit] = useState<{original:ProductLine; draft:ProductLine} | null>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')

  if (!edit) return <div style={{marginTop:10}}>
    <button type="button" onClick={()=>{
      setMessage('')
      setEdit({original:line, draft:{...line,backorder_quantity:line.backorder_quantity || line.quantity}})
    }}>{line.backorder_quantity ? 'Nalevering beheren' : 'Nalevering aanmelden'}</button>
    {message && <p role="status">{message}</p>}
  </div>

  const {original,draft} = edit
  return <form style={{marginBlock:12}} onSubmit={async event=>{
    event.preventDefault()
    if (saving) return
    const warning = backorderError([draft])
    if (warning) return setMessage(warning)
    const fields = backorderFields(draft)
    setSaving(true)
    setMessage('')
    try {
      const {error} = await createClient().rpc('manage_print_backorder', {
        p_order:orderId, p_item:itemId, p_quantity:fields.backorder_quantity,
        p_date:fields.backorder_date, p_note:fields.backorder_note,
        p_previous:[original.backorder_quantity,original.backorder_date,original.backorder_note],
      })
      if (error) {
        setMessage('Opslaan mislukt. Vernieuw de order en controleer de actuele nalevering.')
        return
      }
      setEdit(null)
      setMessage(fields.backorder_quantity ? 'Nalevering opgeslagen.' : 'Geen nalevering meer open op deze regel.')
      router.refresh()
    } catch {
      setMessage('Verbinding onderbroken. Vernieuw de order om de wijzigingen te controleren.')
    } finally {
      setSaving(false)
    }
  }}>
    <fieldset disabled={saving} style={{padding:0,border:0,minWidth:0}}>
      {draft.backorder_quantity === 0 ?
        <p>Na het opslaan staat er geen nalevering meer open voor dit artikel.</p> :
        <BackorderEditor standalone line={draft} onChange={patch=>setEdit({...edit,draft:{...draft,...patch}})} />}
      <div className="ui-actions">
        <button type="submit" disabled={!original.backorder_quantity && draft.backorder_quantity===0}>
          {saving ? 'Opslaan…' : 'Nalevering opslaan'}
        </button>
        <button type="button" onClick={()=>{setEdit(null);setMessage('')}}>Annuleren</button>
      </div>
      {message && <div role="alert">{message}</div>}
    </fieldset>
  </form>
}
