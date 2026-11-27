"use client"

// Cloud-only release. Background sync handlers have been removed from sw.js;
// keep the normal service worker/cache registration intact to avoid cold reloads.
export default function CloudOnlyCleanup() {
  return null
}
