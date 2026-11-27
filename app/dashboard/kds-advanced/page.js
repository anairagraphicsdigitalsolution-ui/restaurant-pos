'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

export default function AdvancedKDS() {
  const [tickets, setTickets] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const requestInFlight = useRef(false)

  const load = useCallback(async () => {
    if (requestInFlight.current) return
    requestInFlight.current = true
    try {
      setError('')
      const response = await fetch('/api/kds/advanced', { cache: 'no-store' })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Failed to load kitchen queue')
      setTickets(payload.tickets || [])
    } catch (loadError) {
      setError(loadError?.message || 'Unable to load kitchen queue')
    } finally {
      requestInFlight.current = false
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, 10000)
    const onVisibility = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVisibility)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility) }
  }, [load])

  const update = async (ticket, status) => {
    try {
      setBusy(ticket.id)
      const response = await fetch('/api/kds/advanced', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket_id: ticket.id, status }) })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Update failed')
      await load()
    } catch (updateError) {
      setError(updateError?.message || 'Unable to update ticket')
    } finally {
      setBusy('')
    }
  }

  const counts = useMemo(() => Object.fromEntries(['new', 'accepted', 'preparing', 'ready'].map(status => [status, tickets.filter(ticket => ticket.status === status).length])), [tickets])
  return <main className="kds-advanced-page"><div className="kds-head"><div><h1>Advanced KDS</h1><p>Live kitchen queue, stations, priorities and SLA tracking.</p></div><button onClick={load} disabled={loading}>Refresh</button></div>{error && <div className="kds-error">{error}</div>}{loading ? <div>Loading kitchen queue…</div> : <><div className="kds-summary">{Object.entries(counts).map(([key, value]) => <div key={key}><b>{value}</b><span>{key}</span></div>)}</div><div className="kds-board">{['new', 'accepted', 'preparing', 'ready'].map(status => <section key={status} className="kds-column"><h2>{status.toUpperCase()} <small>{counts[status]}</small></h2>{tickets.filter(ticket => ticket.status === status).map(ticket => <article className="kds-ticket" key={ticket.id}><div className="kds-ticket-top"><strong>#{ticket.order_number || ticket.order_id?.slice(0, 8)}</strong><span>{ticket.priority}</span></div><h3>{ticket.item_name}</h3><p>Qty {ticket.quantity} · {ticket.station_name || 'Unassigned station'}</p>{ticket.cooking_request && <p>{ticket.cooking_request}</p>}<small>{ticket.sla_due_at ? `SLA ${new Date(ticket.sla_due_at).toLocaleTimeString()}` : ''}</small><div className="kds-actions">{status === 'new' && <button disabled={busy === ticket.id} onClick={() => update(ticket, 'accepted')}>Accept</button>}{status === 'accepted' && <button disabled={busy === ticket.id} onClick={() => update(ticket, 'preparing')}>Start</button>}{status === 'preparing' && <button disabled={busy === ticket.id} onClick={() => update(ticket, 'ready')}>Ready</button>}{status === 'ready' && <button disabled={busy === ticket.id} onClick={() => update(ticket, 'served')}>Served</button>}</div></article>)}</section>)}</div></>}</main>
}
