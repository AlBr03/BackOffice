import { Backorders } from '@/components/backorders'
import { PrintBackorder } from '@/components/print-backorder'
import { OrderConversation } from '@/components/order-conversation'
import { ProductionOverview } from '@/components/production-overview'
import { Fragment } from 'react'
import { CopyArticleCodeButton } from '@/components/copy-article-code-button'
import { PersonalisationTable } from '@/components/personalisation-table'
import type { Personalisation } from '@/lib/personalisation'
import { loadDropdownSettings } from '@/lib/dropdown-settings-server'
import { dropdownLabel } from '@/lib/dropdown-settings'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { UploadForm } from '@/components/upload-form'
import { StatusForm } from '@/components/status-form'
import { OrderDetailLiveShell } from '@/components/order-detail-live-shell'
import { DeleteOrderButton } from '@/components/delete-order-button'
import { CopyTrackingLinkButton } from '@/components/copy-tracking-link-button'
import { parseProductDescription, sortProductLines } from '@/lib/order-fields'
import {
  getArticleOrderResponsibility,
  getArticleOrderResponsibilityStyle,
} from '@/lib/article-order-responsibility'
import { getPublicOrderTrackingUrl } from '@/lib/public-url'
import { isOfficeLikeRole, isStoreLikeRole, STORE_MANAGER_ROLE } from '@/lib/roles'
import { getLogoAction } from '@/lib/logo-action'
import {
  getArticleStatusStyle,
  getPrintStatusStyle,
} from '@/lib/order-status'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type PageProps = {
  params: Promise<{ id: string }>
}

type SignedOrderFile = {
  id: string
  file_name: string
  file_path: string
  mime_type: string | null
  created_at: string | null
  signedUrl: string | null
}

const ORDER_DETAIL_SELECT = `
  id,
  order_number,
  tracking_token,
  club_name,
  accepted_by,
  wefact_reference,
  wefact_quote_reference,
  wefact_quote_url,
  wefact_invoice_reference,
  wefact_invoice_url,
  logo_action,
  article_order_responsibility,
  supplier,
  article_out_of_stock,
  expected_article_delivery_date,
  article_delivery_reminder_days_before,
  print_supplier,
  customer_email,
  article_status,
  print_status,
  print_proof_status,
  print_proof_feedback,
  print_proof_responded_at,
  product_description,
  print_instructions,
  quantity,
  has_print,
  status,
  deadline,
  delivery_date,
  notes,
  created_at,
  updated_at,
  store_id,
  partial_ready,
  order_items (
    id,
    backorder_quantity,
    backorder_date,
    backorder_note,
    product,
    quantity,
    product_code,
    supplier_available_date,
    personalisation,
    size
  ),
  stores (
    id,
    name
  )
`

const ORDER_DETAIL_SELECT_WITHOUT_PRINT_PROOF = `
  id,
  order_number,
  tracking_token,
  club_name,
  accepted_by,
  wefact_reference,
  wefact_quote_reference,
  wefact_quote_url,
  wefact_invoice_reference,
  wefact_invoice_url,
  logo_action,
  article_order_responsibility,
  supplier,
  article_out_of_stock,
  expected_article_delivery_date,
  article_delivery_reminder_days_before,
  print_supplier,
  customer_email,
  article_status,
  print_status,
  product_description,
  print_instructions,
  quantity,
  has_print,
  status,
  deadline,
  delivery_date,
  notes,
  created_at,
  updated_at,
  store_id,
  partial_ready,
  order_items (
    id,
    backorder_quantity,
    backorder_date,
    backorder_note,
    product,
    quantity,
    product_code,
    supplier_available_date,
    personalisation,
    size
  ),
  stores (
    id,
    name
  )
`

const ORDER_DETAIL_SELECT_LEGACY = `
  id,
  order_number,
  tracking_token,
  club_name,
  accepted_by,
  wefact_reference,
  logo_action,
  article_order_responsibility,
  supplier,
  customer_email,
  article_status,
  print_status,
  product_description,
  print_instructions,
  quantity,
  has_print,
  status,
  deadline,
  delivery_date,
  notes,
  created_at,
  updated_at,
  store_id,
  partial_ready,
  order_items (
    id,
    backorder_quantity,
    backorder_date,
    backorder_note,
    product,
    quantity,
    product_code,
    supplier_available_date,
    personalisation,
    size
  ),
  stores (
    id,
    name
  )
`

