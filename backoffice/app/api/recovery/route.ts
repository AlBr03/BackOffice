import { requestSlug } from '@/lib/tenant'
import { tenantOrigin } from '@/lib/tenant-host'
import { createClient } from '@/lib/supabase/server'
import { systemClient } from '@/lib/supabase/system'

export async function POST(request: Request) {
  const slug=await requestSlug()
  if(!slug || request.headers.get('origin')!==tenantOrigin(slug)) return new Response(null,{status:403})
  const {email}=await request.json()
  if (typeof email!=='string' || email.length>254) return new Response(null,{status:400})
  const {data}=await systemClient().rpc('recovery_allowed',{p_slug:slug,p_email:email.trim()})
  if (data && process.env.VERCEL_ENV==='production' && process.env.INTERTEX_AUTH_MAIL==='true') {
    await (await createClient()).auth.resetPasswordForEmail(email.trim(),{redirectTo:tenantOrigin(slug)+'/auth/recovery'})
  }
  return Response.json({ok:true})
}
