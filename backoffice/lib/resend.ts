import 'server-only'
import { address, approvedSender, type Identity } from './mail-policy'
import type { Message } from './queue-message'
import { sendMail } from './mail'

async function resend(path: string, init: RequestInit, domain = false) {
  const key = domain ? process.env.RESEND_DOMAIN_KEY : process.env.RESEND_API_KEY
  if (!key) throw new Error('configuration')
  const response = await fetch('https://api.resend.com/' + path,{
    ...init, cache:'no-store',signal: AbortSignal.timeout(10000),
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...init.headers}
  })
  if (!response.ok) throw new Error([408,409,429].includes(response.status) || response.status>=500 ? 'temporary' : 'permanent')
  return response.json()
}
export async function verifyDomain(id: string, domain: string, requestVerification=false) {
  if (!/^[a-z0-9-]{8,80}$/i.test(id)) throw new Error('configuration')
  const path = 'domains/'+id
  const record = await resend(path,{},true)
  if (record.name !== domain || record.id !== id) throw new Error('identity')
  if (record.status !== 'verified' || (record.capabilities && record.capabilities.sending !== 'enabled')) {
    if (requestVerification) await resend(path+'/verify',{method:'POST'},true)
    throw new Error('identity')
  }
}
export async function deliver(settings: Identity, mail: Message, key: string, attempts: number) {
  const to = address(mail.to)
  if (process.env.VERCEL_ENV !== 'production' || process.env.INTERTEX_LIVE_MAIL !== 'true') return {status:'mock',id:null}
  const {sender,domain,reply} = approvedSender(settings)
  if (settings.provider !== 'resend') {
    // Graph and SMTP have no equivalent retry key. Never replay an ambiguous submission.
    if (attempts > 1 || settings.provider !== process.env.MAIL_PROVIDER) throw new Error('ambiguous')
    try {
      const result = await sendMail({...mail,to,replyTo:reply}, sender)
      if (result.skipped) throw new Error('configuration')
      return {status:'accepted',id:null}
    } catch { throw new Error('ambiguous') }
  }
  await verifyDomain((settings.use_central ? process.env.INTERTEX_DOMAIN_ID : settings.domain_id) || '',domain)
  const result = await resend('emails',{method:'POST',headers:{'Idempotency-Key':key},
    body:JSON.stringify({from:settings.sender_name+' <'+sender+'>',to:[to],reply_to:reply,subject:mail.subject,text:mail.text,html:mail.html})})
  if (!result.id) throw new Error('temporary')
  return {status:'accepted',id:result.id}
}
