import { administer } from '@/app/platform/actions'
import { systemClient } from '@/lib/supabase/system'

export async function PartnerMail({id,platform=false}:{id:string;platform?:boolean}) {
  const db=systemClient()
  const {data:config}=await db.from('partner_email_settings').select('*').eq('partner_id',id).single()
  const {data:logs}=await db.from('email_delivery_log').select('id,event_type,status,created_at,detail').eq('partner_id',id).order('created_at',{ascending:false}).limit(15)
  if(!config) return <p>Mailinstellingen niet beschikbaar.</p>
  return <section className="tenant-controls">
    <h3>Ordermeldingen</h3>
    <form action={administer}>
      <input type="hidden" name="partner" value={id}/>
      <label>Hoofdadres<input name="email" type="email" required defaultValue={config.notification_email || ''}/></label>
      <label>Extra adressen, gescheiden door komma’s<input name="extra" defaultValue={config.additional_notification_emails.join(', ')}/></label>
      <label><input type="checkbox" name="enabled" defaultChecked={config.enabled}/> Partnerpostvak actief</label>
      <label><input type="checkbox" name="created" defaultChecked={config.enabled_events.includes('partner_created')}/> Iedere nieuwe bestelling</label>
      <button name="action" value="recipients">Ontvangers opslaan</button>
    </form>
    <h3>Afzender</h3>
    <p>{config.sender_name} · {config.use_central?'Intertex': config.sender_email || 'Geen afzender'} · {config.provider} · {config.verified_at || config.use_central?'Goedgekeurd':'Niet geverifieerd'}</p>
    {platform && <form action={administer}>
      <input type="hidden" name="partner" value={id}/>
      <label>Naam afzender<input name="name" required defaultValue={config.sender_name}/></label>
      <label>Provider<select name="provider" defaultValue={config.provider}><option>resend</option><option>smtp</option><option>microsoft-graph</option></select></label>
      <label>Eigen afzender<input type="email" name="sender" defaultValue={config.sender_email || ''}/></label>
      <label>Resend domein-ID<input name="domain" defaultValue={config.domain_id || ''}/></label>
      <label>Antwoordadres<input type="email" name="reply" defaultValue={config.reply_to || ''}/></label>
      <label><input type="checkbox" name="central" defaultChecked={config.use_central}/> Centrale Intertex-afzender</label>
      <label><input type="checkbox" required name="authorized"/> Toestemming voor deze afzender en het antwoordadres gecontroleerd</label>
      <button name="action" value="sender">Verifiëren en opslaan</button>
    </form>}
    {platform && <>
      <form action={administer}>
        <input type="hidden" name="partner" value={id}/>
        <label><input type="checkbox" name="active" defaultChecked={config.sending_enabled}/> Uitgaande ordermails toestaan</label>
        <button name="action" value="sending">Verzending opslaan</button>
      </form>
      <form action={administer}>
        <input type="hidden" name="partner" value={id}/>
        <button name="action" value="test">Testbericht aan mijzelf</button>
        <small>{process.env.INTERTEX_LIVE_MAIL==='true'?'Naar je eigen beheeradres':'Testmodus ? geen externe verzending'}</small>
      </form>
    </>}
    <details><summary>Laatste afleverpogingen</summary>
      {logs?.map(row=><p key={row.id}>{new Date(row.created_at).toLocaleString('nl-NL')} · {row.event_type} · {row.status} {row.detail}</p>)}
      {!logs?.length && <p>Nog geen meldingen.</p>}
    </details>
  </section>
}
