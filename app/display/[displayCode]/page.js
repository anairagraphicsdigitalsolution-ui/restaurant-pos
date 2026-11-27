"use client"
import { useCallback, useEffect, useState } from "react"
import { useParams } from "next/navigation"
import QRCode from "react-qr-code"

const money = value => `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const empty = { restaurant_name: "Restaurant", cart: [], subtotal: 0, discount: 0, tax: 0, total: 0, offers: [], loyalty_points: 0, payment_status: "unpaid" }

export default function DisplayPage() {
  const { displayCode } = useParams()
  const [state, setState] = useState(empty)
  const [meta, setMeta] = useState(null)
  const [status, setStatus] = useState("idle")
  const [online, setOnline] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [disabledMessage, setDisabledMessage] = useState("Checking display status…")

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/public/customer-display?display_code=${encodeURIComponent(displayCode)}`, { cache: "no-store" })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || !payload.success) {
        if (response.status === 404) {
          setEnabled(false)
          setOnline(false)
          setDisabledMessage("This customer display is OFF. Turn it ON in POS → Customer Display, then reload this screen.")
        } else {
          setOnline(false)
        }
        return
      }
      setMeta({ ...payload.display, payment_config: payload.payment_config })
      if (payload.state) setState({ ...empty, ...payload.state })
      setStatus(payload.status || "idle")
      setEnabled(true)
      setOnline(true)
      setDisabledMessage("")
    } catch {
      setOnline(false)
    }
  }, [displayCode])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!enabled) return
    let channel
    const onMessage = event => {
      if (String(event.data?.display_code || "").toUpperCase() !== String(displayCode || "").toUpperCase()) return
      setState({ ...empty, ...(event.data.state || {}) })
      setStatus(event.data.status || "active")
      setOnline(true)
    }
    try {
      channel = new BroadcastChannel("anaira-customer-display")
      channel.addEventListener("message", onMessage)
    } catch {}
    return () => {
      if (channel) { channel.removeEventListener("message", onMessage); channel.close() }
    }
  }, [displayCode, enabled])

  useEffect(() => {
    if (!enabled) return
    let inFlight = false
    const poll = async () => {
      if (document.visibilityState !== "visible" || inFlight) return
      inFlight = true
      try { await load() } finally { inFlight = false }
    }
    const timer = window.setInterval(poll, 5000)
    const onVisibility = () => { if (document.visibilityState === "visible") poll() }
    document.addEventListener("visibilitychange", onVisibility)
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisibility) }
  }, [enabled, load])

  const paid = status === "success" || status === "thank_you" || state.payment_status === "paid"
  if (!enabled) return <main className="disabled-screen"><div className="disabled-card"><div className="screen-icon">📺</div><h1>Customer Display is OFF</h1><p>{disabledMessage || "Enable this display from your POS settings to start it."}</p><button onClick={() => window.location.reload()}>CHECK AGAIN</button></div><style jsx>{disabledCss}</style></main>

  if (paid) return <main className="success"><div className="brand">{state.restaurant_name}</div><div className="check">✓</div><h1>Payment Successful</h1><p>Thank you{state.customer_name ? `, ${state.customer_name}` : ""}!</p>{state.invoice_no && <small>Invoice {state.invoice_no}</small>}<button onClick={() => { setState(empty); setStatus("thank_you") }}>NEW CUSTOMER</button><style jsx>{css}</style></main>

  return <main className="screen"><header><div><small>YOUR ORDER</small><h1>{state.restaurant_name}</h1></div><span className={online ? "on" : "off"}>● {online ? "LIVE" : "RECONNECTING"}</span></header><section className="body"><div className="items">{state.cart?.length ? state.cart.map(item => <div className="item" key={item.id}><div>{item.image ? <img src={item.image} alt="" /> : <span className="emoji">🍽️</span>}</div><section><b>{item.name}</b>{item.modifiers?.length ? <small>{item.modifiers.join(", ")}</small> : null}<span>{item.qty} × {money(item.price)}</span></section><strong>{money(item.qty * item.price)}</strong></div>) : <div className="empty"><div>👋</div><h2>Welcome!</h2><p>Your order will appear here.</p></div>}</div><aside><h2>Bill Summary</h2><div><span>Subtotal</span><b>{money(state.subtotal)}</b></div>{Number(state.discount) > 0 && <div className="discount"><span>Discount</span><b>-{money(state.discount)}</b></div>}<div><span>Tax</span><b>{money(state.tax)}</b></div>{Number(state.delivery_charge) > 0 && <div><span>Delivery</span><b>{money(state.delivery_charge)}</b></div>}<div className="total"><span>Total</span><b>{money(state.total)}</b></div>{state.offers?.length > 0 && <div className="offer">🏷 {state.offers[0].title} • Save {money(state.offers[0].discount)}</div>}{Number(state.loyalty_points) > 0 && <div className="loyalty">⭐ Loyalty points: <b>{Number(state.loyalty_points).toLocaleString("en-IN")}</b></div>}{(state.qr_image_url || state.qr_upi_id || meta?.payment_config?.manual_enabled) && <div className="qr"><b>SCAN TO PAY</b>{state.qr_image_url || meta?.payment_config?.manual_qr_image_url ? <img src={state.qr_image_url || meta?.payment_config?.manual_qr_image_url} alt="Payment QR" /> : <QRCode value={`upi://pay?pa=${encodeURIComponent(state.qr_upi_id || meta?.payment_config?.upi_id || "")}&pn=${encodeURIComponent(state.restaurant_name || meta?.payment_config?.merchant_name || "Restaurant")}&am=${Number(state.total || 0).toFixed(2)}&cu=INR`} size={180} />}<small>Pay securely using your UPI app</small></div>}{state.feedback_url && <div className="feedback">💬 Scan/open feedback after your order</div>}</aside></section><style jsx>{css}</style></main>
}

