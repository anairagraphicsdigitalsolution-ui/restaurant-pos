/**
 * Short-lived, tenant-scoped request de-duplication for application shell data.
 * This is an in-memory optimization only: it never persists permissions or
 * authorization decisions and callers still perform their normal RLS checks.
 */
type CacheEntry<T> = { value: T; expiresAt: number }

const values = new Map<string, CacheEntry<unknown>>()
const pending = new Map<string, Promise<unknown>>()

export async function getTenantRuntimeValue<T>(
  key: string,
  loader: () => PromiseLike<T>,
  ttlMs = 20_000,
): Promise<T> {
  const now = Date.now()
  const cached = values.get(key) as CacheEntry<T> | undefined
  if (cached && cached.expiresAt > now) return cached.value

  const active = pending.get(key) as Promise<T> | undefined
  if (active) return active

  let request: Promise<T>
  request = Promise.resolve().then(loader).then((value) => {
    // Do not cache Supabase error results; transient failures must be retried.
    const hasError = Boolean(value && typeof value === "object" && "error" in (value as any) && (value as any).error)
    // An explicit invalidation may have happened while the request was in
    // flight. Only the still-current request is allowed to repopulate cache.
    if (!hasError && pending.get(key) === request) {
      values.set(key, { value, expiresAt: Date.now() + Math.max(0, ttlMs) })
    }
    return value
  }).catch((error) => {
    if (pending.get(key) === request) values.delete(key)
    throw error
  }).finally(() => {
    if (pending.get(key) === request) pending.delete(key)
  })

  pending.set(key, request)
  return request
}

export function setTenantRuntimeValue<T>(key: string, value: T, ttlMs = 10_000) {
  values.set(key, { value, expiresAt: Date.now() + Math.max(0, ttlMs) })
  pending.delete(key)
}

export function invalidateTenantRuntimeCache(restaurantId?: string | null) {
  const prefix = restaurantId ? `tenant:${restaurantId}:` : "tenant:"
  for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key)
  for (const key of pending.keys()) if (key.startsWith(prefix)) pending.delete(key)
}

export function publishUnreadNotificationCount(count: number) {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent("anaira:unread-count", {
    detail: { count: Math.max(0, Number(count) || 0) },
  }))
}
