import Link from 'next/link'
import {overview} from '@/lib/platform-server'
import {dateNL,filterPartners,phase} from '@/lib/platform'
import {administer} from './actions'

export default async function Platform({searchParams}:{searchParams:Promise<{q?:string;status?:string;sort?:string;result?:string}>}) {
  const {rows}=await overview()
  const {q='',status='',sort='',result}=await searchParams
  const partners=filterPartners(rows,q,status,sort)
  return <div className="tenant-controls">
    <div><div className="ui-eyebrow">Intertex · Centraal beheer</div><h1 className="ui-title">Partners</h1></div>
    <div className="platform-grid">
      {['Actief','In inrichting','Inactief','Fout'].map(label=><Link className="ui-card" key={label} href={'/platform?status='+encodeURIComponent(label)}>
        {label}<strong style={{display:'block',fontSize:32}}>{rows.filter(p=>phase(p)===label).length}</strong>
      </Link>)}
    </div>
    {result==='failed' && <p role="alert">Aanmaken mislukt. Controleer het subdomein, de contactgegevens en het beheerdersadres.</p>}
    <details className="ui-card"><summary>+ Nieuwe partner</summary>
      <form action={administer}>
        <fieldset><legend>1 · Organisatie</legend>
          <label>Bedrijfsnaam<input name="name" required maxLength={120}/></label>
          <label>Subdomein vóór .intertex.nl<input name="slug" required maxLength={63} pattern="[a-z0-9][a-z0-9\-]*"/></label>
          <label>Eerste winkel<input name="store" required defaultValue="Hoofdvestiging"/></label>
          <label>Bedrijfsinformatie<textarea name="info" maxLength={1000}/></label>
        </fieldset>
        <fieldset><legend>2 · Contact en huisstijl</legend>
          <label>Contactpersoon<input required name="contact" maxLength={120}/></label>
          <label>Contactadres<input type="email" name="email" required/></label>
          <label>Merknaam<input name="brand" placeholder="Bedrijfsnaam" maxLength={120}/></label>
          <label>Merkkleur<input type="color" name="color" defaultValue="#164196"/></label>
        </fieldset>
        <fieldset><legend>3 · Eerste beheerder</legend>
          <label>Volledige naam<input required name="administrator" maxLength={120}/></label>
          <label>Nieuw e-mailadres<input required name="admin_email" type="email"/></label>
          <p>De organisatie start inactief. Configureer na aanmaak het domein en de afzender. Er wordt nog geen uitnodiging verstuurd.</p>
          <button name="action" value="create">Partner voorbereiden</button>
        </fieldset>
      </form>
    </details>
    <section className="ui-card">
      <form method="get">
        <label>Zoeken<input name="q" defaultValue={q} placeholder="Naam, subdomein of ID"/></label>
        <label>Status<select name="status" defaultValue={status}><option value="">Alle statussen</option>{['Actief','Inactief','In inrichting','Fout'].map(x=><option key={x}>{x}</option>)}</select></label>
        <label>Sorteren<select name="sort" defaultValue={sort}><option value="">Naam</option><option value="nieuw">Nieuwste eerst</option><option value="leden">Meeste accounts</option><option value="orders">Meeste orders</option></select></label>
        <button>Toepassen</button><Link href="/platform">Wissen</Link>
      </form>
      <div style={{overflowX:'auto'}}><table className="platform-table">
        <thead><tr>{['Organisatie','Status','Domein','Accounts','Orders','E-mail','Laatste orderwijziging'].map(k=><th key={k}>{k}</th>)}</tr></thead>
        <tbody>{partners.map(p=><tr key={p.id}>
          <td><Link href={'/platform/'+p.id}><strong>{p.name}</strong></Link><small>{p.id}</small><small>Sinds {dateNL(p.created_at)}</small></td>
          <td><span className="ui-pill">{phase(p)}</span><small>{p.active?'Toegang aan':'Toegang uit'}</small></td>
          <td>{p.subdomain}.intertex.nl<small>{p.domain_checked_at?'Handmatig gecontroleerd':'Controle nodig'}</small></td>
          <td>{p.members}</td><td>{p.orders}</td>
          <td>{!p.verified?'Niet ingesteld':p.sending?'Ingeschakeld':'Uitgeschakeld'}</td>
          <td>{dateNL(p.last_order)}</td>
        </tr>)}</tbody>
      </table></div>
      {!partners.length && <p>Geen partners gevonden.</p>}
    </section>
  </div>
}
