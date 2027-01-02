'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useBusinessSettings } from '@/components/business-provider'

export function AppBrand() {
  const pathname = usePathname()
  const { business } = useBusinessSettings()
  const isPublicTrackingPage = pathname?.startsWith('/bestelstatus/')

  const brand = <>{business.company.logo && <span aria-hidden="true" className="partner-logo" style={{backgroundImage:'url('+business.company.logo+')'}}/>}{business.company.name}</>
  if (isPublicTrackingPage) {
    return <span className="app-brand">{brand}</span>
  }

  return (
    <Link href="/dashboard" className="app-brand">
      {brand}
    </Link>
  )
}
