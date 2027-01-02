import Link from 'next/link'
import {notFound} from 'next/navigation'
import {overview} from '@/lib/platform-server'
import {dateNL,phase} from '@/lib/platform'
import {tenantOrigin} from '@/lib/tenant-host'
import {PartnerMail} from '@/components/partner-mail'
import {administer} from '../actions'

const labels:Record<string,string>={numbering:'Ordernummering',create:'Aanmaak',update:'Organisatie en domein',activate:'Activering',deactivate:'Deactivering',admin:'Beheerder koppelen',access:'Toegang',invite:'Uitnodiging voorbereiden',retry:'Account opnieuw koppelen',resend:'Uitnodiging versturen',sender:'Afzender',recipients:'Ontvangers',test:'Testmail',domain:'Domeincontrole',store:'Winkel',sending:'Verzending',cancel:'Annulering'}
export default async function Detail({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{result?:string}>}) {
  const {rows,db}=await overview()
  const {id}=await params
  const p=rows.find(row=>row.id===id)
  if(!p) notFound()
  const {result}=await searchParams
  const [{data:s},{data:stores},{data:members},{data:invites},{data:logs}]=await Promise.all([
    db.from('partner_setup').select('*').eq('partner_id',id).single().throwOnError(),
    db.from('stores').select('name').eq('partner_id',id).throwOnError(),
    db.from('partner_memberships').select('user_id,active').eq('partner_id',id).eq('role','admin').throwOnError(),
    db.from('partner_invites').select('*').eq('partner_id',id).throwOnError(),
    db.from('platform_audit').select('id,action,actor,created_at,metadata').eq('partner_id',id).not('action','like','request:%').order('created_at',{ascending:false}).limit(20).throwOnError()
  ])
  const admins=await Promise.all(members.map(async m=>{
    const {data}=await db.auth.admin.getUserById(m.user_id)
    return {...m,email:data.user?.email,confirmed:!!data.user?.email_confirmed_at}
  }))
  const {data:counter}=await db.from('partner_numbers').select('next_number').eq('partner_id',id).single().throwOnError()
  const hidden=<input type="hidden" name="partner" value={id}/>
  return <div className="tenant-controls">
    <Link href="/platform">← Alle partners</Link>
    {result && <p className="ui-card" role="status">{result==='saved'?'Opgeslagen.':result==='mock'?'Test gesimuleerd. Er is niets verzonden.':result==='accepted'?'Testbericht geaccepteerd door de provider.':'Actie mislukt. Controleer de invoer, domeincontrole, accountkoppeling en mailinstellingen.'}</p>}
    <section className="ui-card">
      <div className="ui-eyebrow">{phase(p)} · {p.active?'Toegang aan':'Toegang uit'}</div>
      <h1 className="ui-title">{p.name}</h1><p>{tenantOrigin(p.subdomain)} · {id}</p>
      <p>{p.members} accounts · {p.orders} orders · Laatste orderwijziging {dateNL(p.last_order)} · Laatste mailacceptatie {dateNL(p.last_mail)}</p>
      {!p.admins && <p>Er is nog geen actieve beheerder gekoppeld.</p>}
      {!s.domain_checked_at && <p>Controleer eerst DNS, HTTPS en het inlogscherm op het aangegeven adres.</p>}
      {!p.verified && <p>De mailafzender is nog niet geverifieerd.</p>}
      <form action={administer}>{hidden}
        <button name="action" value={p.active?'deactivate':'activate'} disabled={!p.active && (!p.admins||!s.domain_checked_at)}>{p.active?'Partner deactiveren':'Partner activeren'}</button>
      </form>
    </section>
    <section className="ui-card"><h2>Organisatie en domein</h2>
      <form action={administer}>{hidden}
        <label>Bedrijfsnaam<input required name="name" defaultValue={p.name}/></label>
        <label>Subdomein<input required name="slug" readOnly={p.active} defaultValue={p.subdomain}/></label>
        <label>Contactpersoon<input required name="contact" defaultValue={s.contact_name||''}/></label>
        <label>E-mailadres<input required type="email" name="email" defaultValue={s.contact_email||''}/></label>
        <label>Bedrijfsinformatie<textarea name="info" maxLength={1000} defaultValue={s.company_info||''}/></label>
        <button name="action" value="update">Opslaan</button>
      </form>
      <small>Deactiveer vóór een domeinwijziging. Het oude adres blijft gereserveerd. Oude links worden niet doorgestuurd.</small>
      <form action={administer}>{hidden}<input type="hidden" name="slug" value={p.subdomain}/>
        <label><input required type="checkbox" name="checked"/> DNS, HTTPS en domeintoewijzing handmatig gecontroleerd</label>
        <button name="action" value="domain">Controle vastleggen</button>
      </form>
      Laatste handmatige controle: {dateNL(p.domain_checked_at)}
      <h3>Ordernummering</h3>
      {counter.next_number>999999 ? <p>Nummerreeks uitgeput</p> : <form action={administer}>{hidden}
        <input type="hidden" name="previous_number" value={counter.next_number}/>
        <label>Volgend ordernummer<input key={counter.next_number} name="next_number" type="number" min={counter.next_number} max={999999} required defaultValue={counter.next_number}/></label>
        <p>Je kunt het nummer alleen verhogen. Bestaande orders behouden hun nummer.</p>
        <button name="action" value="numbering" disabled={counter.next_number===999999}>Nummer verhogen</button>
      </form>}
      <h3>Winkels</h3>{stores.map(store=>store.name).join(' · ') || 'Geen winkels'}
      <form action={administer}>{hidden}<label>Winkelnaam<input required name="name"/></label><button name="action" value="store">Winkel toevoegen</button></form>
    </section>
    <section className="ui-card"><h2>Beheerders</h2>
      {admins.map(m=><form key={m.user_id} action={administer}>{hidden}
        <input type="hidden" name="user" value={m.user_id}/>
        <label><input type="checkbox" name="active" defaultChecked={m.active}/> {m.email||m.user_id} · {m.confirmed?'Bevestigd':'Nog niet bevestigd'}</label>
        <button name="action" value="access">Toegang opslaan</button>
      </form>)}
      <h3>Uitnodigingen</h3>
      <p>Bereid het account voor, controleer het domein en activeer de partner. Verstuur daarna de uitnodiging.</p>
      {invites.map(i=>{
        const member=admins.find(m=>m.user_id===i.user_id)
        return <form key={i.id} action={administer}>{hidden}<input type="hidden" name="invite" value={i.id}/>
          <span>{i.email} · {i.state==='revoked'||member?.active===false?'Ingetrokken':member?.confirmed?'Bevestigd':i.state==='failed'?'Mislukt':i.state==='sent'?'Verzonden':'In voorbereiding'}</span>
          {i.state!=='revoked' && !member?.confirmed && member?.active!==false && <>
            <button name="action" value={i.user_id?'resend':'retry'} disabled={!!i.user_id && (!p.active||!p.domain_checked_at)}>{!i.user_id?'Koppeling opnieuw proberen':i.state==='sent'?'Opnieuw versturen':'Uitnodiging versturen'}</button>
            {!i.user_id && <button name="action" value="cancel">Intrekken</button>}
          </>}
        </form>
      })}
      <form action={administer}>{hidden}
        <label>Naam<input required name="name" maxLength={120}/></label>
        <label>Nieuw e-mailadres<input required type="email" name="email"/></label>
        <button name="action" value="invite">Uitnodiging voorbereiden</button>
      </form>
      <details><summary>Bestaand, bevestigd account zonder organisatie koppelen</summary>
        <form action={administer}>{hidden}<label>Naam<input required name="name"/></label><label>Auth-gebruikers-ID<input name="user" required/></label><button name="action" value="admin">Koppelen</button></form>
      </details>
    </section>
    <section className="ui-card"><h2>E-mail</h2><PartnerMail platform id={id}/></section>
    <section className="ui-card"><h2>Recente beheeracties</h2>
      {logs.map(log=>{const [state,key]=log.action.split(':');return <p key={log.id}>{dateNL(log.created_at)} · {labels[key]||'Beheer'} · {state==='failed'?'Mislukt':state==='mock'?'Gesimuleerd':'Uitgevoerd'} · {log.actor}</p>})}
    </section>
  </div>
}
