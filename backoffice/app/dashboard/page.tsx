
import { ConfiguredSelect, DropdownLabel } from '@/components/dropdown-provider'

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { DashboardLiveTable } from '@/components/dashboard-live-table'
import { isOfficeLikeRole, isStoreLikeRole } from '@/lib/roles'
import { loadPersonalSettings } from '@/lib/business-settings-server'
import { SORT_NAMES } from '@/lib/business-settings'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type DashboardPageProps = {
  searchParams?: Promise<{
    article_status?: string
    print_status?: string
    print?: string
    store?: string
    backorders?: string
    q?: string
    page?: string
    sort?: string
  }>
}

const PAGE_SIZE = 100

export default async function DashboardPage({
  searchParams,
}: DashboardPageProps) {
  const params = (await searchParams) ?? {}
  const selectedStore = params.store ?? ''
  const searchQuery = params.q ?? ''
  const requestedPage = Number(params.page ?? '1')
  const currentPage = Number.isFinite(requestedPage) && requestedPage > 0
    ? Math.floor(requestedPage)
    : 1
  const rangeFrom = (currentPage - 1) * PAGE_SIZE
  const rangeTo = rangeFrom + PAGE_SIZE - 1

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')
  const { settings: personal } = await loadPersonalSettings(user.id)
  const selectedArticleStatus = params.article_status ?? personal.dashboard.articleStatus
  const selectedPrintStatus = params.print_status ?? personal.dashboard.printStatus
  const selectedPrint = params.print ?? personal.dashboard.print
  const selectedSort = params.sort && Object.hasOwn(SORT_NAMES, params.sort) ? params.sort as keyof typeof SORT_NAMES : personal.dashboard.sort

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, store_id, full_name')
    .eq('id', user.id)
    .single()

  const isOfficeLike = isOfficeLikeRole(profile?.role)
  const isStoreLike = isStoreLikeRole(profile?.role)
  const canCreateOrder = isOfficeLike || (isStoreLike && Boolean(profile?.store_id))

  if (!profile?.role || profile.role === 'pending') {
    return (
      <div className="ui-stack">
        <section className="ui-card">
          <h1 className="ui-title">Account in afwachting</h1>
          <p className="ui-text-muted" style={{ marginTop: 10, maxWidth: 700 }}>
            Je account is aangemaakt, maar er is nog geen rol toegewezen. Een hoofdkantoor- of
            beheeraccount kan dit doen via accountbeheer. Zodra dat is gebeurd, krijg je toegang
            tot het dashboard.
          </p>
        </section>
      </div>
    )
  }

  const { data: stores } = isOfficeLike
    ? await supabase.from('stores').select('id, name').order('name')
    : { data: [] }

  let query = supabase
    .from('orders')
    .select(
      `
      id,
      order_number,
      club_name,
      product_description,
      partial_ready,
      order_items(product,product_code,size,quantity,backorder_quantity,backorder_date),
      pending:order_items(),
      quantity,
      article_status,
      print_status,
      has_print,
      status,
      created_at,
      store_id,
      stores (
        name
      )
    `,
      { count: 'exact' }
    )
    .order(selectedSort === 'customer' ? 'club_name' : selectedSort === 'number' ? 'order_number' : 'created_at', { ascending: selectedSort !== 'newest' })
    .order('id', { ascending: true })

  if (params.backorders === '1') {
    query = query.gt('pending.backorder_quantity', 0).not('pending', 'is', null)
  }

  if (profile?.role === 'print') {
    query = query.eq('has_print', true)
  }

  if (isStoreLike && profile?.store_id) {
    query = query.eq('store_id', profile.store_id)
  }

  if (selectedArticleStatus) {
    query = query.eq('article_status', selectedArticleStatus)
  }

  if (selectedPrintStatus) {
    query = query.eq('print_status', selectedPrintStatus)
  }

  if (selectedPrint === 'ja') {
    query = query.eq('has_print', true)
  }

  if (selectedPrint === 'nee') {
    query = query.eq('has_print', false)
  }

  if (isOfficeLike && selectedStore) {
    query = query.eq('store_id', selectedStore)
  }

  if (searchQuery.trim()) {
    const safeQuery = searchQuery.trim().replace(/,/g, ' ')
    query = query.or(
      `order_number.ilike.%${safeQuery}%,club_name.ilike.%${safeQuery}%,product_description.ilike.%${safeQuery}%,wefact_reference.ilike.%${safeQuery}%,wefact_quote_reference.ilike.%${safeQuery}%,wefact_invoice_reference.ilike.%${safeQuery}%`
    )
  }

  const { data: orders, error, count } = await query.range(rangeFrom, rangeTo)
  const totalPages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE))

  function getPageHref(page: number) {
    const nextParams = new URLSearchParams()

    if (params.backorders === '1') nextParams.set('backorders','1')
    if (searchQuery) nextParams.set('q', searchQuery)
    nextParams.set('article_status', selectedArticleStatus)
    nextParams.set('print', selectedPrint)
    nextParams.set('print_status', selectedPrintStatus)
    nextParams.set('sort', selectedSort)
    if (selectedStore) nextParams.set('store', selectedStore)
    if (page > 1) nextParams.set('page', String(page))

    const queryString = nextParams.toString()
    return queryString ? `/dashboard?${queryString}` : '/dashboard'
  }

  return (
    <div className="ui-stack">
      <section className="ui-card">
        <div className="ui-card-header">
          <div>
            <div className="ui-eyebrow">Orderoverzicht</div>
            <h1 className="ui-title">Dashboard</h1>
            <p className="ui-text-muted" style={{ marginTop: 8 }}>
              Welkom{profile?.full_name ? `, ${profile.full_name}` : ''} - rol:{' '}
              <strong style={{ color: 'var(--link-color)' }}>
                {<DropdownLabel dropdown="role" value={profile?.role} />}
              </strong>
            </p>
          </div>

          {canCreateOrder ? (
            <div className="ui-actions">
              <Link
                href="/dashboard/new"
                className="ui-link-button"
                style={{ background: 'var(--button-background)', color: 'white', border: 'none' }}
              >
                Nieuwe order
              </Link>
            </div>
          ) : null}
        </div>
      </section>

      {isStoreLike && !profile?.store_id ? (
        <section className="ui-message ui-message-error">
          Dit account heeft een winkelrol, maar is nog niet gekoppeld aan een winkel. Vraag
          hoofdkantoor om dit aan te passen in accountbeheer.
        </section>
      ) : null}

      <section className="ui-card">
        <form
          method="get"
          className="ui-filter-grid"
          style={{
            gridTemplateColumns: isOfficeLike
              ? '2fr 1fr 1fr 1fr 1fr auto'
              : '2fr 1fr 1fr 1fr auto',
          }}
        >
          <div>
            <label className="ui-label">Zoeken</label>
            <input
              type="text"
              name="q"
              defaultValue={searchQuery}
              placeholder="Zoek op ordernummer, club, product of Wefact nummer"
            />
          </div>

          <div>
            <label className="ui-label">Artikelenstatus</label>
            <ConfiguredSelect dropdown="article_status" name="article_status" defaultValue={selectedArticleStatus}>
              <option value="">Alle artikelstatussen</option>
            </ConfiguredSelect>
          </div>

          <div>
            <label className="ui-label">Print nodig</label>
            <ConfiguredSelect dropdown="print_filter" name="print" defaultValue={selectedPrint} />
          </div>

          <div>
            <label className="ui-label">Printstatus</label>
            <ConfiguredSelect dropdown="print_status" name="print_status" defaultValue={selectedPrintStatus}>
              <option value="">Alle printstatussen</option>
            </ConfiguredSelect>
          </div>

          {isOfficeLike ? (
            <div>
              <label className="ui-label">Winkel</label>
              <select name="store" defaultValue={selectedStore}>
                <option value="">Alle winkels</option>
                {(stores ?? []).map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <label className="ui-label">Sortering<select name="sort" defaultValue={selectedSort}>{Object.entries(SORT_NAMES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>

          <div className="ui-actions">
            <label style={{display:'flex',gap:8,alignItems:'center'}}>
              <input style={{width:'auto'}} type="checkbox" name="backorders" value="1" defaultChecked={params.backorders==='1'} />
              Naleveringen
            </label>
            <button type="submit">Filteren</button>
            <Link href="/dashboard?article_status=&amp;print_status=&amp;print=" className="ui-link-button">
              Wissen
            </Link>
          </div>
        </form>
      </section>

      {error ? (
        <section className="ui-message ui-message-error">
          {error.message}
        </section>
      ) : null}

      <DashboardLiveTable
        orders={orders ?? []}
        showStoreColumn={!isStoreLike}
      />

      {totalPages > 1 ? (
        <section className="ui-card" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="ui-text-muted">
            Pagina {currentPage} van {totalPages} - {count ?? 0} orders totaal
          </div>
          <div className="ui-actions">
            {currentPage > 1 ? (
              <Link href={getPageHref(currentPage - 1)} className="ui-link-button">
                Vorige
              </Link>
            ) : null}
            {currentPage < totalPages ? (
              <Link href={getPageHref(currentPage + 1)} className="ui-link-button">
                Volgende
              </Link>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  )
}
