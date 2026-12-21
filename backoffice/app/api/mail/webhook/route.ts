import { validSignature } from '@/lib/mail-policy'
import { systemClient } from '@/lib/supabase/system'

export async function POST(request:Request) {
  const raw=await request.text()
  if(!validSignature(request.headers,raw,process.env.RESEND_WEBHOOK_SECRET || '')) return new Response(null,{status:401})
  const event=JSON.parse(raw)
  if(!['email.delivered','email.bounced','email.complained','email.failed','email.delivery_delayed','email.suppressed'].includes(event.type)) return new Response(null,{status:204})
  const db=systemClient()
  const {data}=await db.from('email_delivery_log').select('partner_id,outbox_id,event_type,attempt,provider_message_id')
    .eq('provider_message_id',event.data.email_id).eq('status','accepted').single()
  if(!data) return new Response(null,{status:503})
  const {error}=await db.from('email_delivery_log').upsert({...data,status:event.type.slice(6),provider_event_id:request.headers.get('svix-id')},
    {onConflict:'provider_event_id',ignoreDuplicates:true})
  return new Response(null,{status:error?503:204})
}
