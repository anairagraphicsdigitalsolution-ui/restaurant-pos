"use client"

import { useEffect, useRef } from "react"
import { supabaseCloud } from "@/lib/supabaseCloud"
import { useAuth } from "@/components/AuthProvider"

type Notice = {
  id: string
  title?: string | null
  message?: string | null
  action_url?: string | null
  created_at?: string
  type?: string | null
  [key: string]: any
}

export default function RealtimeNotificationProvider() {
  const channelRef = useRef<any>(null)
  const restaurantRef = useRef<string | null>(null)

  const { user, restaurantId, role } = useAuth()

  useEffect(() => {
    let cancelled = false
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let retryAttempt = 0

    const cleanupChannel = async () => {
      const channel = channelRef.current
      channelRef.current = null
      restaurantRef.current = null
      if (channel) await supabaseCloud.removeChannel(channel)
    }

    const start = () => {
      if (cancelled || !user || !restaurantId || role === "super_admin") return
      if (channelRef.current && restaurantRef.current === restaurantId) return
      void cleanupChannel().then(() => {
        if (cancelled) return
        const channel = supabaseCloud
          .channel(`restaurant-events-${restaurantId}`)
          // Notifications are written to public.notifications by server/API
          // flows. Subscribe to the actual Postgres INSERT event instead of
          // relying only on a broadcast that those flows do not emit.
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `restaurant_id=eq.${restaurantId}` }, payload => {
            const row = payload?.new as Notice | undefined
            if (!cancelled && row) window.dispatchEvent(new CustomEvent("anaira:notification", { detail: row }))
          })
          // Keep broadcast compatibility for older runtimes that still emit it.
          .on("broadcast", { event: "restaurant_notification" }, payload => {
            const row = payload?.payload?.notification as Notice | undefined
            if (!cancelled && row) window.dispatchEvent(new CustomEvent("anaira:notification", { detail: row }))
          })
          .subscribe(status => {
            if (status === "SUBSCRIBED") { retryAttempt = 0; return }
            if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
              if (retryTimer) clearTimeout(retryTimer)
              const delay = Math.min(60000, 4000 * (2 ** retryAttempt))
              retryAttempt = Math.min(retryAttempt + 1, 4)
              retryTimer = setTimeout(start, delay)
            }
          })
        channelRef.current = channel
        restaurantRef.current = restaurantId
      })
    }

    start()
    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
      void cleanupChannel()
    }
  }, [user, restaurantId, role])

  return null
}
