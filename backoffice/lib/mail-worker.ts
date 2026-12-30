import 'server-only'
import { systemClient } from './supabase/system'
import { createAdminClient } from './supabase/admin'
import { job, currentPartner } from './tenant'
import { addresses, failureStatus } from './mail-policy'
import { escapeHtml } from './business-settings'
import { queueMessage } from './queue-message'
import { deliver } from './resend'
import { getPublicAppUrl } from './public-url'
import { sendOrderCreatedEmail,sendOrderManagerOrderCreatedEmail,sendStoreManagerArticleOrderCreatedEmail,sendPrintOrderCreatedEmail } from './order-notifications'

async function expandCreated(id: string) {
  const tenant = await currentPartner()
  const db = await createAdminClient()
  const {data:order,error:readError} = await db.from('orders')
    .select('*,stores(name),order_items(backorder_quantity,product,quantity,product_code,size)').eq('id',id).single()
  if (readError) throw new Error('temporary')
  if (!order || order.partner_id !== tenant.id) throw new Error('permanent')
  const {data:settings,error:settingsError} = await db.from('partner_email_settings').select('*').single()
  if (settingsError) throw new Error('temporary')
  if (!settings) throw new Error('configuration')
  const url = (await getPublicAppUrl())+'/dashboard/orders/'+order.id
  const {data:staff,error} = await db.from('partner_memberships').select('user_id,store_id,role').eq('active',true)
    .in('role',['print','store_manager','order_manager'])
  if (error) throw new Error('temporary')
  const managers = staff.filter(person => person.role === 'store_manager' && person.store_id === order.store_id)
  const lookup = async (user: string) => {
    const { data,error } = await db.auth.admin.getUserById(user)
    if (error || !data.user.email) throw new Error('temporary')
    return data.user.email
  }
  const input = {...order,order_detail_url:url,store_manager_email:managers.length ? await lookup(managers[0].user_id) : null}
  await sendOrderCreatedEmail(input)
  for (const person of staff) {
    if (person.role==='print' && order.has_print) await sendPrintOrderCreatedEmail(await lookup(person.user_id),input)
    if (person.role!==order.article_order_responsibility) continue
    if (person.role==='order_manager') await sendOrderManagerOrderCreatedEmail(await lookup(person.user_id),input)
    if (person.role==='store_manager' && person.store_id===order.store_id) await sendStoreManagerArticleOrderCreatedEmail(await lookup(person.user_id),input)
  }
  if (!settings.enabled || !settings.enabled_events.includes('partner_created')) return
  if (!settings.notification_email) throw new Error('configuration')
  const to = addresses([settings.notification_email,...settings.additional_notification_emails]).join(',')
  const subject = 'Nieuwe bestelling #'+order.order_number
  const detail = order.club_name+' · '+order.quantity+' artikelen · '+(order.stores?.name || tenant.name)
  await queueMessage('partner_created',order.order_number,{to,subject,text:[tenant.name,subject,detail,url].join('\n'),
    html:'<div style="max-width:560px;margin:auto;font:16px/1.6 Arial;color:#132033"><div style="background:#082d78;color:white;padding:20px">'+escapeHtml(tenant.name)+'</div><h2>'+escapeHtml(subject)+'</h2><p>'+escapeHtml(detail)+'</p><a style="display:inline-block;padding:12px 20px;background:#082d78;color:white" href="'+escapeHtml(url)+'">Bestelling bekijken</a></div>'})
}

export async function processOne() {
  const db = systemClient()
  const {data,error} = await db.rpc('claim_mail')
  if (error) throw new Error('Claim failed')
  const row = data?.[0]
  if (!row) return false
  let status = 'expanded', provider = null, detail = null
  try {
    const {data:partner,error} = await db.from('partners').select('id,name,subdomain').eq('id',row.partner_id).eq('active',true).single()
    if (error || !partner) throw new Error('temporary')
    if (row.event_type === 'expand_created') await job.run(partner,()=>expandCreated(row.order_id))
    else {
      const {data:settings,error:configError} = await db.from('partner_email_settings').select('*').eq('partner_id',partner.id).single()
      const {data:order,error:orderError} = await db.from('orders').select('id,customer_email,order_items(backorder_quantity)').eq('partner_id',partner.id).eq('id',row.order_id).single()
      if (configError || orderError) throw new Error('temporary')
      if (!settings || !order) throw new Error('configuration')
      if (settings.provider !== 'resend' && (process.env.INTERTEX_LEGACY_PARTNER_ID!==partner.id || process.env.INTERTEX_LEGACY_VERIFIED!=='true')) throw new Error('identity')
      if (['created','status_changed','ready','completed','proof_ready','conversation_reply'].includes(row.event_type)
          && !addresses((order.customer_email || '').split(',')).includes(row.payload.to)) throw new Error('address')
      if (!['created','status_changed','ready','completed','proof_ready','conversation_reply','partner_created'].includes(row.event_type)) {
        const {data:allowed,error} = await db.rpc('active_staff_address',{p_partner:partner.id,p_email:row.payload.to})
        if (error) throw new Error('temporary')
        if (!allowed) throw new Error('address')
      }
      if (row.attempts>1 && Date.now()-Date.parse(row.created_at)>23*3600000) throw new Error('ambiguous')
      const incomplete = ['ready','completed'].includes(row.event_type) &&
        (!Array.isArray(order.order_items) || order.order_items.some((item: {backorder_quantity:number}) => item.backorder_quantity > 0))
      if (settings.sending_enabled===false || incomplete) status='skipped'
      else if (row.event_type==='partner_created' && (!settings.enabled || !settings.enabled_events.includes('partner_created') ||
        !addresses([settings.notification_email,...settings.additional_notification_emails]).includes(row.payload.to))) status='skipped'
      else {
        const result = await deliver(settings,row.payload,row.id,row.attempts)
        status=result.status
        provider=result.id
      }
    }
  } catch (e) {
    detail = e instanceof Error && ['address','configuration','identity','permanent','ambiguous'].includes(e.message) ? e.message : 'temporary'
    status=failureStatus(row.attempts,detail)
  }
  const result = await db.rpc('finish_mail',{p_id:row.id,p_lease:row.lease,p_status:status,p_provider:provider,p_detail:detail})
  if (result.error || !result.data) throw new Error('Lease expired')
  return true
}
