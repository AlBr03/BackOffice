'use client'

import {useState} from 'react'
import {backorderFields, backorderSummary, receive, type Backorder} from '@/lib/backorders'
import type {ProductLine} from '@/lib/order-fields'

export function BackorderEditor({line, onChange, standalone=false}: {line:ProductLine; onChange:(value:Backorder)=>void; standalone?:boolean}) {
  const [delivery,setDelivery] = useState('')
  const open = line.backorder_quantity ?? 0
  const received = receive(line,Number(delivery))
  function update(value: Backorder) {
    setDelivery('')
    onChange(value)
  }
  return <div style={{margin:'12px 16px', display:'grid',gap:10}}>
    {open === 0 ? <button type="button" className="ui-link-button" style={{justifySelf:'start'}}
      onClick={()=>update({backorder_quantity:line.quantity})}>+ Nalevering</button> :
      <fieldset style={{margin:0,minWidth:0,border:'1px solid var(--border)',borderRadius:14,padding:14,background:'var(--warning-background)'}}>
        <legend style={{fontWeight:700,color:'var(--warning-text)'}}>Nalevering</legend>
        <div style={{display:'grid',gap:12}}>
          <div aria-live="polite">{!Number.isInteger(open) || open > line.quantity ? 'Controleer het openstaande aantal.' :
            <>{line.quantity-open} beschikbaar · <strong>{open} van {line.quantity} open</strong></>}</div>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,180px),1fr))',gap:12}}>
            <label>Openstaand aantal<input type="number" min={1} max={line.quantity} required
              value={open || ''} onChange={e=>update({backorder_quantity:e.target.valueAsNumber || NaN})}/></label>
            <label>Verwacht op (optioneel)<input type="date" value={line.backorder_date ?? ''}
              onChange={e=>onChange({backorder_date:e.target.value})}/></label>
          </div>
          <label>Interne notitie (optioneel)<input maxLength={250} value={line.backorder_note ?? ''}
            onChange={e=>onChange({backorder_note:e.target.value})}/></label>
          <div className="ui-actions">
            <label>Nu ontvangen<input type="number" min={1} max={open || undefined} value={delivery} placeholder="Aantal"
              ref={input=>{input?.setCustomValidity(delivery ? 'Klik eerst op Ontvangst verwerken of maak dit veld leeg.' : '')}}
              onChange={e=>setDelivery(e.target.value)}/></label>
            <button type="button" disabled={!received} onClick={()=>received && update(received)}>Ontvangst verwerken</button>
            <button type="button" onClick={()=>update(backorderFields({}))}>Alles ontvangen</button>
            <button type="button" className="ui-link-button" onClick={()=>update(backorderFields({}))}>Nalevering verwijderen</button>
          </div>
          <small>{standalone ? 'Klik op Nalevering opslaan om de wijzigingen te bewaren.' : 'Sla de order op om de wijzigingen te bewaren.'}</small>
        </div>
      </fieldset>}
  </div>
}

export function PartialReady({lines,ready,onChange}:{lines:ProductLine[];ready:boolean;onChange:(ready:boolean)=>void}) {
  const {open,available}=backorderSummary(lines.filter(line=>line.product.trim()))
  if (!open || available<=0) return null
  return <label style={{display:'flex',gap:10,alignItems:'center',margin:16}}>
    <input style={{width:'auto'}} type="checkbox" checked={ready} onChange={e=>onChange(e.target.checked)}/>
    Beschikbaar deel gereed ({available} stuks) · geen afhaalmail
  </label>
}