function formatDate(value?: string | null) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('nl-NL')
}

function formatDateTime(value?: string | null) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('nl-NL')
}

function translatePrintProofStatus(value?: string | null) {
  switch (value) {
    case 'approved':
      return 'Goedgekeurd'
    case 'rejected':
      return 'Afgewezen'
    default:
      return 'Nog niet beoordeeld'
  }
}

function getStoreName(stores?: { name?: string | null } | { name?: string | null }[] | null) {
  const store = Array.isArray(stores) ? stores[0] : stores

  return store?.name ?? '-'
}

function renderWefactValue(reference?: string | null, url?: string | null) {
  const trimmedReference = reference?.trim()
  const trimmedUrl = url?.trim()

  if (!trimmedReference && !trimmedUrl) {
    return '-'
  }

  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div>{trimmedReference || '-'}</div>
      {trimmedUrl ? (
        <a
          href={trimmedUrl}
          target="_blank"
          rel="noreferrer"
          style={{ color: 'var(--intersport-blue)' }}
        >
          Open in Wefact
        </a>
      ) : null}
    </div>
  )
}

function withMissingPrintProofFields<T extends object>(order: T) {
  return {
    print_proof_status: 'pending',
    print_proof_feedback: null,
    print_proof_responded_at: null,
    ...order,
  }
}

function InfoField({
  label,
  value,
}: {
  label: string
  value: React.ReactNode
}) {
  return (
    <div>
      <div style={{ color: 'var(--text-soft)', fontSize: 13, marginBottom: 4 }}>{label}</div>
      <div style={{ fontWeight: 600 }}>{value}</div>
    </div>
  )
}

