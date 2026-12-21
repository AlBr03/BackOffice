import { createHmac, timingSafeEqual } from 'node:crypto'

export function address(input: string) {
  if (typeof input!=='string' || /[\r\n]/.test(input)) throw new Error('address')
  const value = input.trim().toLowerCase()
  if (value.length > 254 || value.includes('..') || !/^[a-z0-9_+%-][a-z0-9._+%-]{0,63}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(value) || value.includes('.@'))
    throw new Error('address')
  return value
}
export function addresses(list: string[]) {
  return [...new Set(list.map(address))]
}
export type Identity = {
  sender_name: string; sender_email: string | null; reply_to: string | null; domain_id: string | null
  verified_domain: string | null; verified_at: string | null; use_central: boolean; provider: string
}
export function approvedSender(config: Identity) {
  const sender = address(config.use_central ? process.env.INTERTEX_FROM || '' : config.sender_email || '')
  if (/[\r\n"<>]/.test(config.sender_name)) throw new Error('identity')
  const domain = sender.split('@')[1]
  if (!config.use_central && (!config.verified_at || domain !== config.verified_domain)) throw new Error('identity')
  if (config.use_central && config.provider !== 'resend') throw new Error('identity')
  if (config.provider !== 'resend' && sender !== process.env.MAIL_SENDER_ADDRESS) throw new Error('identity')
  return { sender, domain, reply: config.reply_to ? address(config.reply_to) : sender }
}
export function validSignature(headers: Headers, body: string, secret: string) {
  const id = headers.get('svix-id'), time = headers.get('svix-timestamp')
  if (!id || !time || !/^\d+$/.test(time) || Math.abs(Date.now()/1000-Number(time))>300 || !secret.startsWith('whsec_')) return false
  const key = Buffer.from(secret.slice(6),'base64')
  if (key.length < 16) return false
  const expected = createHmac('sha256',key).update([id,time,body].join('.')).digest()
  return (headers.get('svix-signature') || '').split(' ').some(item => {
    if (!item.startsWith('v1,')) return false
    const signature = Buffer.from(item.slice(3),'base64')
    return signature.length === expected.length && timingSafeEqual(signature,expected)
  })
}
export function failureStatus(attempt: number, reason: string) {
  if (['address','identity','configuration'].includes(reason)) return 'blocked'
  return attempt >= 6 || ['permanent','ambiguous'].includes(reason) ? 'failed' : 'retry'
}
