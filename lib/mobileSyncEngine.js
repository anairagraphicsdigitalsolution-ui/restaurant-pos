// Cloud-only release: mobile background sync is retired.
// Keep exports stable so older imports fail closed instead of starting workers.
export async function getMobileSyncDiagnostics() {
  return { enabled: false, mode: "cloud", state: "disabled", pending: 0, error: 0, processing: 0 }
}

export async function syncMobileRestaurant() {
  return { skipped: true, disabled: true, mode: "cloud", reason: "mobile-sync-disabled" }
}
