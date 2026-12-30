export type Backorder = {
  backorder_quantity?: number
  backorder_date?: string | null
  backorder_note?: string | null
}
type Line = Backorder & { quantity:number; product:string; size?:string|null }

export function backorderFields(line: Backorder) {
  const count = line.backorder_quantity ?? 0
  return {
    backorder_quantity: count,
    backorder_date: count ? line.backorder_date || null : null,
    backorder_note: count ? line.backorder_note?.trim() || null : null,
  }
}

export function backorderError(lines: Line[]) {
  for (const line of lines) {
    const n = line.backorder_quantity ?? 0
    if (!Number.isInteger(n) || n < 0 || n > line.quantity || !Number.isInteger(line.quantity))
      return 'Vul hele aantallen in. De nalevering mag niet groter zijn dan het bestelde aantal.'
    if (n && !line.product.trim()) return 'Vul het product van de nalevering in.'
    if (n && (line.backorder_note?.length ?? 0) > 250) return 'Gebruik maximaal 250 tekens voor de notitie.'
  }
}

export function receive(line: Line, amount: number) {
  const open = line.backorder_quantity ?? 0
  if (!Number.isInteger(amount) || amount < 1 || amount > open) return null
  return backorderFields({...line, backorder_quantity: open - amount})
}

export function backorderSummary(lines: Line[]) {
  const pending = lines.filter(line => (line.backorder_quantity ?? 0) > 0)
  const open = pending.reduce((sum, line) => sum + (line.backorder_quantity ?? 0), 0)
  const available = lines.reduce((sum, line) => sum + line.quantity, 0) - open
  return {pending, open, available}
}

export const completionWarning = 'Er staan nog naleveringen open. Verwerk deze eerst via Order bewerken voordat je de order afrondt.'
