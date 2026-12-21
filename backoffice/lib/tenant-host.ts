export function tenantSlug(host: string | null, root = process.env.NEXT_PUBLIC_INTERTEX_ROOT || 'intertex.nl') {
  if (!host || !/^[a-z0-9.-]+(:[0-9]+)?$/i.test(host)) return null
  const domain = root.toLowerCase()
  const value = host.toLowerCase()
  const name = domain === 'localhost' ? value.replace(/:\d{1,5}$/, '') : value
  if (name === domain || name === 'www.' + domain) return 'www'
  if (!name.endsWith('.' + domain)) return null
  const slug = name.slice(0, -domain.length - 1)
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(slug) && !['api','auth','app','static','mail'].includes(slug) ? slug : null
}

export function tenantOrigin(slug: string) {
  const root = process.env.NEXT_PUBLIC_INTERTEX_ROOT || 'intertex.nl'
  return root === 'localhost' ? 'http://' + slug + '.localhost:' + (process.env.PORT || '3000') : 'https://' + slug + '.' + root
}

export function environmentReady() {
  if (process.env.VERCEL_ENV === 'production') return process.env.INTERTEX_PRODUCTION_APPROVED === 'true'
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  return !!url && url === process.env.INTERTEX_STAGING_URL && !!process.env.INTERTEX_STAGING_SERVICE_KEY &&
    process.env.INTERTEX_STAGING_SERVICE_KEY === process.env.SUPABASE_SERVICE_ROLE_KEY
}
