'use client'

import { BackorderEditor, PartialReady } from '@/components/backorder-editor'
import { backorderError, backorderFields, backorderSummary } from '@/lib/backorders'

import { CopyArticleCodeButton } from '@/components/copy-article-code-button'
import { PersonalisationEditor } from '@/components/personalisation-editor'
import { personalisationError, type Personalisation } from '@/lib/personalisation'

import { AutocompleteInput } from '@/components/autocomplete-input'
import { SupplierField } from '@/components/supplier-field'
import { useBusinessSettings } from '@/components/business-provider'
import { orderDefaults, defaultSupplierName, missingRequiredFields, FIELD_NAMES } from '@/lib/business-settings'

import { ConfiguredSelect } from '@/components/dropdown-provider'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import {
  createEmptyProductLine,
  getTotalQuantity,
  normalizeProductLines,
  serializeProductLines,
} from '@/lib/order-fields'
import { deriveLegacyStatus, getInitialPrintStatus } from '@/lib/order-status'
import { isStoreLikeRole } from '@/lib/roles'

type StoreOption = {
  id: string
  name: string
}

export function OrderForm({
  role,
  storeId,
  stores,
}: {
  role?: string | null
  storeId?: string | null
  stores: StoreOption[]
}) {
  const { business } = useBusinessSettings()
  const defaults = orderDefaults(business, storeId)
  const router = useRouter()
  const supabase = createClient()
  const submitLockRef = useRef(false)

  const isStoreUser = isStoreLikeRole(role)

  const [selectedStoreId, setSelectedStoreId] = useState(storeId ?? '')
  const [clubName, setClubName] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [acceptedBy, setAcceptedBy] = useState('')
  const [wefactQuoteReference, setWefactQuoteReference] = useState('')
  const [wefactQuoteUrl, setWefactQuoteUrl] = useState('')
  const [wefactInvoiceReference, setWefactInvoiceReference] = useState('')
  const [wefactInvoiceUrl, setWefactInvoiceUrl] = useState('')
  const [logoAction, setLogoAction] = useState('')
  const [articleOrderResponsibility, setArticleOrderResponsibility] = useState<string>(defaults.responsibility)
  const [supplier, setSupplier] = useState(defaultSupplierName(business, defaults.supplier))
  const [articleOutOfStock, setArticleOutOfStock] = useState(false)
  const [expectedArticleDeliveryDate, setExpectedArticleDeliveryDate] = useState('')
  const [articleDeliveryReminderDaysBefore, setArticleDeliveryReminderDaysBefore] = useState(defaults.reminderDays)
  const [printSupplier, setPrintSupplier] = useState(defaultSupplierName(business, defaults.printSupplier))
  const [partialReady,setPartialReady] = useState(false)
  const [productLines, setProductLines] = useState([createEmptyProductLine()])
  const [printInstructions, setPrintInstructions] = useState('')
  const [hasPrint, setHasPrint] = useState(false)
  const [deadline, setDeadline] = useState('')
  const [deliveryDate, setDeliveryDate] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  function changeStore(nextId: string) {
    const previous = orderDefaults(business, selectedStoreId)
    const next = orderDefaults(business, nextId)
    setSelectedStoreId(nextId)
    if (supplier === defaultSupplierName(business, previous.supplier)) setSupplier(defaultSupplierName(business, next.supplier))
    if (printSupplier === defaultSupplierName(business, previous.printSupplier)) setPrintSupplier(defaultSupplierName(business, next.printSupplier))
    if (articleOrderResponsibility === previous.responsibility) setArticleOrderResponsibility(next.responsibility)
    if (articleDeliveryReminderDaysBefore === previous.reminderDays) setArticleDeliveryReminderDaysBefore(next.reminderDays)
  }

  function updateProductLine(
    index: number,
    field: 'product' | 'quantity' | 'productCode' | 'size' | 'supplierAvailableDate',
    value: string
  ) {
    setProductLines((currentLines) =>
      currentLines.map((line, lineIndex) => {
        if (lineIndex !== index) return line

        if (field === 'quantity') {
          const quantity = Number(value)
          return {
            ...line,
            quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
          }
        }

        return {
          ...line,
          [field]: value,
        }
      })
    )
  }

  function updatePersonalisation(index: number, value: Personalisation) {
    if (value.rows.length || value.instructions.trim()) setHasPrint(true)
    setProductLines(current => current.map((line, i) => i === index ? { ...line, personalisation: value } : line))
  }

  function addProductLine() {
    setProductLines((currentLines) => [...currentLines, createEmptyProductLine()])
  }

  function duplicateProductLine(index: number) {
    setProductLines((currentLines) =>
      currentLines.flatMap((line, lineIndex) =>
        lineIndex === index ? [line, { ...line, id: undefined, ...backorderFields({}) }] : [line]
      )
    )
  }

  function removeProductLine(index: number) {
    setProductLines((currentLines) => {
      const nextLines = currentLines.filter((_, lineIndex) => lineIndex !== index)
      return nextLines.length ? nextLines : [createEmptyProductLine()]
    })
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (submitLockRef.current) {
      return
    }

    submitLockRef.current = true
    setIsSubmitting(true)
    setError(null)
    const missing = missingRequiredFields(business, { customer_email: customerEmail, accepted_by: acceptedBy, supplier, print_supplier: printSupplier, logo_action: logoAction, print_instructions: printInstructions, deadline, delivery_date: deliveryDate, expected_article_delivery_date: expectedArticleDeliveryDate, has_print: hasPrint, article_out_of_stock: articleOutOfStock })
    if (missing.length) { setError('Vul de verplichte velden in: ' + missing.map((field) => FIELD_NAMES[field]).join(', ')); submitLockRef.current = false; setIsSubmitting(false); return }

    if (!selectedStoreId) {
      setError('Selecteer een winkel.')
      submitLockRef.current = false
      setIsSubmitting(false)
      return
    }

    const {
      data: { user },
    } = await supabase.auth.getUser()

    const printError = backorderError(productLines) ?? productLines.map(line => personalisationError(line.personalisation, line.quantity)).find(Boolean)
    if (printError) { setError(printError); submitLockRef.current = false; setIsSubmitting(false); return }
    const normalizedProductLines = normalizeProductLines(productLines)
    const {open,available} = backorderSummary(normalizedProductLines)
    const productDescription = serializeProductLines(normalizedProductLines)

    if (!productDescription) {
      setError('Vul minimaal een productregel in.')
      submitLockRef.current = false
      setIsSubmitting(false)
      return
    }

    const { data: orderId, error: insertError } = await supabase.rpc('create_order_with_items', {
      p_order: {
        store_id: selectedStoreId,
        club_name: clubName,
        accepted_by: acceptedBy || null,
        wefact_reference: wefactQuoteReference || null,
        wefact_quote_reference: wefactQuoteReference || null,
        wefact_quote_url: wefactQuoteUrl.trim() || null,
        wefact_invoice_reference: wefactInvoiceReference || null,
        wefact_invoice_url: wefactInvoiceUrl.trim() || null,
        logo_action: hasPrint ? logoAction || null : null,
        article_order_responsibility: articleOrderResponsibility,
        supplier: supplier || null,
        article_out_of_stock: articleOutOfStock,
        expected_article_delivery_date: articleOutOfStock ? expectedArticleDeliveryDate || null : null,
        article_delivery_reminder_days_before: articleDeliveryReminderDaysBefore,
        print_supplier: hasPrint ? printSupplier || null : null,
        customer_email: customerEmail || null,
        product_description: productDescription,
        print_instructions: hasPrint ? printInstructions || null : null,
        quantity: getTotalQuantity(normalizedProductLines),
        partial_ready: partialReady && open > 0 && available > 0,
        has_print: hasPrint,
        article_status: 'new',
        print_status: getInitialPrintStatus(hasPrint),
        status: deriveLegacyStatus('new', hasPrint, getInitialPrintStatus(hasPrint)),
        deadline: deadline || null,
        delivery_date: deliveryDate || null,
        notes: notes.trim() || null,
      },
      p_items: normalizedProductLines.map((line) => ({
          ...backorderFields(line),
          product: line.product,
          quantity: line.quantity,
          product_code: line.productCode || null,
          size: line.size || null,
          supplier_available_date: line.supplierAvailableDate || null,
          personalisation: line.personalisation ?? null,
        })),
    })
    if (insertError || !orderId) {
      setError(insertError?.message ?? 'De order kon niet worden opgeslagen.')
      submitLockRef.current = false
      setIsSubmitting(false)
      return
    }

    const activityDescription = hasPrint
      ? 'Order aangemaakt met printwerk'
      : 'Order aangemaakt'

    const { error: activityError } = await supabase.from('order_activity_log').insert({
        order_id: orderId,
        action_type: 'created',
        description: activityDescription,
        new_status: 'new',
        performed_by: user?.id ?? null,
      })

    if (activityError) {
      setError(activityError.message)
      submitLockRef.current = false
      setIsSubmitting(false)
      return
    }

    fetch(`/api/orders/${orderId}/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ type: 'created' }),
      keepalive: true,
    }).catch((notificationError) => {
      console.error('Ordermail kon niet worden verstuurd', notificationError)
    })

    router.push(`/dashboard/orders/${orderId}`)
    router.refresh()
  }

  return (
    <form onSubmit={onSubmit} className="ui-card ui-form-shell">
      <div className="ui-form-header">
        <div className="ui-eyebrow">Orderinvoer</div>
        <h2 className="ui-title">Nieuwe order</h2>
        <p className="ui-text-muted">
          Vul de klantgegevens in en voeg daarna een of meer productregels toe.
        </p>
      </div>

      <section className="ui-card-soft ui-form-section">
        <h3 className="ui-section-title">Klantgegevens</h3>

        {!isStoreUser ? (
          <div>
            <label className="ui-label">Winkel</label>
            <select
              value={selectedStoreId}
              onChange={(e) => changeStore(e.target.value)}
              required
            >
              <option value="">Selecteer een winkel</option>
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="ui-grid-two">
          <AutocompleteInput
            field="club_name"
            value={clubName}
            onChange={setClubName}
            placeholder="Naam klant / vereniging"
            required
          />
          <div>
          <AutocompleteInput
            field="customer_email"
            value={customerEmail}
            onChange={setCustomerEmail}
            placeholder="E-mailadressen klant"
            aria-label="E-mailadressen klant"
            aria-describedby="customer-email-help"
            type="email"
            multiple
           required={business.required.create.includes('customer_email')} />
          <small id="customer-email-help">Meerdere e-mailadressen? Scheid ze met een komma.</small>
          </div>
        </div>

        <div className="ui-grid-two">
          <AutocompleteInput
            field="accepted_by"
            value={acceptedBy}
            onChange={setAcceptedBy}
            placeholder="Aangenomen door medewerker"
           required={business.required.create.includes('accepted_by')} />
          <div />
        </div>

        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ color: 'var(--text-soft)', fontWeight: 700, fontSize: 14 }}>Wefact offerte</div>
          <div className="ui-mobile-grid-two" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <input
              value={wefactQuoteReference}
              onChange={(e) => setWefactQuoteReference(e.target.value)}
              placeholder="Offerte referentie / nummer"
            />
            <input
              value={wefactQuoteUrl}
              onChange={(e) => setWefactQuoteUrl(e.target.value)}
              placeholder="Offerte link in Wefact"
              type="url"
            />
          </div>
        </div>

        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ color: 'var(--text-soft)', fontWeight: 700, fontSize: 14 }}>Wefact factuur</div>
          <div className="ui-mobile-grid-two" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <input
              value={wefactInvoiceReference}
              onChange={(e) => setWefactInvoiceReference(e.target.value)}
              placeholder="Factuur referentie / nummer"
            />
            <input
              value={wefactInvoiceUrl}
              onChange={(e) => setWefactInvoiceUrl(e.target.value)}
              placeholder="Factuurlink in Wefact"
              type="url"
            />
          </div>
        </div>

      </section>

      <section className="ui-card-soft ui-form-section">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h3 className="ui-section-title">Producten</h3>
            <p className="ui-text-muted" style={{ marginTop: 4 }}>
              Voeg per regel de artikelcode, omschrijving, maat en het aantal toe.
            </p>
          </div>

          <button
            type="button"
            onClick={addProductLine}
            className="ui-subtle-button"
            style={{
              minWidth: 44,
              minHeight: 44,
              borderRadius: 999,
              fontSize: 24,
              lineHeight: 1,
              padding: 0,
            }}
            aria-label="Nieuwe productregel toevoegen"
            title="Nieuwe productregel toevoegen"
          >
            +
          </button>
        </div>

        {productLines.map((line, index) => (
          <div key={index}>
          <div className="ui-product-row" style={{ gridTemplateColumns: `minmax(${Math.min(30, Math.max(16, ...productLines.map(item => item.productCode.length + 7)))}ch, 1.1fr) minmax(0, 2fr) minmax(60px, 0.6fr) 90px auto` }}>
            <div className="ui-article-code-field">
            <input
              aria-label={`Artikelcode regel ${index + 1}`}
              value={line.productCode}
              onChange={(e) => updateProductLine(index, 'productCode', e.target.value)}
              placeholder="Artikelcode"
            />
            <CopyArticleCodeButton code={line.productCode} />
            </div>
            <input
              value={line.product}
              onChange={(e) => updateProductLine(index, 'product', e.target.value)}
              placeholder="Omschrijving"
              required
            />
            <input
              value={line.size}
              onChange={(e) => updateProductLine(index, 'size', e.target.value)}
              placeholder="Maat"
            />
            <input
              value={line.quantity}
              onChange={(e) => updateProductLine(index, 'quantity', e.target.value)}
              placeholder="Aantal"
              type="number"
              min={1}
              required
            />
            <div className="ui-product-row-actions">
              <button
                type="button"
                onClick={() => duplicateProductLine(index)}
                className="ui-subtle-button ui-product-row-action"
                aria-label={`Productregel ${index + 1} dupliceren`}
                title="Productregel dupliceren"
              >
                Kopieer
              </button>
              <button
                type="button"
                onClick={() => removeProductLine(index)}
                className="ui-subtle-button ui-product-row-action"
                aria-label={`Productregel ${index + 1} verwijderen`}
                title="Productregel verwijderen"
              >
                Verwijder
              </button>
            </div>
          </div>
          <label style={{ display: 'grid', gap: 6, margin: '8px 16px' }}>
            Verwacht beschikbaar bij leverancier
            <input type="date" value={line.supplierAvailableDate ?? ''} onChange={e => updateProductLine(index, 'supplierAvailableDate', e.target.value)} />
            <small>Optioneel per artikel. Dit is geen bevestigde leverdatum bij de winkel.</small>
          </label>
          <BackorderEditor line={line} onChange={patch=>setProductLines(lines=>lines.map((item,i)=>i===index?{...item,...patch}:item))} />
          <PersonalisationEditor value={line.personalisation} size={line.size} quantity={line.quantity} onChange={value => updatePersonalisation(index, value)} />
          </div>
        ))}
        <PartialReady lines={productLines} ready={partialReady} onChange={setPartialReady} />
        <div className="ui-product-total" aria-live="polite">
          <span>Totaal aantal artikelen</span>
          <strong>{productLines.reduce((sum, line) => sum + (Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 0), 0)} stuks</strong>
        </div>
      </section>

      <section className="ui-card-soft ui-form-section">
        <h3 className="ui-section-title">Besteldetails</h3>

        <div className="ui-mobile-grid-two" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <ConfiguredSelect dropdown="article_order_responsibility"
            value={articleOrderResponsibility}
            onChange={(e) => setArticleOrderResponsibility(e.target.value)}
            aria-label="Bestellen door"
           />

          <AutocompleteInput field="supplier" placeholder="Leverancier" aria-label="Artikelleverancier" value={supplier} onChange={setSupplier} required={business.required.create.includes('supplier')} />
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <input
            checked={articleOutOfStock}
            onChange={(e) => setArticleOutOfStock(e.target.checked)}
            type="checkbox"
            style={{ width: 18, height: 18 }}
          />
          Artikel niet direct op voorraad
        </label>

        {articleOutOfStock ? (
          <div className="ui-mobile-grid-two" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <div>
              <label style={{ display: 'block', marginBottom: 8, color: 'var(--text-soft)', fontWeight: 600 }}>
                Verwachte levering
              </label>
              <input
                value={expectedArticleDeliveryDate}
                onChange={(e) => setExpectedArticleDeliveryDate(e.target.value)}
                type="date"
               required={business.required.create.includes('expected_article_delivery_date')} />
            </div>

            <div>
              <label style={{ display: 'block', marginBottom: 8, color: 'var(--text-soft)', fontWeight: 600 }}>
                Reminder dagen vooraf
              </label>
              <input
                value={articleDeliveryReminderDaysBefore}
                onChange={(e) => {
                  const value = Number(e.target.value)
                  setArticleDeliveryReminderDaysBefore(Number.isFinite(value) && value >= 0 ? value : 0)
                }}
                type="number"
                min={0}
              />
            </div>
          </div>
        ) : null}
      </section>

      <section className="ui-card-soft ui-form-section">
        <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <input
            checked={hasPrint}
            onChange={(e) => setHasPrint(e.target.checked)}
            type="checkbox"
            style={{ width: 18, height: 18 }}
          />
          Inclusief printwerk
        </label>
      </section>

      {hasPrint ? (
        <section className="ui-card-soft ui-form-section">
          <h3 className="ui-section-title">Printdetails</h3>

          <div className="ui-mobile-grid-two" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <ConfiguredSelect dropdown="logo_action" value={logoAction} onChange={(e) => setLogoAction(e.target.value)} required={business.required.create.includes('logo_action')} >
            <option value="">Logo&apos;s / actie</option>
            </ConfiguredSelect>

            <SupplierField kind="print" value={printSupplier} onChange={setPrintSupplier} required={business.required.create.includes('print_supplier')} />
          </div>

          <textarea
            value={printInstructions}
            onChange={(e) => setPrintInstructions(e.target.value)}
            placeholder="Printinstructies"
            required={business.required.create.includes('print_instructions')}
            rows={5}
          />
        </section>
      ) : null}

      <section className="ui-card-soft ui-form-section">
        <h3 className="ui-section-title">Deadline</h3>

        <div className="ui-mobile-grid-two" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div>
            <label style={{ display: 'block', marginBottom: 8, color: 'var(--text-soft)', fontWeight: 600 }}>
              Deadline
            </label>
            <input value={deadline} onChange={(e) => setDeadline(e.target.value)} type="date"  required={business.required.create.includes('deadline')} />
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: 8, color: 'var(--text-soft)', fontWeight: 600 }}>
              Datum uitlevering
            </label>
            <input
              value={deliveryDate}
              onChange={(e) => setDeliveryDate(e.target.value)}
              type="date"
             required={business.required.create.includes('delivery_date')} />
          </div>
        </div>

        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Overige opmerkingen"
          rows={5}
        />
      </section>

      <button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Order opslaan...' : 'Order opslaan'}
      </button>

      {error ? (
        <p style={{ color: 'var(--error-text)', margin: 0, fontWeight: 600 }}>{error}</p>
      ) : null}
    </form>
  )
}
