import { backorderSummary } from '@/lib/backorders'

export function Backorders({items, ready, compact, internal}: {
  items?: Parameters<typeof backorderSummary>[0] | null
  ready?: boolean
  compact?: boolean
  internal?: boolean
}) {
  const {pending, open, available} = backorderSummary(items ?? [])
  if (!open) return null
  const summary = <span className="ui-pill" style={{background:'var(--warning-background)', color:'var(--warning-text)',whiteSpace:'normal'}}>
    Nalevering · {pending.length} {pending.length === 1 ? 'regel' : 'regels'} · {open} open
    {compact && ready && available > 0 ? ' · Deels gereed' : ''}
  </span>
  const details = <>
    <div>{available} beschikbaar{ready && available > 0 ? ' · Beschikbaar deel gereed' : ''}</div>
    {pending.map((item,index) => <div key={index} style={{overflowWrap:'anywhere'}}>
      <strong>{item.backorder_quantity} × {item.product}{item.size ? ' · '+item.size : ''}</strong>
      {!compact && <> · {item.quantity - (item.backorder_quantity ?? 0)} van {item.quantity} beschikbaar</>}
      {item.backorder_date && <> · Verwacht {item.backorder_date.split('-').reverse().join('-')}</>}
      {internal && item.backorder_note && <div>{item.backorder_note}</div>}
    </div>)}
  </>
  if (compact) return <details style={{marginTop:6,fontSize:13,fontWeight:400}}>
    <summary style={{cursor:'pointer'}}>{summary}</summary>{details}
  </details>
  return <div style={{padding:14,marginBlock:12,borderRadius:14,background:'var(--warning-background)',color:'var(--warning-text)',display:'grid',gap:5}}>
    <div>{summary}</div>{details}
  </div>
}
