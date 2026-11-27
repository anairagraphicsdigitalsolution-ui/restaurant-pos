import "server-only"

// Cloud-only release: local-to-cloud and cloud-to-local snapshot sync are retired.
export async function localSyncStatus() {
  return { enabled: false, mode: "cloud", syncEnabled: false }
}

export async function pullRestaurantToLocal() {
  return { disabled: true, mode: "cloud", rows: 0, tables: 0 }
}
