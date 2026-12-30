export type PartnerRow = {
  id:string; name:string; subdomain:string; active:boolean; created_at:string
  activated_at:string|null; domain_checked_at:string|null; members:number; admins:number
  orders:number; last_order:string|null; last_mail:string|null; sending:boolean; verified:boolean; failed:boolean
}
export function phase(p:PartnerRow) {
  if (p.failed) return 'Fout'
  if (!p.active) return p.activated_at ? 'Inactief' : 'In inrichting'
  return p.admins ? 'Actief' : 'Fout'
}
export function partnerSlug(raw:string) {
  const slug=raw.trim().toLowerCase()
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(slug) ||
    'admin www api auth app static mail smtp ftp support status cdn assets login platform dashboard localhost intertex webmail'.split(' ').includes(slug))
    throw new Error('Ongeldig subdomein')
  return slug
}
export function dateNL(value:string|null) {
  return value ? new Date(value).toLocaleString('nl-NL',{dateStyle:'medium',timeStyle:'short'}) : 'Onbekend'
}
export function filterPartners(rows:PartnerRow[],query:string,status:string,sort:string) {
  return rows.filter(p=>(!status || phase(p)===status) &&
    [p.name,p.subdomain,p.id].some(value=>value.toLowerCase().includes(query.trim().toLowerCase())))
    .sort((a,b)=>sort==='nieuw'?b.created_at.localeCompare(a.created_at):sort==='orders'?b.orders-a.orders:
      sort==='leden'?b.members-a.members:a.name.localeCompare(b.name,'nl'))
}
