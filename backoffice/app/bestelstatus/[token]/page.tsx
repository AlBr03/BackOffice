import { Backorders } from '@/components/backorders'
import { OrderConversation } from '@/components/order-conversation'
import { PersonalisationTable } from '@/components/personalisation-table'
import type { Personalisation } from '@/lib/personalisation'
import { loadDropdownSettings } from '@/lib/dropdown-settings-server'
import { dropdownLabel } from '@/lib/dropdown-settings'
import { StoreContactDetails } from '@/components/store-contact-details'
import { notFound } from 'next/navigation'
import { createAdminClient } from '@/lib/supabase/admin'
import { PublicLogoUploadForm } from '@/components/public-logo-upload-form'
import { PublicPrintProofApprovalForm } from '@/components/public-print-proof-approval-form'
import { getLogoAction, shouldCustomerUploadLogo } from '@/lib/logo-action'
import { type ProductLine, parseProductDescription, sortProductLines } from '@/lib/order-fields'
import {
  ARTICLE_STATUS_OPTIONS,
  PRINT_STATUS_OPTIONS,
  getArticleStatusStyle,
  getPrintStatusStyle,
} from '@/lib/order-status'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type PageProps = {
  params: Promise<{ token: string }>
}

function formatDate(value?: string | null) {
  if (!value) return 'Nog niet bekend'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('nl-NL', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  })
}

