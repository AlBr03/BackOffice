import { currentPartner } from './tenant'
import { tenantOrigin } from './tenant-host'

export async function getPublicAppUrl() {
  return tenantOrigin((await currentPartner()).subdomain)
}
export async function getPublicOrderTrackingUrl(token?: string | null) {
  return token ? (await getPublicAppUrl()) + '/bestelstatus/' + encodeURIComponent(token) : null
}
