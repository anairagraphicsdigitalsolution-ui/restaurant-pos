"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { supabaseCloud } from "@/lib/supabaseCloud"
import { showBrowserNotification, requestBrowserNotificationPermission } from "@/lib/browserNotifications"
import { unlockCallingAudio, playNotificationTone } from "@/lib/callingVoice"
import { useAuth } from "@/components/AuthProvider"
import { getTenantRuntimeValue } from "@/lib/tenantRuntimeCache"

type Notice = {
  id: string
  title: string
  message?: string | null
  action_url?: string | null
  created_at: string
  type?: string
}

export default function OrderNotificationListener({ user: propUser, restaurantId: propRestaurantId, role: propRole }: { user?: any, restaurantId?: string | null, role?: string } = {}) {
  const auth = useAuth()
  const user = propUser ?? auth.user
  const restaurantId = propRestaurantId ?? auth.restaurantId
  const role = propRole ?? auth.role
  const [notice, setNotice] = useState<Notice | null>(null)
  const [permission, setPermission] = useState<string>(
    typeof Notification === "undefined" ? "unsupported" : Notification.permission
  )
  const seenIds = useRef(new Set<string>())
  const audioUnlocked = useRef(false)
  const smartEnabledRef = useRef(true)
  const smartSettingsRef = useRef({ in_app:true, sound:true, browser:false })

  const unlockAudio = useCallback(() => {
    if (audioUnlocked.current) return
    audioUnlocked.current = unlockCallingAudio()
  }, [])



  const showNotice = useCallback((row: Notice) => {
    const enabled = smartEnabledRef.current
    const settings = smartSettingsRef.current
    if (!enabled || !row?.id || seenIds.current.has(row.id)) return
    seenIds.current.add(row.id)
    if (settings.in_app !== false) setNotice(row)
    if (settings.sound !== false) playNotificationTone()

    if (settings.browser === true) {
      showBrowserNotification(row, { enabled: true, prefix: "Anaira" })
    }

    window.setTimeout(() => {
      setNotice(current => current?.id === row.id ? null : current)
    }, 7000)
  }, [])

  const requestPermission = useCallback(async () => {
    unlockAudio()
    if (typeof Notification === "undefined") return
    try {
      const value = await Notification.requestPermission()
      setPermission(value)
    } catch {}
  }, [unlockAudio])

  useEffect(() => {
    window.addEventListener("pointerdown", unlockAudio, { once: true })
    return () => window.removeEventListener("pointerdown", unlockAudio)
  }, [unlockAudio])

  useEffect(() => {
    let cancelled = false
    if (!user || !restaurantId || role === "super_admin") return

    void (async () => {
      const { data: pluginRows } = await getTenantRuntimeValue<any>(
        `tenant:${restaurantId}:plugins:all`,
        () => supabaseCloud.from("restaurant_plugins").select("plugin_code,enabled").eq("restaurant_id", restaurantId),
        15_000,
      )
      if (cancelled) return

      const plugin = (pluginRows || []).find((row: any) => row.plugin_code === "smart-notifications")
      if (plugin?.enabled === false) {
        smartEnabledRef.current = false
        return
      }

      const { data: cfg } = await getTenantRuntimeValue<any>(
        `tenant:${restaurantId}:plugin-settings:smart-notifications`,
        () => supabaseCloud.from("plugin_settings").select("config").eq("restaurant_id", restaurantId).eq("plugin_code", "smart-notifications").maybeSingle(),
        15_000,
      )
      if (cancelled) return
      const settings = { ...smartSettingsRef.current, ...(cfg?.config || {}) }
      smartEnabledRef.current = true
      smartSettingsRef.current = settings
    })()
    const handler = (event: Event) => {
      const row = (event as CustomEvent<Notice>).detail
      showNotice(row)
    }
    window.addEventListener("anaira:notification", handler)
    return () => { cancelled = true; window.removeEventListener("anaira:notification", handler) }
  }, [user, restaurantId, role, showNotice])

  if (!user || !restaurantId || role === "super_admin") return null

  return (
    <>

      {notice && (
        <button
          type="button"
          onClick={() => {
            if (notice.action_url) window.location.href = notice.action_url
            setNotice(null)
          }}
          style={{
            position: "fixed",
            top: 18,
            right: 18,
            zIndex: 10000,
            width: "min(420px, calc(100vw - 36px))",
            display: "flex",
            alignItems: "center",
            gap: 13,
            textAlign: "left",
            border: "1px solid rgba(var(--primary-rgb),.35)",
            background: "linear-gradient(135deg,var(--surface),var(--surface-2))",
            color: "var(--text)",
            borderRadius: 18,
            padding: 15,
            boxShadow: "0 20px 55px rgba(0,0,0,.35)",
            cursor: "pointer",
          }}
        >
          <span style={{ fontSize: 28 }}>🔔</span>
          <span style={{ minWidth: 0 }}>
            <strong style={{ display: "block", fontSize: 15 }}>{notice.title}</strong>
            <span style={{ display: "block", marginTop: 3, color: "var(--muted)", fontSize: 12 }}>
              {notice.message || "A new order has arrived."}
            </span>
            <span style={{ display: "block", marginTop: 6, color: "var(--primary)", fontSize: 11, fontWeight: 800 }}>
              Tap to open Kitchen
            </span>
          </span>
        </button>
      )}
      {permission !== "granted" && permission !== "unsupported" && user && restaurantId && role !== "super_admin" && (
        <button type="button" onClick={() => void requestPermission()} style={{ position:"fixed", left:14, bottom:14, zIndex:9999, border:0, borderRadius:12, padding:"10px 14px", background:"var(--primary)", color:"#111", fontWeight:800, boxShadow:"0 8px 24px rgba(0,0,0,.2)" }}>
          {permission === "denied" ? "Browser notifications blocked — allow in site settings" : "Enable sound & browser notifications"}
        </button>
      )}
    </>
  )
}