function formatDateTime(value?: string | null) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('nl-NL', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function getStatusIndex(
  options: readonly { value: string; label: string }[],
  status?: string | null
) {
  const index = options.findIndex((step) => step.value === status)
  return index >= 0 ? index : 0
}

function getStepDescription(kind: 'article' | 'print', value: string) {
  if (kind === 'article') {
    switch (value) {
      case 'ordered':
        return 'De artikelen zijn besteld.'
      case 'at_location':
        return 'De artikelen zijn op locatie aangekomen.'
      case 'completed':
        return 'Het artikelgedeelte van de bestelling is afgerond.'
      default:
        return 'De bestelling is aangemaakt en wacht op verdere verwerking.'
    }
  }

  switch (value) {
    case 'logos_ordered':
      return "De logo's zijn besteld."
    case 'logos_at_location':
      return "De logo's zijn op locatie aangekomen."
    case 'completed':
      return 'Het printgedeelte is afgerond.'
    default:
      return 'Printwerk is nog niet verder in behandeling genomen.'
  }
}

function getStoreName(stores?: { name?: string | null } | { name?: string | null }[] | null) {
  const store = Array.isArray(stores) ? stores[0] : stores

  return store?.name ?? 'Onbekend'
}

const ORDER_TRACKING_SELECT = `
  store_id,
  order_number,
  personalisation_version,
  club_name,
  article_status,
  print_status,
  logo_action,
  created_at,
  updated_at,
  deadline,
  delivery_date,
  supplier,
  product_description,
  quantity,
  has_print,
  print_proof_status,
  print_proof_feedback,
  print_proof_responded_at,
  stores (
    name
  ),
  partial_ready,
  order_items (
    backorder_quantity,
    backorder_date,
    product,
    quantity,
    product_code,
    supplier_available_date,
    personalisation,
    size
  ),
  order_files (
    id,
    file_name,
    file_path,
    mime_type,
    created_at
  ),
  order_activity_log (
    id,
    action_type,
    description,
    created_at
  )
`

const ORDER_TRACKING_SELECT_WITHOUT_PRINT_PROOF = `
  store_id,
  order_number,
  personalisation_version,
  club_name,
  article_status,
  print_status,
  logo_action,
  created_at,
  updated_at,
  deadline,
  delivery_date,
  supplier,
  product_description,
  quantity,
  has_print,
  stores (
    name
  ),
  partial_ready,
  order_items (
    backorder_quantity,
    backorder_date,
    product,
    quantity,
    product_code,
    supplier_available_date,
    personalisation,
    size
  ),
  order_files (
    id,
    file_name,
    file_path,
    mime_type,
    created_at
  ),
  order_activity_log (
    id,
    action_type,
    description,
    created_at
  )
`

function withMissingPrintProofFields<T extends object>(order: T) {
  return {
    print_proof_status: 'pending',
    print_proof_feedback: null,
    print_proof_responded_at: null,
    ...order,
  }
}

export default async function OrderTrackingPage({ params }: PageProps) {
  const { token } = await params
  const supabase = await createAdminClient()

  let { data: order, error } = await supabase
    .from('orders')
    .select(ORDER_TRACKING_SELECT)
    .eq('tracking_token', token)
    .order('created_at', {
      referencedTable: 'order_activity_log',
      ascending: false,
    })
    .single()

  if (error && /print_proof_/i.test(error.message)) {
    const fallbackResult = await supabase
      .from('orders')
      .select(ORDER_TRACKING_SELECT_WITHOUT_PRINT_PROOF)
      .eq('tracking_token', token)
      .order('created_at', {
        referencedTable: 'order_activity_log',
        ascending: false,
      })
      .single()

    error = fallbackResult.error
    order = fallbackResult.data ? withMissingPrintProofFields(fallbackResult.data) : null
  }

  if (error || !order) {
    notFound()
  }

  const articleStatusIndex = getStatusIndex(ARTICLE_STATUS_OPTIONS, order.article_status)
  const printStatusIndex = getStatusIndex(PRINT_STATUS_OPTIONS, order.print_status)
  const articleStatusStyle = getArticleStatusStyle(order.article_status)
  const printStatusStyle = getPrintStatusStyle(order.print_status)
  const { settings: dropdownSettings } = await loadDropdownSettings()
  const logoAction = getLogoAction(order.logo_action, dropdownSettings.logo_action)
  const customerShouldUploadLogo = shouldCustomerUploadLogo(order.logo_action)
  const productLines = sortProductLines<ProductLine>(order.order_items?.length
    ? order.order_items.map((item) => ({
        product: item.product,
        quantity: item.quantity,
        productCode: item.product_code ?? '',
        size: item.size ?? '',
        supplierAvailableDate: item.supplier_available_date ?? '',
        personalisation: item.personalisation as Personalisation | null,
      }))
    : parseProductDescription(order.product_description, order.quantity))
  const publicPrintFiles = (order.order_files ?? [])
    .filter((file) => !file.file_path.includes('/customer-logos/'))
    .sort((first, second) => {
      const firstTime = new Date(first.created_at ?? '').getTime()
      const secondTime = new Date(second.created_at ?? '').getTime()

      return (Number.isNaN(secondTime) ? 0 : secondTime) - (Number.isNaN(firstTime) ? 0 : firstTime)
    })
  const signedFiles = await Promise.all(
    publicPrintFiles.map(async (file) => {
      const { data } = await supabase.storage
        .from('print-files')
        .createSignedUrl(file.file_path, 60 * 60)

      return {
        ...file,
        signedUrl: data?.signedUrl ?? null,
      }
    })
  )
  const hasPrintPreview = publicPrintFiles.length > 0
  const printPreviewFile = signedFiles.find((file) => file.signedUrl) ?? signedFiles[0] ?? null

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      <section
        style={{
          position: 'relative',
          overflow: 'hidden',
          padding: 32,
          borderRadius: 28,
          background:
            'radial-gradient(circle at top left, rgba(227,6,19,0.12), transparent 30%), linear-gradient(135deg, #082D78 0%, #164196 55%, #1f5fd1 100%)',
          color: 'white',
          boxShadow: '0 18px 40px rgba(8,45,120,0.18)',
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 'auto -60px -80px auto',
            width: 240,
            height: 240,
            borderRadius: '50%',
            background: 'rgba(255,255,255,0.08)',
            filter: 'blur(4px)',
          }}
        />

        <div style={{ position: 'relative', display: 'grid', gap: 18 }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              alignSelf: 'start',
              padding: '8px 14px',
              borderRadius: 999,
              background: 'rgba(255,255,255,0.14)',
              fontWeight: 700,
            }}
          >
            Bestelstatus live
          </div>

          <div
            className="ui-mobile-stack"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: 20,
              flexWrap: 'wrap',
              alignItems: 'flex-start',
            }}
          >
            <div style={{ display: 'grid', gap: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: 1.2, opacity: 0.8 }}>
                TRACK & TRACE
              </div>
              <h1 style={{ margin: 0, fontSize: 'clamp(2rem, 5vw, 3.6rem)', lineHeight: 1 }}>
                {order.order_number}
              </h1>
              <p style={{ margin: 0, maxWidth: 720, color: 'rgba(255,255,255,0.82)', fontSize: 18 }}>
                Volg hier stap voor stap de voortgang van uw bestelling voor {order.club_name}.
              </p>
            </div>

            <div
              style={{
                minWidth: 220,
                padding: 18,
                borderRadius: 22,
                background: 'rgba(255,255,255,0.12)',
                backdropFilter: 'blur(10px)',
                border: '1px solid rgba(255,255,255,0.14)',
              }}
            >
              <div style={{ display: 'grid', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 12, textTransform: 'uppercase', opacity: 0.72, marginBottom: 6 }}>
                    Artikelen
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 800 }}>
                    {dropdownLabel(dropdownSettings, 'article_status', order.article_status)}
                  </div>
                </div>
                {order.has_print ? (
                  <div>
                    <div style={{ fontSize: 12, textTransform: 'uppercase', opacity: 0.72, marginBottom: 6 }}>
                      Print
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 800 }}>
                      {dropdownLabel(dropdownSettings, 'print_status', order.print_status)}
                    </div>
                  </div>
                ) : null}
                <div style={{ color: 'rgba(255,255,255,0.76)' }}>
                  Laatste update: {formatDateTime(order.updated_at) ?? formatDate(order.updated_at)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {order.has_print ? (
        <section
          className="ui-public-card"
          style={{
            background: 'var(--surface)',
          }}
        >
          <div
            className="ui-mobile-grid-two"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
              gap: 18,
            }}
          >
            <PublicLogoUploadForm token={token} />
            {!customerShouldUploadLogo && (
              <div
                style={{
                  display: 'grid',
                  gap: 10,
                  padding: 18,
                  borderRadius: 18,
                  background: 'var(--surface-alt)',
                  border: '1px solid var(--border)',
                }}
              >
                <div style={{ fontWeight: 800, color: 'var(--heading-color)', marginBottom: 4 }}>
                  {logoAction.customerLabel}
                </div>
                <div style={{ color: 'var(--text-soft)', lineHeight: 1.5 }}>
                  {logoAction.customerDescription}
                </div>
              </div>
            )}
            {hasPrintPreview ? (
              <>
              <div><h3>Controleer ook de personalisatie per artikel</h3>{productLines.map((line, i) => <div key={i}><strong>{line.productCode} {line.product}</strong><PersonalisationTable value={line.personalisation} size={line.size} quantity={line.quantity} /></div>)}</div>
              <PublicPrintProofApprovalForm
                key={order.personalisation_version}
                token={token}
                personalisationVersion={order.personalisation_version}
                initialStatus={order.print_proof_status}
                initialFeedback={order.print_proof_feedback}
                previewFile={
                  printPreviewFile
                    ? {
                        fileName: printPreviewFile.file_name,
                        mimeType: printPreviewFile.mime_type,
                        signedUrl: printPreviewFile.signedUrl,
                      }
                    : null
                }
              />
              </>
            ) : null}
          </div>
        </section>
      ) : null}

      <section
        className="ui-public-tracking-layout"
        style={{
          display: 'grid',
        }}
      >
        <div style={{ display: 'grid', gap: 24 }}>
          <div
            className="ui-public-card"
            style={{
              background: 'var(--surface)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 16,
                flexWrap: 'wrap',
                alignItems: 'center',
                marginBottom: 24,
              }}
            >
              <div>
                <h2 style={{ margin: 0, color: 'var(--heading-color)', fontSize: 28 }}>Voortgang</h2>
                <Backorders items={order.order_items} ready={order.partial_ready} />
                <p style={{ margin: '6px 0 0 0', color: 'var(--text-soft)' }}>
                  Artikelen en printwerk worden apart bijgehouden voor extra duidelijkheid.
                </p>
              </div>
            </div>

            <div style={{ display: 'grid', gap: 24 }}>
              {[
                {
                  title: 'Artikelen',
                  options: ARTICLE_STATUS_OPTIONS,
                  currentIndex: articleStatusIndex,
                  currentValue: order.article_status,
                  currentLabel: dropdownLabel(dropdownSettings, 'article_status', order.article_status),
                  currentStyle: articleStatusStyle,
                  visible: true,
                  kind: 'article' as const,
                },
                {
                  title: 'Print',
                  options: PRINT_STATUS_OPTIONS,
                  currentIndex: printStatusIndex,
                  currentValue: order.print_status,
                  currentLabel: dropdownLabel(dropdownSettings, 'print_status', order.print_status),
                  currentStyle: printStatusStyle,
                  visible: order.has_print,
                  kind: 'print' as const,
                },
              ]
                .filter((section) => section.visible)
                .map((section) => (
                  <div key={section.title} style={{ display: 'grid', gap: 18 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 16,
                        flexWrap: 'wrap',
                        alignItems: 'center',
                      }}
                    >
                      <h3 style={{ margin: 0, color: 'var(--heading-color)', fontSize: 24 }}>{section.title}</h3>
                      <div
                        style={{
                          padding: '10px 14px',
                          borderRadius: 999,
                          background: section.currentStyle.background,
                          color: section.currentStyle.color,
                          fontWeight: 800,
                        }}
                      >
                        {section.currentLabel}
                      </div>
                    </div>

                    {section.options.map((step, index) => {
                      const isCompleted = index < section.currentIndex
                      const isCurrent = index === section.currentIndex
                      const isUpcoming = index > section.currentIndex

                      return (
                        <div
                          className="ui-mobile-stack"
                          key={step.value}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '56px 1fr',
                            gap: 16,
                            alignItems: 'start',
                          }}
                        >
                          <div style={{ display: 'grid', justifyItems: 'center', gap: 8 }}>
                            <div
                              style={{
                                width: 28,
                                height: 28,
                                borderRadius: '50%',
                                display: 'grid',
                                placeItems: 'center',
                                background: isCompleted
                                  ? '#167c3a'
                                  : isCurrent
                                    ? '#164196'
                                    : 'var(--border)',
                                color: 'white',
                                fontWeight: 800,
                                boxShadow: isCurrent ? '0 0 0 8px rgba(22,65,150,0.12)' : 'none',
                              }}
                            >
                              {isCompleted ? '✓' : index + 1}
                            </div>
                            {index < section.options.length - 1 ? (
                              <div
                                style={{
                                  width: 3,
                                  minHeight: 84,
                                  borderRadius: 999,
                                  background: isCompleted ? '#167c3a' : 'var(--border)',
                                }}
                              />
                            ) : null}
                          </div>

                          <div
                            style={{
                              padding: 18,
                              borderRadius: 20,
                              background: isCurrent
                                ? 'var(--surface-alt)'
                                : 'var(--surface-alt)',
                              border: isCurrent ? '1px solid var(--border)' : '1px solid var(--border)',
                              opacity: isUpcoming ? 0.72 : 1,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                              <div>
                                <div style={{ fontSize: 12, color: 'var(--text-soft)', fontWeight: 800, letterSpacing: 1 }}>
                                  {isCompleted ? 'VOLTOOID' : isCurrent ? 'ACTUELE FASE' : 'VOLGENDE STAP'}
                                </div>
                                <h3 style={{ margin: '6px 0 8px 0', color: 'var(--heading-color)', fontSize: 22 }}>
                                  {dropdownLabel(dropdownSettings, section.kind === 'article' ? 'article_status' : 'print_status', step.value)}
                                </h3>
                              </div>
                              {isCurrent ? (
                                <div
                                  style={{
                                    alignSelf: 'start',
                                    padding: '8px 12px',
                                    borderRadius: 999,
                                    background: 'var(--button-background)',
                                    color: 'white',
                                    fontWeight: 700,
                                  }}
                                >
                                  Nu actief
                                </div>
                              ) : null}
                            </div>
                            <p style={{ margin: 0, color: 'var(--text-soft)', lineHeight: 1.6 }}>
                              {getStepDescription(section.kind, step.value)}
                            </p>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ))}
            </div>
          </div>

          <div
            className="ui-public-card"
            style={{
              background: 'var(--surface)',
            }}
          >
            <h2 style={{ marginTop: 0, marginBottom: 18, color: 'var(--heading-color)', fontSize: 28 }}>
              Printbestanden
            </h2>

            {signedFiles.length === 0 ? (
              <div
                style={{
                  borderRadius: 18,
                  background: 'var(--surface-alt)',
                  border: '1px solid var(--border)',
                  padding: 18,
                  color: 'var(--text-soft)',
                }}
              >
                Er zijn nog geen printbestanden toegevoegd aan deze bestelling.
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 12 }}>
                {signedFiles.map((file) => (
                  <a
                    key={file.id}
                    href={file.signedUrl ?? '#'}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'grid',
                      gap: 4,
                      padding: 18,
                      borderRadius: 18,
                      background: 'var(--surface-alt)',
                      border: '1px solid var(--border)',
                      color: 'var(--text)',
                      textDecoration: 'none',
                    }}
                  >
                    <div style={{ fontWeight: 800 }}>{file.file_name}</div>
                    <div style={{ color: 'var(--text-soft)' }}>{file.mime_type || 'Bestand'}</div>
                    <div style={{ color: 'var(--text-soft)' }}>
                      Geupload op {formatDate(file.created_at)}
                    </div>
                  </a>
                ))}
              </div>
            )}
          </div>

          <div
            className="ui-public-card"
            style={{
              background: 'var(--surface)',
            }}
          >
            <h2 style={{ marginTop: 0, marginBottom: 18, color: 'var(--heading-color)', fontSize: 28 }}>
              Activiteit
            </h2>

            {(order.order_activity_log ?? []).length === 0 ? (
              <div
                style={{
                  borderRadius: 18,
                  background: 'var(--surface-alt)',
                  border: '1px solid var(--border)',
                  padding: 18,
                  color: 'var(--text-soft)',
                }}
              >
                Er zijn nog geen updates beschikbaar.
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 14 }}>
                {(order.order_activity_log ?? []).map((item) => (
                  <div
                    key={item.id}
                    style={{
                      display: 'grid',
                      gap: 6,
                      padding: 18,
                      borderRadius: 18,
                      background: 'var(--surface-alt)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div style={{ fontWeight: 800, color: 'var(--text)' }}>{item.description}</div>
                    <div style={{ color: 'var(--text-soft)' }}>{formatDateTime(item.created_at)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'grid', gap: 24 }}>
          <div
            className="ui-public-card"
            style={{
              background: 'var(--surface)',
            }}
          >
            <h2 style={{ marginTop: 0, marginBottom: 18, color: 'var(--heading-color)', fontSize: 24 }}>
              Samenvatting
            </h2>

            <div style={{ display: 'grid', gap: 14 }}>
              <div>
                <div style={{ color: 'var(--text-soft)', fontSize: 13, marginBottom: 4 }}>Klant / vereniging</div>
                <div style={{ fontWeight: 700 }}>{order.club_name}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-soft)', fontSize: 13, marginBottom: 4 }}>Winkel</div>
                <div style={{ fontWeight: 700 }}>{getStoreName(order.stores)}</div>
                <StoreContactDetails storeId={order.store_id} storeName={getStoreName(order.stores)} />
              </div>
              <div>
                <div style={{ color: 'var(--text-soft)', fontSize: 13, marginBottom: 4 }}>Aangemaakt</div>
                <div style={{ fontWeight: 700 }}>{formatDate(order.created_at)}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-soft)', fontSize: 13, marginBottom: 4 }}>Deadline</div>
                <div style={{ fontWeight: 700 }}>{formatDate(order.deadline)}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-soft)', fontSize: 13, marginBottom: 4 }}>Verwachte uitlevering</div>
                <div style={{ fontWeight: 700 }}>{formatDate(order.delivery_date)}</div>
              </div>
            </div>
          </div>

          <div
            className="ui-public-card"
            style={{
              background: 'var(--surface)',
            }}
          >
            <h2 style={{ marginTop: 0, marginBottom: 18, color: 'var(--heading-color)', fontSize: 24 }}>
              Bestelde producten
            </h2>

            <div style={{ display: 'grid', gap: 12 }}>
              {productLines.map((line, index) => (
                <div
                  key={`${line.product}-${index}`}
                  style={{
                    display: 'grid',
                    gap: 4,
                    padding: 16,
                    borderRadius: 18,
                    background: 'var(--surface-alt)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div style={{ fontWeight: 800 }}>{line.productCode || 'Geen artikelcode'}</div>
                  <div style={{ color: 'var(--text-soft)' }}>{line.product}</div>
                  <div style={{ color: 'var(--text-soft)' }}>
                    Maat: {line.size || '-'} - Aantal: {line.quantity}
                  </div>
                  <p>Verwacht beschikbaar bij leverancier: {formatDate(line.supplierAvailableDate)}</p>
                  <PersonalisationTable value={line.personalisation} size={line.size} quantity={line.quantity} />
                </div>
              ))}
            </div>
          </div>

        </div>
      </section>

      <section
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
          alignItems: 'center',
          padding: 20,
          borderRadius: 22,
          background: 'var(--surface)',
          border: '1px solid var(--border)',
        }}
      >
        <div>
          <div style={{ fontWeight: 800, color: 'var(--heading-color)', marginBottom: 4 }}>
            Vragen over deze bestelling?
          </div>
          <div style={{ color: 'var(--text-soft)' }}>
            Neem contact op met uw winkel en vermeld ordernummer {order.order_number}.
          </div>
        </div>
      </section>
      <OrderConversation identifier={token} customer />
    </div>
  )
}
