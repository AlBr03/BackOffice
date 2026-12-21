import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isOfficeLikeRole, isStoreLikeRole } from '@/lib/roles'

const ALLOWED_ROLES = new Set([
  'pending',
  'store',
  'store_manager',
  'office',
  'order_manager',
  'print',
  'admin',
])

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Niet ingelogd.' }, { status: 401 })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (!profile || !isOfficeLikeRole(profile.role)) {
    return NextResponse.json({ error: 'Geen toegang.' }, { status: 403 })
  }

  const body = (await request.json()) as
    | { full_name?: string; role?: string | null; store_id?: string | null }
    | undefined

  const role = body?.role ?? 'pending'

  if (!ALLOWED_ROLES.has(role)) {
    return NextResponse.json({ error: 'Ongeldige rol.' }, { status: 400 })
  }

  const storeId = isStoreLikeRole(role) ? body?.store_id ?? null : null

  if (isStoreLikeRole(role) && !storeId) {
    return NextResponse.json({ error: 'Selecteer een winkel voor deze rol.' }, { status: 400 })
  }

  if (user.id !== id && role !== 'admin') {
    const { data: target, error } = await supabase.from('profiles').select('role').eq('id', id).maybeSingle()
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    if (target?.role === 'admin') {
      return NextResponse.json({ error: 'Alleen de beheerder kan de eigen rol wijzigen.' }, { status: 403 })
    }
  }

  const { error } = await supabase.from('profiles').update({
    full_name: body?.full_name?.trim() || null,
    role,
    store_id: storeId,
  }).eq('id',id).select('id').single()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: error.code === '42501' ? 403 : 400 })
  }

  return NextResponse.json({ ok: true })
}

export async function DELETE(
  _: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Niet ingelogd.' }, { status: 401 })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (!profile || !isOfficeLikeRole(profile.role)) {
    return NextResponse.json({ error: 'Geen toegang.' }, { status: 403 })
  }

  const { data: target } = await supabase.from('profiles').select('id,role').eq('id',id).single()
  if (!target || (target.role === 'admin' && user.id !== id)) return NextResponse.json({ error:'Geen toegang' }, {status:403})
  const admin = await createAdminClient()
  const result = await admin.from('partner_memberships').update({ active:false }).eq('user_id',target.id).select('user_id').single()
  return result.error ? NextResponse.json({error:'Wijziging mislukt'},{status:400}) : NextResponse.json({ok:true})
}
