'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { currentPartner, platformActor, requestSlug } from '@/lib/tenant'
import { systemClient } from '@/lib/supabase/system'
import { createClient } from '@/lib/supabase/server'
import { address, addresses } from '@/lib/mail-policy'
import { headers } from 'next/headers'
import { partnerSlug } from '@/lib/platform'
import { provisionAdmin } from '@/lib/platform-server'
import { approvedSender } from '@/lib/mail-policy'
import { deliver, verifyDomain } from '@/lib/resend'
import { tenantOrigin } from '@/lib/tenant-host'

export async function administer(form: FormData) {
  const field = (name:string) => String(form.get(name) || '').trim()
  const operation = field('action')
  const slug=await requestSlug()
  if(!slug || (await headers()).get('origin')!==tenantOrigin(slug)) throw new Error('Geen toegang')
  const platform = slug === 'admin'
  if(!['numbering','create','update','store','admin','access','recipients','sender','invite','retry','resend','cancel','activate','deactivate','domain','test','sending'].includes(operation)) throw new Error('Ongeldige actie')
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
  if(operation==='create') partnerId=''
  const metadata = {active:form.has('active'),target:['access','admin'].includes(operation) && /^[a-f0-9-]{36}$/i.test(field('user')) ? field('user') : undefined}
  const audit = await db.from('platform_audit').insert({actor,metadata,partner_id:partnerId || null,action:'request:'+operation.slice(0,40)})
  if(audit.error) throw new Error('Audit unavailable')
  let outcome='saved'
  try {
    const value=field('name')
    if (platform && operation !== 'create' && !/^[0-9a-f-]{36}$/i.test(partnerId)) throw new Error()
    if(operation==='numbering'){
      const next=Number(field('next_number'))
      const previous=Number(field('previous_number'))
      if(!Number.isInteger(next)||next<100000||next>999999||next<=previous) throw new Error()
      await db.from('partner_numbers').update({next_number:next}).eq('partner_id',partnerId)
        .eq('next_number',previous).select('partner_id').single().throwOnError()
    } else if(operation==='create' || operation==='update') {
      const slug=partnerSlug(field('slug'))
      if(!value || value.length>120) throw new Error()
      const contact=field('contact'), email=address(field('email')), info=field('info')
      if(!contact || contact.length>120 || info.length>1000) throw new Error()
      if(operation==='create') {
        const {data}=await db.rpc('platform_provision',{p_actor:actor,p_name:value,p_slug:slug,p_contact:contact,p_email:email,
          p_info:info,p_brand:field('brand')||value,p_color:field('color'),p_store:field('store'),
          p_admin:field('administrator'),p_admin_email:address(field('admin_email'))}).throwOnError()
        partnerId=data
        const {data:inv}=await db.from('partner_invites').select('id').eq('partner_id',partnerId).single().throwOnError()
        await provisionAdmin(actor,partnerId,inv.id,false)
      } else {
        const {data:p}=await db.from('partners').select('active,subdomain').eq('id',partnerId).single().throwOnError()
        if(p.active && p.subdomain!==slug) throw new Error()
        await db.from('partners').update({name:value,subdomain:slug,updated_at:new Date().toISOString()}).eq('id',partnerId).eq('active',p.active).select('id').single().throwOnError()
        await db.from('partner_setup').update({contact_name:contact,contact_email:email,company_info:info}).eq('partner_id',partnerId).throwOnError()
      }
    } else if(operation==='domain'){
      if(!form.has('checked')) throw new Error()
      await db.from('partners').select('id').eq('id',partnerId).eq('subdomain',partnerSlug(field('slug'))).single().throwOnError()
      await db.from('partner_setup').update({domain_checked_at:new Date().toISOString()}).eq('partner_id',partnerId).throwOnError()
    } else if(operation==='activate'||operation==='deactivate'){
      if(operation==='activate'){
        await db.from('partner_memberships').select('user_id').eq('partner_id',partnerId).eq('role','admin').eq('active',true).limit(1).single().throwOnError()
        await db.from('partner_setup').select('partner_id').eq('partner_id',partnerId).not('domain_checked_at','is',null).single().throwOnError()
      }
      await db.from('partners').update({active:operation==='activate',updated_at:new Date().toISOString()}).eq('id',partnerId).select('id').single().throwOnError()
    } else if(operation==='invite'||operation==='retry'||operation==='resend'){
      let id=field('invite')
      if(operation==='invite'){
        const {data}=await db.from('partner_invites').insert({partner_id:partnerId,email:address(field('email')),full_name:value}).select('id').single().throwOnError()
        id=data.id
      }
      await provisionAdmin(actor,partnerId,id,operation==='resend')
    } else if(operation==='cancel'){
      await db.from('partner_invites').update({state:'revoked'}).eq('id',field('invite')).eq('partner_id',partnerId).is('user_id',null).select('id').single().throwOnError()
    } else if(operation==='test'||operation==='sending'){
      const {data:config}=await db.from('partner_email_settings').select('*').eq('partner_id',partnerId).single().throwOnError()
      if(operation==='test'){
        await db.from('partners').select('id').eq('id',partnerId).eq('active',true).single().throwOnError()
        const {data:self}=await db.auth.admin.getUserById(actor)
        approvedSender(config)
        const result=await deliver(config,{to:address(self.user?.email||''),subject:'Intertex testbericht',text:'Test van de afzender.',html:'<p>Test van de afzender.</p>'},crypto.randomUUID(),1)
        outcome=result.status==='mock'?'mock':'accepted'
      } else {
        if(form.has('active')) approvedSender(config)
        await db.from('partner_email_settings').update({sending_enabled:form.has('active')}).eq('partner_id',partnerId).throwOnError()
      }
    } else if(operation==='store') {
      if(!value || value.length>120) throw new Error()
      await db.from('stores').insert({partner_id:partnerId,name:value}).throwOnError()
    } else if(operation==='admin') {
      // An existing, unassigned Supabase identity only. Never transfer an employee.
      const id=field('user')
      const {data}=await db.auth.admin.getUserById(id)
      if(!data.user?.email_confirmed_at || !value || value.length>120) throw new Error()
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
  await db.from('platform_audit').insert({actor,metadata,partner_id:partnerId || null,action:outcome+':'+operation.slice(0,40)}).throwOnError()
  revalidatePath(path,'layout')
  if(platform && /^[0-9a-f-]{36}$/i.test(partnerId)) redirect('/platform/'+partnerId+'?result='+outcome)
  redirect(path+'?result='+outcome+(platform?'#'+encodeURIComponent(partnerId):''))
}
