const testPartnerHost = 'backoffice-demo-one.vercel.app'

function hostedDemo() {
  return process.env.NEXT_PUBLIC_HOSTED_DEMO === 'true' ||
    (isDemoProject() && process.env.VERCEL_ENV === 'production')
}

function previewHost(slug: string) {
  const demo = process.env.NEXT_PUBLIC_DEMO_HOST
  const test = process.env.NEXT_PUBLIC_TESTPARTNER_HOST
  const valid = /^[a-z0-9-]+\.vercel\.app$/
  if (!demo || !test || demo === test || !valid.test(demo) || !valid.test(test)) return null
  return slug === 'demo' ? demo : slug === 'testpartner' ? test : null
}

export function tenantSlug(host: string | null, root = process.env.NEXT_PUBLIC_INTERTEX_ROOT || 'intertex.nl') {
  if (!host || !/^[a-z0-9.-]+(:[0-9]+)?$/i.test(host)) return null
  const domain = root.toLowerCase()
  const value = host.toLowerCase()
  if (hostedDemo() && domain === 'intertex.nl') {
    if (value === testPartnerHost) return 'testpartner'
    if (value !== 'demo.intertex.nl' && process.env.NEXT_PUBLIC_INTERTEX_STAGING_DOMAINS !== 'true') return null
  }
  if (domain === 'intertex-preview.invalid') {
    return ['demo', 'testpartner'].find(slug => previewHost(slug) === value) ?? null
  }
  const name = domain === 'localhost' ? value.replace(/:\d{1,5}$/, '') : value
  if (name === domain || name === 'www.' + domain) return 'www'
  if (!name.endsWith('.' + domain)) return null
  const slug = name.slice(0, -domain.length - 1)
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(slug) && !['api','auth','app','static','mail'].includes(slug) ? slug : null
}

export function tenantOrigin(slug: string) {
  const root = process.env.NEXT_PUBLIC_INTERTEX_ROOT || 'intertex.nl'
  if (hostedDemo() && slug === 'testpartner') return 'https://' + testPartnerHost
  if (root === 'intertex-preview.invalid') {
    const host = previewHost(slug)
    if (!host) throw new Error('Unknown preview partner')
    return 'https://' + host
  }
  return root === 'localhost' ? 'http://' + slug + '.localhost:' + (process.env.PORT || '3000') : 'https://' + slug + '.' + root
}

export function isDemoProject() {
  return process.env.VERCEL_PROJECT_ID === 'prj_3W89q2ad60H8xdXPbQRji4zJDCK5'
}

export function environmentReady() {
  if (isDemoProject() && process.env.VERCEL_ENV === 'production') {
    return process.env.VERCEL_GIT_COMMIT_REF === 'feature/multi-tenant-intertex' &&
      process.env.INTERTEX_STAGING_URL === 'https://xfivejkyjyqxsdzaygxt.supabase.co' &&
      process.env.NEXT_PUBLIC_SUPABASE_URL === process.env.INTERTEX_STAGING_URL &&
      process.env.NEXT_PUBLIC_INTERTEX_ROOT === 'intertex.nl' &&
      !!process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY &&
      !!process.env.INTERTEX_STAGING_SERVICE_KEY &&
      process.env.INTERTEX_PRODUCTION_APPROVED !== 'true' &&
      process.env.INTERTEX_LIVE_MAIL === 'false' &&
      process.env.INTERTEX_AUTH_MAIL === 'false' &&
      process.env.ENABLE_PUBLIC_REGISTRATION === 'false'
  }
  if (process.env.VERCEL_ENV === 'production') return process.env.INTERTEX_PRODUCTION_APPROVED === 'true'
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  return !!url && url === process.env.INTERTEX_STAGING_URL && !!process.env.INTERTEX_STAGING_SERVICE_KEY &&
    process.env.INTERTEX_STAGING_SERVICE_KEY === process.env.SUPABASE_SERVICE_ROLE_KEY
}
