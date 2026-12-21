'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { currentPartner, platformActor, requestSlug } from '@/lib/tenant'
import { systemClient } from '@/lib/supabase/system'
import { createClient } from '@/lib/supabase/server'
import { address, addresses } from '@/lib/mail-policy'
import { verifyDomain } from '@/lib/resend'
import { tenantSlug } from '@/lib/tenant-host'

export async function administer(form: FormData) {
  const field = (name:string) => String(form.get(name) || '').trim()
  const operation = field('action')
  const platform = await requestSlug() === 'admin'
  let partnerId = field('partner')
  let actor
  if (platform) actor = await platformActor()
  else if (operation === 'recipients') {
    const client = await createClient()
    const { data:{user} } = await client.auth.getUser()
    if (user && (await client.from('profiles').select('role').eq('id',user.id).single()).data?.role==='admin') {
      actor=user.id
      partnerId=(await currentPartner()).id
    }
  }
  if (!actor) throw new Error('Geen toegang')
  const db=systemClient()
  const path = platform ? '/platform' : '/dashboard/settings/mail'
  const audit = await db.from('platform_audit').insert({actor,partner_id:partnerId || null,action:'request:'+operation.slice(0,40)})
  if(audit.error) throw new Error('Audit unavailable')
  let outcome='saved'
  try {
    const value=field('name')
    if (platform && operation !== 'create' && !/^[0-9a-f-]{36}$/i.test(partnerId)) throw new Error()
    if(operation==='create' || operation==='update') {
      const slug=field('slug').toLowerCase()
      if(!value || !slug || tenantSlug(slug+'.intertex.nl','intertex.nl')!==slug) throw new Error()
      const record={name:value,subdomain:slug,updated_at:new Date().toISOString()}
      if(operation==='create') {
        const {data}=await db.from('partners').insert(record).select('id').single().throwOnError()
        partnerId=data.id
      } else {
        await db.from('partners').update({...record,active:form.has('active')}).eq('id',partnerId).select('id').single().throwOnError()
      }
    } else if(operation==='store') {
      if(!value) throw new Error()
      await db.from('stores').insert({partner_id:partnerId,name:value}).throwOnError()
    } else if(operation==='admin') {
      // An existing, unassigned Supabase identity only. Never transfer an employee.
      const id=field('user')
      const {data}=await db.auth.admin.getUserById(id)
      if(!data.user?.email_confirmed_at || !value) throw new Error()
      await db.from('profiles').insert({partner_id:partnerId,id,full_name:value,role:'admin'}).throwOnError()
    } else if(operation==='access') {
      await db.from('partner_memberships').update({active:form.has('active')}).eq('partner_id',partnerId)
        .eq('user_id',field('user')).eq('role','admin').select('user_id').single().throwOnError()
    } else if(operation==='recipients') {
      const primary=address(field('email'))
      const extra=addresses(field('extra').split(',').map(s=>s.trim()).filter(Boolean)).filter(s=>s!==primary)
      if(extra.length>20) throw new Error()
      await db.from('partner_email_settings').update({
        enabled:form.has('enabled'),notification_email:primary,additional_notification_emails:extra,
        enabled_events:form.has('created') ? ['partner_created'] : []
      }).eq('partner_id',partnerId).select('partner_id').single().throwOnError()
    } else if(operation==='sender') {
      const provider=field('provider'),central=form.has('central')
      const sender=central ? address(process.env.INTERTEX_FROM || '') : address(field('sender'))
      const domain=sender.split('@')[1]
      const domainId=central ? process.env.INTERTEX_DOMAIN_ID : field('domain')
      if (!form.has('authorized') || !value || (!central && (domain==='intertex.nl' || domain.endsWith('.intertex.nl')))) throw new Error()
      if(provider==='resend') await verifyDomain(domainId || '',domain,true)
      else if(central || process.env.MAIL_PROVIDER!==provider || process.env.MAIL_SENDER_ADDRESS!==sender ||
        process.env.INTERTEX_LEGACY_PARTNER_ID!==partnerId || process.env.INTERTEX_LEGACY_VERIFIED!=='true') throw new Error()
      await db.from('partner_email_settings').update({
        provider,sender_name:value,sender_email:central?null:sender,reply_to:field('reply')?address(field('reply')):null,
        use_central:central,domain_id:central?null:domainId || null,verified_domain:central?null:domain,
        verified_at:central?null:new Date().toISOString()
      }).eq('partner_id',partnerId).select('partner_id').single().throwOnError()
    } else throw new Error()
  } catch { outcome='failed' }
  await db.from('platform_audit').insert({actor,partner_id:partnerId || null,action:outcome+':'+operation.slice(0,40)}).throwOnError()
  revalidatePath(path)
  redirect(path+'?result='+outcome+(platform?'#'+encodeURIComponent(partnerId):''))
}
