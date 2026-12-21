import 'server-only'
import { currentPartner } from '@/lib/tenant'
import { systemClient } from './system'
import { scopeRequest } from './scope'

export async function createAdminClient() {
  const tenant = await currentPartner()
  const db = systemClient()
  return systemClient(async (input, init = {}) => {
    const url = new URL(String(input))
    if (url.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin) throw new Error('Unexpected origin')
    const path = url.pathname
    if (path === '/rest/v1/rpc/conversation_action') {
      const { p_order } = JSON.parse(String(init.body))
      const { data } = await db.from('orders').select('id').eq('id',p_order).eq('partner_id',tenant.id).single()
      if (!data) throw new Error('Access denied')
    } else if (path.startsWith('/rest/v1/')) {
      const scoped = scopeRequest(url.href,init,tenant.id)
      return fetch(scoped.url,scoped.opts)
    } else if (path.startsWith('/storage/v1/object/')) {
      // Only paths derived from a tenant-bound order may be signed or removed.
      const paths = path.endsWith('/print-files') ? JSON.parse(String(init.body)).prefixes :
        [decodeURIComponent(path.split('/print-files/')[1] ?? '')]
      if (!Array.isArray(paths) || !paths.length) throw new Error('Invalid storage operation')
      for (const key of paths) {
        if (!/^[\da-f-]{36}\/[^\\%]+$/i.test(key) || key.includes('..')) throw new Error('Invalid path')
        const { data } = await db.from('orders').select('id').eq('id',key.split('/')[0]).eq('partner_id',tenant.id).single()
        if (!data) throw new Error('Access denied')
      }
    } else if (path.startsWith('/auth/v1/admin/users/') && (!init.method || init.method === 'GET')) {
      const { data } = await db.from('partner_memberships').select('user_id').eq('user_id',path.split('/').pop()!)
        .eq('partner_id',tenant.id).eq('active',true).single()
      if (!data) return Response.json({message:'Not found'},{status:404})
    } else if (!(path === '/auth/v1/admin/users' && init.method === 'POST')) throw new Error('Unsupported privileged operation')
    return fetch(input,{ ...init,cache:'no-store' })
  })
}
