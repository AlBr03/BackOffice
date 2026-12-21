import { notFound } from 'next/navigation'
import { platformActor } from '@/lib/tenant'
import { systemClient } from '@/lib/supabase/system'
import { PartnerMail } from '@/components/partner-mail'
import { tenantOrigin } from '@/lib/tenant-host'
import { administer } from './actions'

export default async function Platform({searchParams}:{searchParams:Promise<{result?:string}>}) {
  const actor=await platformActor()
  if(!actor) notFound()
  const db=systemClient()
  await db.from('platform_audit').insert({actor,action:'platform.view'}).throwOnError()
  const {data:partners}=await db.from('partners').select('id,name,subdomain,active,stores(name),partner_memberships(user_id,role,active)').order('name').throwOnError()
  const {result}=await searchParams
  return <div className="tenant-controls" style={{maxWidth:960,margin:'32px auto'}}>
    <h1>Partnerbeheer</h1>
    {result && <p role="status">{result==='saved'?'Opgeslagen.':'Niet opgeslagen. Controleer invoer, domeinverificatie en bevoegdheden.'}</p>}
    <form action={administer} className="ui-card">
      <label>Organisatie<input name="name" required/></label>
      <label>Subdomein<input name="slug" required/></label>
      <button name="action" value="create">Inactieve partner toevoegen</button>
    </form>
    {partners.map(p=><article className="ui-card" id={p.id} key={p.id}>
      <h2>{p.name} · {p.active?'Actief':'Inactief'}</h2>
      <p>{tenantOrigin(p.subdomain)}</p>
      <form action={administer}>
        <input type="hidden" name="partner" value={p.id}/>
        <label>Naam<input required name="name" defaultValue={p.name}/></label>
        <label>Subdomein<input required name="slug" defaultValue={p.subdomain}/></label>
        <label><input type="checkbox" name="active" defaultChecked={p.active}/> Actief</label>
        <button name="action" value="update">Partner opslaan</button>
      </form>
      <h3>Winkels en beheerders</h3>
      <p>{p.stores.map(s=>s.name).join(' · ') || 'Geen winkels'}</p>
      <form action={administer}>
        <input type="hidden" name="partner" value={p.id}/>
        <label>Winkelnaam<input required name="name"/></label>
        <button name="action" value="store">Winkel toevoegen</button>
      </form>
      {p.partner_memberships.filter(m=>m.role==='admin').map(m=><form key={m.user_id} action={administer}>
        <input type="hidden" name="partner" value={p.id}/><input type="hidden" name="user" value={m.user_id}/>
        <label><input type="checkbox" name="active" defaultChecked={m.active}/> {m.user_id}</label>
        <button name="action" value="access">Toegang wijzigen</button>
      </form>)}
      <form action={administer}>
        <input type="hidden" name="partner" value={p.id}/>
        <label>Naam beheerder<input required name="name"/></label>
        <label>Bevestigde Auth-gebruiker (UUID)<input required name="user"/></label>
        <button name="action" value="admin">Beheerder koppelen</button>
      </form>
      <PartnerMail platform id={p.id}/>
    </article>)}
  </div>
}
