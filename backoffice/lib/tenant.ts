import 'server-only'
import { AsyncLocalStorage } from 'node:async_hooks'
import { cache } from 'react'
import { headers } from 'next/headers'
import { tenantSlug } from './tenant-host'
import { systemClient } from './supabase/system'
import { createClient } from './supabase/server'

export type Partner = { id: string; subdomain: string; name: string }
export const job = new AsyncLocalStorage<Partner>()
export const requestSlug = async () => tenantSlug((await headers()).get('host'))

const requestPartner = cache(async () => {
  const slug = await requestSlug()
  if (!slug || slug === 'admin' || slug === 'www') throw new Error('Unknown tenant')
  const db = systemClient()
  const { data } = await db.from('partners').select('id,subdomain,name').eq('active',true).eq('subdomain',slug).single()
  if (!data) throw new Error('Unknown tenant')
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (user && !(await client.from('partners').select('id').eq('id',data.id).maybeSingle()).data) throw new Error('Access denied')
  return data as Partner
})
export async function currentPartner() {
  return job.getStore() ?? requestPartner()
}

export async function platformActor() {
  if (await requestSlug() !== 'admin') return null
  const { data: { user } } = await (await createClient()).auth.getUser()
  if (!user) return null
  const { data } = await systemClient().from('platform_admins').select('user_id').eq('user_id',user.id).eq('active',true).maybeSingle()
  return data?.user_id as string | undefined
}
