/**
 * Inventory application use-case for browser-side callers.
 * The API route remains responsible for authentication, feature gates,
 * staff permissions, tenant ownership, and atomic ledger persistence.
 */

export async function adjustInventoryStock(
  supabase,
  { inventoryId, delta, reason }
) {
  if (!supabase) throw new Error("Inventory client is unavailable")
  if (!inventoryId) throw new Error("Inventory item is required")
  if (!Number.isInteger(delta) || delta === 0) {
    throw new Error("Stock adjustment must be a non-zero integer")
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
  if (sessionError) throw new Error(sessionError.message || "Unable to read login session")
  const token = sessionData?.session?.access_token
  if (!token) throw new Error("Login session expired")

  const response = await fetch("/api/inventory/adjust", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      inventory_id: inventoryId,
      delta,
      reason: String(reason || "Manual stock adjustment").slice(0, 500)
    })
  })

  let result
  try {
    result = await response.json()
  } catch {
    throw new Error("Inventory service returned an invalid response")
  }

  if (!response.ok || !result?.success) {
    throw new Error(result?.error || "Stock adjustment failed")
  }

  return result
}