const disabledCss = `.disabled-screen{min-height:100vh;display:grid;place-items:center;padding:24px;background:#07100b;color:#fff;font-family:Inter,Arial}.disabled-card{max-width:520px;text-align:center;padding:36px;border:1px solid #294033;border-radius:24px;background:#101b14}.screen-icon{font-size:54px}.disabled-card h1{font-size:28px}.disabled-card p{color:#aebbb2;line-height:1.6}.disabled-card button{margin-top:16px;padding:12px 20px;border:0;border-radius:10px;background:#d7b45b;color:#111;font-weight:900;cursor:pointer}`
const css = `*{box-sizing:border-box}.screen,.success{min-height:100vh;background:radial-gradient(circle at top right,#1c3425,#07100b 55%);color:#fff;font-family:Inter,Arial;padding:clamp(18px,3vw,42px)}header{display:flex;justify-content:space-between;align-items:center;max-width:1500px;margin:auto;border-bottom:1px solid #284033;padding-bottom:20px}header small{color:#d7b45b;font-weight:900;letter-spacing:.2em}h1{margin:5px 0;font-size:clamp(28px,4vw,52px)}header span{padding:9px 13px;border-radius:20px;background:#15251b;font-size:12px}.on{color:#6ee7a0}.off{color:#fbbf24}.body{max-width:1500px;margin:24px auto;display:grid;grid-template-columns:1fr 390px;gap:24px}.items,aside{background:#101b14;border:1px solid #294033;border-radius:24px;padding:22px}.item{display:grid;grid-template-columns:72px 1fr auto;gap:15px;align-items:center;padding:15px 0;border-bottom:1px solid #22332a}.item img,.emoji{width:64px;height:64px;border-radius:14px;object-fit:cover;background:#1a2a21;display:grid;place-items:center;font-size:28px}.item section{display:grid;gap:5px}.item section small,.item section span,aside span,aside small{color:#aebbb2}.item strong{font-size:20px;color:#d7b45b}.empty{text-align:center;padding:100px 20px;color:#aebbb2}.empty div{font-size:55px}.empty h2{color:#fff;font-size:32px}aside h2{margin-top:0;font-size:24px}aside>div:not(.total):not(.offer):not(.loyalty):not(.qr):not(.feedback){display:flex;justify-content:space-between;padding:10px 0}.discount b{color:#6ee7a0}.total{display:flex;justify-content:space-between;border-top:1px solid #30463a;margin-top:10px;padding-top:18px;font-size:24px}.total b{color:#d7b45b}.offer,.loyalty,.feedback{margin-top:15px;padding:13px;border-radius:13px;background:#18281e;color:#d7b45b}.loyalty{color:#fff}.qr{margin-top:18px;padding:18px;background:#fff;color:#111;border-radius:18px;text-align:center;display:grid;place-items:center;gap:8px}.qr img{width:180px;height:180px;object-fit:contain}.qr small{color:#555}.success{display:grid;place-items:center;align-content:center;text-align:center}.success .brand{position:absolute;top:35px;font-size:22px;font-weight:900}.check{width:120px;height:120px;border-radius:50%;display:grid;place-items:center;background:#183c28;color:#6ee7a0;font-size:70px;border:2px solid #3d9a64}.success h1{margin:28px 0 5px}.success p{font-size:24px;color:#c8d2cc}.success button{margin-top:30px;border:0;border-radius:12px;padding:14px 22px;background:#d7b45b;color:#111;font-weight:900}@media(max-width:850px){.body{grid-template-columns:1fr}.item{grid-template-columns:58px 1fr auto}.item img,.emoji{width:52px;height:52px}.screen{padding:14px}.items,aside{padding:15px;border-radius:18px}}`
