// Only allow the tenant-scoped REST operations used by existing privileged handlers.
const tables = new Set(['orders','profiles','order_items','order_activity_log','order_files','order_messages',
  'order_conversations','order_conversation_reads','business_settings','dropdown_settings','notification_read_state',
  'partner_email_settings','email_outbox','partner_memberships','email_delivery_log','stores'])
export function scopeRequest(input: string, init: RequestInit, partner: string) {
  const url = new URL(input)
  const method = init.method ?? 'GET'
  if (!['GET','HEAD','POST','PATCH','DELETE'].includes(method)) throw new Error('Invalid method')
  const opts = { ...init, cache: 'no-store' as const }
  if (!url.pathname.startsWith('/rest/v1/')) throw new Error('Unexpected request')
  const table = url.pathname.slice('/rest/v1/'.length)
  if (!tables.has(table)) throw new Error('Unexpected relation')
  if (method === 'POST' || method === 'PATCH') {
    const body = JSON.parse(String(init.body))
    const bind = (row: Record<string,unknown>) => ({ ...row, partner_id: partner })
    opts.body = JSON.stringify(Array.isArray(body) ? body.map(bind) : bind(body))
    url.searchParams.delete('columns')
  }
  if (method !== 'POST') url.searchParams.append('partner_id','eq.' + partner)
  return { url, opts }
}
