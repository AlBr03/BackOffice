import { tenantSlug } from '@/lib/tenant-host'
import { createBrowserClient } from '@supabase/ssr'

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { global: { headers: { 'x-intertex-partner': typeof window === 'undefined' ? '' : tenantSlug(window.location.host) ?? '' } } }
  )
}