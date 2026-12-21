import { SettingsShell } from '@/components/settings-shell'
import { PartnerMail } from '@/components/partner-mail'
import { currentPartner } from '@/lib/tenant'
import { createClient } from '@/lib/supabase/server'
import { notFound } from 'next/navigation'

export default async function SettingsMailPage({searchParams}:{searchParams:Promise<{result?:string}>}) {
  const client=await createClient()
  const {data:{user}}=await client.auth.getUser()
  if(!user || (await client.from('profiles').select('role').eq('id',user.id).single()).data?.role!=='admin') notFound()
  const partner=await currentPartner()
  const {result}=await searchParams
  return <SettingsShell currentPath="/dashboard/settings/mail" title="Mailinstellingen" description={partner.name}>
    {result && <p role="status">{result==='saved'?'Opgeslagen.':'Controleer de e-mailadressen.'}</p>}
    <PartnerMail id={partner.id}/>
  </SettingsShell>
}
