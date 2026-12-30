import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  sendOrderCompletedEmail,
  sendOrderReadyForPickupEmail,
  sendOrderStatusChangedEmail,
  sendPrintProofReadyEmail,
  shouldSendOrderCompletedEmail,
  shouldSendOrderReadyForPickupEmail,
} from '@/lib/order-notifications'
import { getPublicAppUrl } from '@/lib/public-url'
import {
  isOfficeLikeRole,
  isStoreLikeRole,
  STORE_MANAGER_ROLE,
} from '@/lib/roles'

type RouteContext = {
  params: Promise<{ id: string }>
}

export async function POST(request: NextRequest, context: RouteContext) {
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
    .select('role, store_id')
    .eq('id', user.id)
    .single()

  const body = (await request.json()) as
    | {
        type?: 'created' | 'status_changed' | 'print_proof_ready'
        changeSummary?: string
        fileName?: string
      }
    | undefined

  const { data: order, error } = await supabase
    .from('orders')
    .select(
      `
      id,
      order_number,
      tracking_token,
      club_name,
      customer_email,
      article_status,
      article_order_responsibility,
      article_out_of_stock,
      expected_article_delivery_date,
      article_delivery_reminder_days_before,
      print_status,
      print_supplier,
      print_instructions,
      notes,
      delivery_date,
      deadline,
      store_id,
      has_print,
      stores (
        name
      ),
      order_items (
        backorder_quantity,
        product,
        quantity,
        product_code,
        size
      )
    `
    )
    .eq('id', id)
    .single()

  if (error || !order) {
    return NextResponse.json({ error: 'Order niet gevonden.' }, { status: 404 })
  }

  const canNotify =
    isOfficeLikeRole(profile?.role) ||
    (profile?.role === 'print' && order.has_print) ||
    (isStoreLikeRole(profile?.role) && profile?.store_id === order.store_id)

  if (!canNotify) {
    return NextResponse.json({ error: 'Geen toegang.' }, { status: 403 })
  }

  let storeManagerEmail: string | null = null

  if (order.store_id) {
    const { data: storeManagerProfile } = await supabase
      .from('profiles')
      .select('id')
      .eq('store_id', order.store_id)
      .eq('role', STORE_MANAGER_ROLE)
      .limit(1)
      .maybeSingle()

    if (storeManagerProfile?.id) {
      try {
        const admin = await createAdminClient()
        const { data: storeManagerAuthUser } = await admin.auth.admin.getUserById(
          storeManagerProfile.id
        )

        storeManagerEmail = storeManagerAuthUser.user?.email ?? null
      } catch (managerEmailError) {
        console.error(
          'Hoofdverantwoordelijke winkelmail kon niet worden opgehaald',
          managerEmailError
        )
      }
    }
  }

  const notificationOrder = {
    ...order,
    store_manager_email: storeManagerEmail,
    order_detail_url: (await getPublicAppUrl())+'/dashboard/orders/'+id,
  }

  if (body?.type === 'status_changed' && body.changeSummary) {
    const result = shouldSendOrderCompletedEmail(notificationOrder)
      ? await sendOrderCompletedEmail(notificationOrder)
      : shouldSendOrderReadyForPickupEmail(notificationOrder)
        ? await sendOrderReadyForPickupEmail(notificationOrder)
        : await sendOrderStatusChangedEmail(notificationOrder, body.changeSummary)
    return NextResponse.json({ ok: true, ...result })
  }

  if (body?.type === 'print_proof_ready') {
    const admin = await createAdminClient()
    const fileName = typeof body.fileName === 'string' && body.fileName.trim()
      ? body.fileName.trim()
      : 'printvoorbeeld'

    if (!order.has_print) {
      return NextResponse.json(
        { error: 'Voor deze order is geen printvoorbeeld van toepassing.' },
        { status: 400 }
      )
    }

    const { data: printPreviewFiles } = await admin
      .from('order_files')
      .select('id')
      .eq('order_id', id)
      .not('file_path', 'like', '%/customer-logos/%')
      .limit(1)

    if ((printPreviewFiles ?? []).length === 0) {
      return NextResponse.json(
        { error: 'Er is nog geen printvoorbeeldbestand toegevoegd.' },
        { status: 400 }
      )
    }

    const { error: proofUpdateError } = await admin
      .from('orders')
      .update({
        print_proof_status: 'pending',
        print_proof_feedback: null,
        print_proof_responded_at: null,
      })
      .eq('id', id)

    if (proofUpdateError) {
      return NextResponse.json({ error: proofUpdateError.message }, { status: 400 })
    }

    const { error: activityError } = await admin.from('order_activity_log').insert({
      order_id: id,
      action_type: 'print_proof_ready',
      description: `Printvoorbeeld klaar voor beoordeling: ${fileName}`,
      performed_by: user.id,
    })

    if (activityError) {
      return NextResponse.json({ error: activityError.message }, { status: 400 })
    }

    const result = await sendPrintProofReadyEmail(notificationOrder)
    return NextResponse.json({ ok: true, ...result })
  }

  // Only submit_order may register a creation event.
  return NextResponse.json({error:'Ongeldig evenement.'},{status:400})
}
