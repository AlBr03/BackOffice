import 'server-only'
import { createHash } from 'node:crypto'
import { createAdminClient } from './supabase/admin'
import { addresses } from './mail-policy'
import { currentPartner } from './tenant'

export type Message = { to: string; subject: string; html: string; text: string }
export async function queueMessage(event: string, number: string, message: Message) {
  const db = await createAdminClient()
  const tenant = await currentPartner()
  const {data: order} = await db.from('orders').select('id,partner_id,updated_at,personalisation_version,article_ordered_at,logos_ordered_at,expected_article_delivery_date').eq('order_number',number).single()
  if (!order || order.partner_id !== tenant.id) throw new Error('Order unavailable')
  let revision = order.updated_at
  if (['created','purchase_created','store_created','print_created','partner_created'].includes(event)) revision = 'created'
  if (event.startsWith('proof_')) {
    const { data } = await db.from('order_files').select('id').eq('order_id',order.id)
      .not('file_path','like','%/customer-logos/%').order('created_at',{ascending:false}).order('id').limit(1).single()
    if (!data) throw new Error('Proof unavailable')
    revision = data.id + ':' + order.personalisation_version
  }
  if (['article_order','logo_order','article_delivery','article_arrival'].includes(event))
    revision = [order.article_ordered_at,order.logos_ordered_at,order.expected_article_delivery_date].join(':')
  if (event.startsWith('conversation_')) {
    const { data } = await db.from('order_conversations').select('revision,last_message_id').eq('order_id',order.id).single()
    if (!data) throw new Error('Conversation unavailable')
    revision = data.revision + ':' + data.last_message_id
  }
  const recipients = addresses(message.to.split(','))
  const rows = recipients.map(to => ({
    partner_id: tenant.id, order_id: order.id, event_type: event,
    event_key: createHash('sha256').update(JSON.stringify([order.id,event,revision,to])).digest('hex'),
    payload: { html:message.html, text:message.text, to, subject:message.subject.replace(/[\r\n]/g,' ') }
  }))
  const {error} = await db.from('email_outbox').upsert(rows,{onConflict:'partner_id,event_key',ignoreDuplicates:true})
  if (error) throw new Error('Queue unavailable')
  return { skipped:false, provider:'outbox' }
}
