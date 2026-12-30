import { environmentReady, tenantSlug, tenantOrigin, isDemoProject } from '@/lib/tenant-host'
import { systemClient } from './system'
import { accessDeniedPage } from '@/lib/access-denied'
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function updateSession(request: NextRequest) {
  const path = request.nextUrl.pathname
  const slug = tenantSlug(request.headers.get('host'))
  const deny = (status: number) => new NextResponse('Geen toegang', {status,headers:{'Cache-Control':'private, no-store'}})
  if (!environmentReady()) return deny(503)
  if (isDemoProject()) {
    if ((slug !== 'demo' && slug !== 'testpartner' && process.env.NEXT_PUBLIC_INTERTEX_STAGING_DOMAINS !== 'true') || path.startsWith('/api/mail/') || path.startsWith('/api/reminders/')) return deny(404)
  }
  if (['/api/reminders/orders','/api/mail/process','/api/mail/webhook'].includes(path)) return NextResponse.next()
  if (!slug) return deny(404)
  if (slug === 'www') {
    const legacy = process.env.INTERTEX_LEGACY_PARTNER_ID
    if (legacy && /^\/bestelstatus\/[a-zA-Z0-9_-]+$/.test(path)) {
      const {data} = await systemClient().from('partners').select('subdomain').eq('id',legacy).eq('active',true).single()
      if (data) return NextResponse.redirect(tenantOrigin(data.subdomain)+path,{status:307,headers:{'Cache-Control':'no-store'}})
    }
    return path === '/' ? new NextResponse('Intertex - Open het adres van uw organisatie.') : deny(404)
  }
  const platform = slug === 'admin'
  const adminRoute = path === '/platform' || path.startsWith('/platform/') || path.startsWith('/api/platform/')
  const login = ['/login','/forgot-password','/reset-password','/auth/recovery','/api/recovery'].includes(path)
  if (platform && path === '/') return NextResponse.redirect(new URL('/platform',tenantOrigin(slug)))
  if (!login && platform !== adminRoute) return deny(404)
  const db = systemClient()
  const partner = platform ? null : (await db.from('partners').select('id').eq('subdomain',slug).eq('active',true).maybeSingle()).data
  if (!platform && !partner) {
    if (isDemoProject() && path === '/') {
      return new NextResponse('Intertex demo is nog niet geactiveerd.', {status:503,headers:{'Cache-Control':'private, no-store'}})
    }
    return deny(404)
  }
  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const {data:{user}} = await supabase.auth.getUser()
  const publicRoute = login || ['/register','/api/register'].includes(path) ||
    path.startsWith('/bestelstatus/') || path.startsWith('/api/public/orders/')
  if (!user && !publicRoute) {
    if (path.startsWith('/api/')) return deny(401)
    return NextResponse.redirect(new URL('/login',tenantOrigin(slug)))
  }
  if (user) {
    const query = platform ? db.from('platform_admins').select('user_id') :
      db.from('partner_memberships').select('user_id').eq('partner_id',partner!.id)
    const access = await query.eq('user_id',user.id).eq('active',true).maybeSingle()
    if (!access.data) {
      if (path === '/login') {
        await supabase.auth.signOut({scope:'local'})
        response.headers.set('Cache-Control','no-store')
        return response
      }
      if (request.method === 'GET' && !path.startsWith('/api/') &&
          request.headers.get('accept')?.includes('text/html')) {
        return new NextResponse(accessDeniedPage(request.cookies.get('ui-mode')?.value === 'dark'), {
          status: 403,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'private, no-store',
            'X-Robots-Tag': 'noindex',
            'Referrer-Policy': 'no-referrer',
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
          },
        })
      }
      return deny(403)
    }
  }
  response.headers.set('Cache-Control','private, no-store')
  return response
}
