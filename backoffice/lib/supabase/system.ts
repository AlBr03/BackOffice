import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { environmentReady, isDemoProject } from '@/lib/tenant-host'

// For platform operations, authentication checks and background dispatch only.
export function systemClient(transport?: typeof fetch) {
  if (!environmentReady()) throw new Error('Intertex environment not approved')
  const key = isDemoProject() ? process.env.INTERTEX_STAGING_SERVICE_KEY : process.env.SUPABASE_SERVICE_ROLE_KEY
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key!, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: transport ?? ((url, init) => fetch(url, { ...init, cache: 'no-store' })) },
  })
}
