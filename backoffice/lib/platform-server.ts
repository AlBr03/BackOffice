import 'server-only'
import { notFound } from 'next/navigation'
import { createClient as authClient } from '@supabase/supabase-js'
import { platformActor } from './tenant'
import { systemClient } from './supabase/system'
import { tenantOrigin } from './tenant-host'
import type { PartnerRow } from './platform'

export async function overview() {
  const actor=await platformActor()
  if (!actor) notFound()
  const db=systemClient()
  const rows:PartnerRow[]=[]
  for(let offset=0;;offset+=250){
    const {data}=await db.rpc('platform_overview',{p_actor:actor}).order('id').range(offset,offset+249).throwOnError()
    rows.push(...data)
    if(data.length<250) break
  }
  return {rows,db,actor}
}

export async function provisionAdmin(actor:string,partner:string,id:string,send:boolean) {
  const db=systemClient()
  const {data:invite}=await db.from('partner_invites').select('email,state').eq('partner_id',partner).eq('id',id).single().throwOnError()
  if(invite.state==='revoked') throw new Error('Ingetrokken')
  const args={p_actor:actor,p_partner:partner,p_invite:id}
  try {
    let {data:user}=await db.rpc('platform_attach',args).throwOnError()
    if(!user){
      const result=await db.auth.admin.createUser({email:invite.email, email_confirm:false,
        app_metadata:{intertex_invitation:id}})
      if(result.error) throw new Error('Account niet aangemaakt')
      user=(await db.rpc('platform_attach',args).throwOnError()).data
      if(!user) throw new Error('Koppeling mislukt')
    }
    if(!send) return
    const {data:p}=await db.from('partners').select('subdomain').eq('id',partner).eq('active',true).single().throwOnError()
    await db.from('partner_setup').select('partner_id').eq('partner_id',partner).not('domain_checked_at','is',null).single().throwOnError()
    if(process.env.INTERTEX_AUTH_MAIL!=='true' || process.env.VERCEL_ENV!=='production') throw new Error('Uitnodigingen staan uit')
    const auth=authClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {auth:{persistSession:false,autoRefreshToken:false}})
    const result=await auth.auth.signInWithOtp({email:invite.email,options:{
      shouldCreateUser:false,emailRedirectTo:tenantOrigin(p.subdomain)+'/auth/recovery'}})
    if(result.error) throw new Error('Verzending mislukt')
    await db.from('partner_invites').update({state:'sent',updated_at:new Date().toISOString()})
      .eq('partner_id',partner).eq('id',id).neq('state','revoked').throwOnError()
  } catch {
    await db.from('partner_invites').update({state:'failed',updated_at:new Date().toISOString()})
      .eq('partner_id',partner).eq('id',id).neq('state','revoked').throwOnError()
    throw new Error('Uitnodiging mislukt')
  }
}
