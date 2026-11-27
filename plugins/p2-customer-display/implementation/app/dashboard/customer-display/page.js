"use client"
import { useCallback, useEffect, useState } from "react"
import P2PremiumShell from "@/components/P2PremiumShell"
import { supabaseCloud } from "@/lib/supabaseCloud"

export default function CustomerDisplayAdmin() {
  const [rows, setRows] = useState([])
  const [name, setName] = useState("Customer Display")
  const [msg, setMsg] = useState("")
  const [busy, setBusy] = useState("")
  const [featureEnabled, setFeatureEnabled] = useState(false)

  const token = useCallback(async () => {
    const { data } = await supabaseCloud.auth.getSession()
    return data.session?.access_token || ""
  }, [])

  const load = useCallback(async () => {
    try {
      const accessToken = await token()
      if (!accessToken) throw new Error("Please sign in again.")
      const response = await fetch("/api/customer-display", {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      })
      const payload = await response.json()
      if (!response.ok || !payload.success) throw new Error(payload.error || "Unable to load displays")
      setRows(payload.displays || [])
      setFeatureEnabled(payload.feature_enabled === true)
      setMsg("")
    } catch (error) {
      setMsg(error?.message || "Unable to load displays")
    }
  }, [token])

  useEffect(() => { load() }, [load])

  async function create() {
    if (busy) return
    setBusy("create")
    setMsg("")
    try {
      const accessToken = await token()
      const response = await fetch("/api/customer-display", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create", name: name.trim() || "Customer Display" }),
      })
      const payload = await response.json()
      if (!response.ok || !payload.success) throw new Error(payload.error || "Create failed")
      setName("Customer Display")
      setMsg("Display created in OFF mode. Turn it ON only when a customer screen is connected.")
      await load()
    } catch (error) {
      setMsg(error?.message || "Create failed")
    } finally {
      setBusy("")
    }
  }

  async function setMasterEnabled(enabled) {
    if (busy) return
    setBusy("master")
    setMsg("")
    try {
      const accessToken = await token()
      const response = await fetch("/api/customer-display", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_feature_enabled", enabled }),
      })
      const payload = await response.json()
      if (!response.ok || !payload.success) throw new Error(payload.error || "Unable to change Customer Display setting")
      setFeatureEnabled(payload.feature_enabled === true)
      if (!enabled) localStorage.removeItem("anaira_customer_display_code")
      await load()
      setMsg(enabled
        ? "Customer Display feature is ON. No device is polled until you enable a registered screen and open its URL."
        : "Customer Display feature is OFF. All registered screens have been disabled; POS will not send display updates.")
    } catch (error) {
      setMsg(error?.message || "Unable to change Customer Display setting")
    } finally {
      setBusy("")
    }
  }

  async function setDisplayEnabled(display, enabled) {
    if (busy) return
    setBusy(display.id)
    setMsg("")
    try {
      const accessToken = await token()
      const response = await fetch("/api/customer-display", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", id: display.id, name: display.name, status: enabled ? "active" : "inactive", config: display.config || {}, branding: display.branding || {} }),
      })
      const payload = await response.json()
      if (!response.ok || !payload.success) throw new Error(payload.error || "Unable to change display state")
      if (!enabled && localStorage.getItem("anaira_customer_display_code") === display.display_code) {
        localStorage.removeItem("anaira_customer_display_code")
      }
      await load()
      setMsg(enabled
        ? `${display.name} is ON. Open its display URL on the customer screen, then reload that screen.`
        : `${display.name} is OFF. POS will stop sending updates to it.`)
    } catch (error) {
      setMsg(error?.message || "Unable to change display state")
    } finally {
      setBusy("")
    }
  }

  function useInPos(display) {
    if (display.status !== "active") {
      setMsg("Turn this display ON before selecting it in POS.")
      return
    }
    localStorage.setItem("anaira_customer_display_code", display.display_code)
    setMsg(`${display.name} selected for this POS browser.`)
  }

  return <P2PremiumShell><main className="wrap">
    <header><div><small>ANAIRA POS • P2.4</small><h1>Customer Display</h1><p>Optional second screen. Master switch stays OFF by default; no display polling runs until a screen is registered, enabled and opened.</p></div>
      <div className="create"><input aria-label="Display name" value={name} onChange={event => setName(event.target.value)} /><button disabled={busy === "create"} onClick={create}>{busy === "create" ? "CREATING…" : "+ ADD DISPLAY"}</button></div>
    </header>
    <section className="master-card"><div><b>Customer Display Master Switch</b><small>{featureEnabled ? "Feature enabled — individual screens remain OFF until enabled." : "Feature disabled — no customer display updates are sent."}</small></div><button type="button" role="switch" aria-checked={featureEnabled} disabled={busy === "master"} className={`switch ${featureEnabled ? "switch-on" : ""}`} onClick={() => setMasterEnabled(!featureEnabled)}><i />{busy === "master" ? "SAVING" : featureEnabled ? "ON" : "OFF"}</button></section>
    {msg && <div className="msg" role="status">{msg}</div>}
    <section className="grid">{rows.map(display => {
      const enabled = display.status === "active"
      const displayUrl = `/display/${encodeURIComponent(display.display_code)}`
      return <article key={display.id}>
        <div className="card-head"><b>{display.name}</b><span className={enabled ? "enabled" : "disabled"}>{enabled ? "ON · ENABLED" : "OFF · DISABLED"}</span></div>
        <code>{display.display_code}</code>
        <p>Customer screen URL:</p><a href={displayUrl} target="_blank" rel="noreferrer">{displayUrl}</a>
        <div className="switch-row"><span>Customer Display</span><button type="button" role="switch" aria-checked={enabled} disabled={!featureEnabled || busy === display.id} className={`switch ${enabled ? "switch-on" : ""}`} onClick={() => setDisplayEnabled(display, !enabled)}><i />{busy === display.id ? "SAVING" : enabled ? "ON" : "OFF"}</button></div>
        <button className="select" disabled={!featureEnabled || !enabled} onClick={() => useInPos(display)}>USE THIS DISPLAY IN POS</button>
        <small>Last connected: {display.last_seen_at ? new Date(display.last_seen_at).toLocaleString() : "Never"}</small>
      </article>
    })}{!rows.length && <div className="empty">No customer screens are registered. Use the master switch above to enable the feature, then add a screen. Nothing polls while no display screen is open.</div>}</section>
    <style jsx>{`.wrap{min-height:100vh;padding:28px;max-width:1250px;margin:auto;background:var(--background);color:var(--text)}header{display:flex;justify-content:space-between;gap:20px;align-items:end;margin-bottom:24px}h1{font-size:42px;margin:5px 0}header small{color:var(--primary);font-weight:900;letter-spacing:.12em}header p{color:var(--muted);max-width:650px}.create{display:flex;gap:8px}.create input,.create button{padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface);color:var(--text)}button{cursor:pointer;font-weight:800}button:disabled{opacity:.55;cursor:not-allowed}.create button{background:var(--primary);color:#111}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:15px}article,.empty,.msg,.master-card{padding:18px;border:1px solid var(--border);border-radius:18px;background:var(--surface)}.master-card{display:flex;justify-content:space-between;align-items:center;gap:18px;margin-bottom:16px}.master-card>div{display:grid;gap:5px}.master-card small{color:var(--muted)}.card-head{display:flex;justify-content:space-between;gap:10px;align-items:center}.card-head span{font-size:10px;padding:6px 8px;border-radius:9px;font-weight:900}.enabled{color:#15803d;background:#dcfce7}.disabled{color:#a16207;background:#fef3c7}code{display:block;margin:14px 0;font-size:24px;letter-spacing:.15em}article p{color:var(--muted);margin:5px 0}article a{display:block;color:var(--primary);word-break:break-all}.switch-row{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:18px;padding:12px 0;border-top:1px solid var(--border)}.switch{min-width:88px;border:1px solid var(--border);border-radius:30px;padding:7px 12px;display:flex;align-items:center;justify-content:center;gap:8px;background:#e5e7eb;color:#374151}.switch i{width:9px;height:9px;border-radius:50%;background:#9ca3af}.switch-on{background:#dcfce7;color:#166534;border-color:#86efac}.switch-on i{background:#16a34a}.select{margin-top:10px;width:100%;padding:10px;border:1px solid var(--border);border-radius:10px;background:rgba(0,0,0,.12);color:var(--text)}article small{display:block;margin-top:15px;color:var(--muted)}.msg{margin-bottom:15px}@media(max-width:700px){header{flex-direction:column;align-items:stretch}.master-card{align-items:flex-start}h1{font-size:32px}.create{flex-direction:column}}`}</style>
  </main></P2PremiumShell>
}