function PrintPreviewMini({ file }: { file?: SignedOrderFile | null }) {
  if (!file) {
    return (
      <div className="ui-card-soft" style={{ marginTop: 16, fontWeight: 600 }}>
        Er is nog geen printvoorbeeld geupload.
      </div>
    )
  }

  const previewUrl = file.signedUrl
  const mimeType = file.mime_type ?? ''
  const isPdfPreview = mimeType === 'application/pdf' || file.file_name.toLowerCase().endsWith('.pdf')
  const isImagePreview = mimeType.startsWith('image/')

  return (
    <div style={{ display: 'grid', gap: 8, marginTop: 16 }}>
      <div
        style={{
          position: 'relative',
          overflow: 'hidden',
          minHeight: 180,
          aspectRatio: '4 / 3',
          borderRadius: 14,
          background: 'var(--surface-alt)',
          border: '1px solid var(--border)',
          boxShadow: '0 10px 24px rgba(8,45,120,0.08)',
        }}
      >
        {previewUrl && isPdfPreview ? (
          <iframe
            src={`${previewUrl}#toolbar=0&navpanes=0`}
            title={`Printvoorbeeld ${file.file_name}`}
            style={{
              width: '100%',
              height: '100%',
              border: 0,
              pointerEvents: 'none',
              background: 'var(--surface)',
            }}
          />
        ) : null}

        {previewUrl && isImagePreview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt={`Printvoorbeeld ${file.file_name}`}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              display: 'block',
              background: 'var(--surface)',
            }}
          />
        ) : null}

        {!previewUrl || (!isPdfPreview && !isImagePreview) ? (
          <div
            style={{
              height: '100%',
              minHeight: 180,
              display: 'grid',
              placeItems: 'center',
              padding: 18,
              color: 'var(--text-soft)',
              textAlign: 'center',
              fontWeight: 700,
            }}
          >
            Voorbeeld kan hier niet worden weergegeven.
          </div>
        ) : null}

        {previewUrl ? (
          <a
            href={previewUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open printvoorbeeld ${file.file_name} groot`}
            title="Open printvoorbeeld groot"
            style={{
              position: 'absolute',
              inset: 0,
              display: 'grid',
              alignItems: 'end',
              padding: 10,
              textDecoration: 'none',
              background: 'linear-gradient(180deg, transparent 58%, rgba(8,45,120,0.68) 100%)',
            }}
          >
            <span
              style={{
                justifySelf: 'end',
                padding: '7px 11px',
                borderRadius: 999,
                background: 'var(--surface)',
                color: 'var(--heading-color)',
                fontWeight: 800,
                fontSize: 13,
                boxShadow: '0 6px 16px rgba(8,45,120,0.16)',
              }}
            >
              Vergroten
            </span>
          </a>
        ) : null}
      </div>

      <div style={{ color: 'var(--text-soft)', fontSize: 13 }}>
        {file.file_name} - {formatDate(file.created_at)}
      </div>
    </div>
  )
}

function getOrderFileHref(orderId: string, fileId: string) {
  return `/api/orders/${orderId}/files/${fileId}`
}

export default async function OrderDetailPage({ params }: PageProps) {
  const { id } = await params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name, store_id')
    .eq('id', user.id)
    .single()

  let { data: order, error } = await supabase
    .from('orders')
    .select(ORDER_DETAIL_SELECT)
    .eq('id', id)
    .single()

  if (error && /print_proof_/i.test(error.message)) {
    const fallbackResult = await supabase
      .from('orders')
      .select(ORDER_DETAIL_SELECT_WITHOUT_PRINT_PROOF)
      .eq('id', id)
      .single()

    error = fallbackResult.error
    order = fallbackResult.data ? withMissingPrintProofFields(fallbackResult.data) : null
  }

  if (
    error &&
    /wefact_(quote|invoice)_|print_supplier|article_out_of_stock|expected_article_delivery_date|article_delivery_reminder_days_before/i.test(
      error.message
    )
  ) {
    const fallbackResult = await supabase
      .from('orders')
      .select(ORDER_DETAIL_SELECT_LEGACY)
      .eq('id', id)
      .single()

    error = fallbackResult.error

    if (fallbackResult.data) {
      order = {
        ...withMissingPrintProofFields(fallbackResult.data),
        ...fallbackResult.data,
        wefact_quote_reference: fallbackResult.data.wefact_reference ?? null,
        wefact_quote_url: null,
        wefact_invoice_reference: null,
        wefact_invoice_url: null,
        print_supplier: null,
        article_out_of_stock: false,
        expected_article_delivery_date: null,
        article_delivery_reminder_days_before: 2,
      }
    } else {
      order = null
    }
  }

  if (error || !order) {
    notFound()
  }

  const canViewOrder =
    isOfficeLikeRole(profile?.role) ||
    (profile?.role === 'print' && order.has_print) ||
    (isStoreLikeRole(profile?.role) && profile.store_id === order.store_id)

  if (!canViewOrder) {
    notFound()
  }

  const canDelete =
    isOfficeLikeRole(profile?.role) ||
    (profile?.role === STORE_MANAGER_ROLE && profile?.store_id === order.store_id)

  const canEditOrder =
    isOfficeLikeRole(profile?.role) ||
    (isStoreLikeRole(profile?.role) && profile?.store_id === order.store_id)

  const { data: files } = await supabase
    .from('order_files')
    .select('id, file_name, file_path, mime_type, created_at')
    .eq('order_id', id)
    .order('created_at', { ascending: false })

  const unsignedFiles: SignedOrderFile[] = (files ?? []).map((file) => ({
    ...file,
    signedUrl: null,
  }))
  const customerLogoFiles = unsignedFiles.filter((file) =>
    file.file_path.includes('/customer-logos/')
  )
  const printPreviewFiles = unsignedFiles.filter(
    (file) => !file.file_path.includes('/customer-logos/')
  )
  const firstPrintPreviewFile = printPreviewFiles[0] ?? null
  const printPreviewFile = firstPrintPreviewFile
    ? await (async () => {
      const { data } = await supabase.storage
        .from('print-files')
        .createSignedUrl(firstPrintPreviewFile.file_path, 60 * 60)

      return {
        ...firstPrintPreviewFile,
        signedUrl: data?.signedUrl ?? null,
      }
    })()
    : null

  const { data: activity } = await supabase
    .from('order_activity_log')
    .select('id, action_type, description, created_at')
    .eq('order_id', id)
    .order('created_at', { ascending: false })
    .limit(50)

  const articleStatusStyle = getArticleStatusStyle(order.article_status)
  const articleResponsibility = getArticleOrderResponsibility(order.article_order_responsibility)
  const articleResponsibilityStyle = getArticleOrderResponsibilityStyle(
    order.article_order_responsibility
  )
  const printStatusStyle = getPrintStatusStyle(order.print_status)
  const { settings: dropdownSettings } = await loadDropdownSettings()
  const logoAction = getLogoAction(order.logo_action, dropdownSettings.logo_action)
  const trackingUrl = getPublicOrderTrackingUrl(order.tracking_token)
  const productLines = sortProductLines(order.order_items?.length
    ? order.order_items.map((item) => ({
        id: item.id,
        backorder_quantity: item.backorder_quantity,
        backorder_date: item.backorder_date,
        backorder_note: item.backorder_note,
        product: item.product,
        quantity: item.quantity,
        productCode: item.product_code ?? '',
        size: item.size ?? '',
        supplierAvailableDate: item.supplier_available_date ?? '',
        personalisation: item.personalisation as Personalisation | null,
      }))
    : parseProductDescription(order.product_description, order.quantity))

  return (
    <OrderDetailLiveShell>
      <div className="ui-stack">
        <section className="ui-card">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: 16,
              alignItems: 'flex-start',
              flexWrap: 'wrap',
            }}
          >
            <div>
              <div style={{ marginBottom: 10 }}>
                <Link href="/dashboard" style={{ fontWeight: 600 }}>
                  ← Terug naar dashboard
                </Link>
              </div>

              <div className="ui-eyebrow" style={{ marginBottom: 8 }}>Intersport order</div>

              <h1 className="ui-title">
                {order.order_number}
              </h1>

              <p className="ui-text-muted" style={{ margin: '10px 0 12px 0' }}>
                Bekeken door {profile?.full_name ?? 'gebruiker'}
              </p>

              {canEditOrder ? (
                <div className="ui-actions">
                  <Link
                    href={`/dashboard/orders/${order.id}/edit`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: '10px 14px',
                      borderRadius: 14,
                      background: 'var(--button-background)',
                      color: 'white',
                      fontWeight: 700,
                      textDecoration: 'none',
                    }}
                  >
                    Order bewerken
                  </Link>
                </div>
              ) : null}
            </div>

            <div
              style={{
                display: 'grid',
                gap: 8,
              }}
            >
              <div
                style={{
                  background: articleStatusStyle.background,
                  color: articleStatusStyle.color,
                  padding: '8px 14px',
                  borderRadius: 999,
                  fontWeight: 800,
                  fontSize: 14,
                }}
              >
                Artikelen: {dropdownLabel(dropdownSettings, 'article_status', order.article_status)}
              </div>
              {order.has_print ? (
                <div
                  style={{
                    background: printStatusStyle.background,
                    color: printStatusStyle.color,
                    padding: '8px 14px',
                    borderRadius: 999,
                    fontWeight: 800,
                    fontSize: 14,
                  }}
                >
                  Print: {dropdownLabel(dropdownSettings, 'print_status', order.print_status)}
                </div>
              ) : null}
            </div>
          </div>
        </section>

        <section className="ui-detail-layout">
          <div className="ui-stack">
            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Administratie
              </h2>

              <div className="ui-grid-two" style={{ gap: 16 }}>
                <InfoField label="Winkel" value={getStoreName(order.stores)} />
                <InfoField label="Naam klant / vereniging" value={order.club_name} />
                <InfoField label="E-mail klant" value={order.customer_email || '-'} />
                <InfoField label="Aangenomen door" value={order.accepted_by || '-'} />
                <InfoField
                  label="Wefact offerte"
                  value={renderWefactValue(
                    order.wefact_quote_reference ?? order.wefact_reference,
                    order.wefact_quote_url
                  )}
                />
                <InfoField
                  label="Wefact factuur"
                  value={renderWefactValue(
                    order.wefact_invoice_reference,
                    order.wefact_invoice_url
                  )}
                />
                <InfoField label="Aangemaakt" value={formatDate(order.created_at)} />
                <InfoField
                  label="Laatst bijgewerkt"
                  value={formatDate(order.updated_at)}
                />
              </div>
            </div>

            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Producten
              </h2>

              <Backorders internal items={order.order_items} ready={order.partial_ready} />
              <div className="ui-products-scroll">
                <table className="ui-products-table">
                  <caption className="ui-visually-hidden">Bestelde producten</caption>
                  <thead><tr><th scope="col">Artikelcode</th><th scope="col">Omschrijving</th><th scope="col">Maat</th><th scope="col">Aantal</th></tr></thead>
                  <tbody>
                    {productLines.map((line, index) => (
                      <Fragment key={index}>
                        <tr>
                          <td><div className="ui-article-code-value"><span>{line.productCode || '-'}</span><CopyArticleCodeButton code={line.productCode || ''} /></div></td>
                          <td>{line.product}</td>
                          <td>{line.size || '-'}</td>
                          <td>{line.quantity}x</td>
                        </tr>
                        <tr className="ui-product-extra"><td colSpan={4}>
                          <div className="ui-text-muted">Verwacht beschikbaar bij leverancier: {line.supplierAvailableDate ? formatDate(line.supplierAvailableDate) : 'Nog niet bekend'}</div>
                          <PersonalisationTable value={line.personalisation} size={line.size} quantity={line.quantity} />
                          {profile?.role === 'print' && order.has_print && order.status !== 'completed' &&
                            order.article_status !== 'completed' && line.id &&
                            <PrintBackorder key={line.id} orderId={order.id} itemId={line.id} line={line} />}
                        </td></tr>
                      </Fragment>
                    ))}
                  </tbody>
                  <tfoot><tr><th scope="row" colSpan={3}>Totaal aantal artikelen</th><td>{productLines.reduce((sum, line) => sum + line.quantity, 0)} stuks</td></tr></tfoot>
                </table>
              </div>
            </div>

            {order.has_print ? <ProductionOverview number={order.order_number} customer={order.club_name} instructions={order.print_instructions} lines={productLines} /> : null}
            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Besteldetails
              </h2>

              <div className="ui-grid-two" style={{ gap: 16 }}>
                <InfoField label="Leverancier" value={order.supplier || '-'} />
                <InfoField label="Totaal aantal" value={order.quantity} />
                <InfoField
                  label="Niet direct op voorraad"
                  value={order.article_out_of_stock ? 'Ja' : 'Nee'}
                />
                <InfoField
                  label="Verwachte artikellevering"
                  value={formatDate(order.expected_article_delivery_date)}
                />
                <InfoField
                  label="Reminder vooraf"
                  value={
                    order.article_out_of_stock
                      ? `${order.article_delivery_reminder_days_before ?? 2} dagen`
                      : '-'
                  }
                />
                <InfoField
                  label="Bestellen door"
                  value={
                    <div style={{ display: 'grid', gap: 6 }}>
                      <span
                        className="ui-pill"
                        style={{
                          background: articleResponsibilityStyle.background,
                          color: articleResponsibilityStyle.color,
                        }}
                      >
                        {dropdownLabel(dropdownSettings, 'article_order_responsibility', order.article_order_responsibility ?? 'order_manager')}
                      </span>
                      <span style={{ color: 'var(--text-soft)', fontSize: 13, fontWeight: 500 }}>
                        {articleResponsibility.description}
                      </span>
                    </div>
                  }
                />
              </div>
            </div>

            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Printdetails
              </h2>

              <div className="ui-grid-two" style={{ gap: 16 }}>
                <InfoField label="Print nodig" value={order.has_print ? 'Ja' : 'Nee'} />
                {order.has_print ? (
            <InfoField label="Leverancier logo's" value={order.print_supplier || '-'} />
                ) : null}
                <InfoField
                  label="Logo's"
                  value={
                    <div style={{ display: 'grid', gap: 6 }}>
                      <span>{logoAction.label}</span>
                      {order.logo_action === 'klant_aanleveren' ? (
                        <span style={{ color: 'var(--text-soft)', fontSize: 13, fontWeight: 500 }}>
                          De klant moet de logo&apos;s nog zelf aanleveren via de track & trace pagina.
                        </span>
                      ) : null}
                    </div>
                  }
                />
                {order.has_print ? (
                  <>
                    <InfoField
                      label="Printvoorbeeld"
                      value={translatePrintProofStatus(order.print_proof_status)}
                    />
                    <InfoField
                      label="Beoordeeld op"
                      value={formatDateTime(order.print_proof_responded_at)}
                    />
                  </>
                ) : null}
              </div>

              {order.has_print &&
              order.print_proof_status === 'rejected' &&
              order.print_proof_feedback?.trim() ? (
                <div className="ui-card-soft" style={{ marginTop: 16, whiteSpace: 'pre-wrap' }}>
                  <div style={{ color: 'var(--text-soft)', fontSize: 13, marginBottom: 6 }}>
                    Feedback klant
                  </div>
                  <div style={{ fontWeight: 700 }}>{order.print_proof_feedback}</div>
                </div>
              ) : null}

              {order.has_print ? <PrintPreviewMini file={printPreviewFile} /> : null}
            </div>

            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Levering
              </h2>

              <div className="ui-grid-two" style={{ gap: 16 }}>
                <InfoField label="Deadline" value={formatDate(order.deadline)} />
                <InfoField
                  label="Datum uitlevering"
                  value={formatDate(order.delivery_date)}
                />
              </div>
            </div>

            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Overige opmerkingen
              </h2>

              <div className="ui-card-soft" style={{ minHeight: 90, whiteSpace: 'pre-wrap' }}>
                {order.notes?.trim() ? order.notes : 'Geen opmerkingen toegevoegd.'}
              </div>
            </div>

            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Printinstructies
              </h2>

              <div className="ui-card-soft" style={{ minHeight: 90, whiteSpace: 'pre-wrap' }}>
                {order.print_instructions?.trim()
                  ? order.print_instructions
                  : 'Geen printinstructies toegevoegd.'}
              </div>
            </div>

            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Activiteit
              </h2>

              {(activity ?? []).length === 0 ? (
                <div className="ui-text-muted">Nog geen activiteit beschikbaar.</div>
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {(activity ?? []).map((item) => (
                    <div key={item.id} className="ui-card-soft">
                      <div style={{ fontWeight: 700, marginBottom: 4 }}>
                        {item.description}
                      </div>
                      <div style={{ color: 'var(--text-soft)', fontSize: 13 }}>
                        {formatDateTime(item.created_at)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="ui-stack" style={{ alignSelf: 'start' }}>
            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Track & trace link
              </h2>

              <div className="ui-card-soft" style={{ display: 'grid', gap: 12 }}>
                <div style={{ color: 'var(--text-soft)', lineHeight: 1.6 }}>
                  Gebruik deze link in klantmails om de publieke bestelstatus te tonen.
                </div>

                {trackingUrl ? (
                  <>
                    <a
                      href={trackingUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        fontWeight: 700,
                        wordBreak: 'break-all',
                      }}
                    >
                      {trackingUrl}
                    </a>

                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      <CopyTrackingLinkButton url={trackingUrl} />
                      <a
                        href={trackingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="ui-link-button"
                      >
                        Openen
                      </a>
                    </div>
                  </>
                ) : (
                  <div style={{ color: 'var(--text-soft)', fontWeight: 600 }}>
                    Stel `NEXT_PUBLIC_APP_URL` in, of zet Vercel system environment variables aan,
                    om een volledige publieke link te tonen.
                  </div>
                )}
              </div>
            </div>

            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Statussen
              </h2>

              <StatusForm
                hasBackorders={order.order_items?.some(item=>item.backorder_quantity>0)}
                orderId={order.id}
                currentArticleStatus={order.article_status}
                currentPrintStatus={order.print_status}
                hasPrint={order.has_print}
                role={profile?.role}
              />
            </div>

            <div className="ui-card">
              <h2 className="ui-section-title" style={{ marginBottom: 18 }}>
                Bestanden
              </h2>

              {order.has_print ? (
                <div style={{ marginBottom: 18 }}>
                  <UploadForm orderId={order.id} />
                </div>
              ) : null}

              {!order.has_print ? (
                <div className="ui-card-soft" style={{ fontWeight: 600 }}>
                  Voor deze order is geen print vereist.
                </div>
              ) : unsignedFiles.length === 0 ? (
                <div className="ui-card-soft" style={{ fontWeight: 600 }}>
                  Er zijn nog geen printbestanden geüpload.
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 20 }}>
                  <div style={{ display: 'grid', gap: 12 }}>
                    <div>
                      <h3 style={{ margin: 0, color: 'var(--intersport-blue)', fontSize: 18 }}>
                        Aangeleverde logo&apos;s van klant
                      </h3>
                      <p className="ui-text-muted" style={{ margin: '4px 0 0 0' }}>
                        Logo&apos;s die via de track & trace pagina zijn geupload.
                      </p>
                    </div>

                    {customerLogoFiles.length === 0 ? (
                      <div className="ui-card-soft" style={{ fontWeight: 600 }}>
                        Er zijn nog geen klantlogo&apos;s aangeleverd.
                      </div>
                    ) : (
                      customerLogoFiles.map((file) => (
                        <a
                          key={file.id}
                          href={getOrderFileHref(order.id, file.id)}
                          target="_blank"
                          rel="noreferrer"
                          className="ui-card-soft"
                          style={{ display: 'block', color: 'var(--text)', textDecoration: 'none' }}
                        >
                          <div style={{ fontWeight: 700, marginBottom: 4 }}>
                            {file.file_name}
                          </div>
                          <div style={{ color: 'var(--text-soft)', fontSize: 13 }}>
                            {file.mime_type || 'Bestand'} - {formatDate(file.created_at)}
                          </div>
                        </a>
                      ))
                    )}
                  </div>

                  <div style={{ display: 'grid', gap: 12 }}>
                    <div>
                      <h3 style={{ margin: 0, color: 'var(--intersport-blue)', fontSize: 18 }}>
                        Printvoorbeelden ter beoordeling
                      </h3>
                      <p className="ui-text-muted" style={{ margin: '4px 0 0 0' }}>
                        Bestanden die naar de klant gaan om goed te keuren.
                      </p>
                    </div>

                    {printPreviewFiles.length === 0 ? (
                      <div className="ui-card-soft" style={{ fontWeight: 600 }}>
                        Er zijn nog geen printvoorbeelden geupload.
                      </div>
                    ) : (
                      printPreviewFiles.map((file) => (
                        <a
                          key={file.id}
                          href={getOrderFileHref(order.id, file.id)}
                          target="_blank"
                          rel="noreferrer"
                          className="ui-card-soft"
                          style={{ display: 'block', color: 'var(--text)', textDecoration: 'none' }}
                        >
                          <div style={{ fontWeight: 700, marginBottom: 4 }}>
                            {file.file_name}
                          </div>
                          <div style={{ color: 'var(--text-soft)', fontSize: 13 }}>
                            {file.mime_type || 'Bestand'} - {formatDate(file.created_at)}
                          </div>
                        </a>
                      ))
                    )}
                  </div>

                  {([] as typeof unsignedFiles).map((file) => (
                    <a
                      key={file.id}
                      href={getOrderFileHref(order.id, file.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="ui-card-soft"
                      style={{ display: 'block', color: 'var(--text)', textDecoration: 'none' }}
                    >
                      <div style={{ fontWeight: 700, marginBottom: 4 }}>
                        {file.file_name}
                      </div>
                      <div style={{ color: 'var(--text-soft)', fontSize: 13 }}>
                        {file.mime_type || 'Bestand'} · {formatDate(file.created_at)}
                      </div>
                    </a>
                  ))}
                </div>
              )}
            </div>

            {canDelete ? (
              <div className="ui-card" style={{ borderColor: 'rgba(176, 0, 18, 0.18)' }}>
                <p style={{ marginTop: 0, color: 'var(--text-soft)' }}>
                  Verwijder deze order definitief uit het systeem.
                </p>

                <DeleteOrderButton
                  orderId={order.id}
                  orderNumber={order.order_number}
                />
              </div>
            ) : null}
          </div>
        </section>
      </div>
      <OrderConversation identifier={order.id} />
    </OrderDetailLiveShell>
  )
}
