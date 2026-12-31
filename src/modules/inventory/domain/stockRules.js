/**
 * Pure inventory domain rules.
 * No React, Next.js, Supabase, or browser dependencies are allowed here.
 */

export function parseNonNegativeQuantity(value, fieldName = "Quantity") {
  const quantity = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error(`${fieldName} must be a valid non-negative number`)
  }
  return quantity
}

export function calculateStockDelta(currentQuantity, nextQuantity) {
  const current = parseNonNegativeQuantity(currentQuantity, "Current quantity")
  const next = parseNonNegativeQuantity(nextQuantity, "New quantity")
  return next - current
}

export function validateStockReduction(currentQuantity, reduction) {
  const current = parseNonNegativeQuantity(currentQuantity, "Current quantity")
  const amount = parseNonNegativeQuantity(reduction, "Reduction")
  if (amount > current) throw new Error("Insufficient stock")
  return current - amount
}
