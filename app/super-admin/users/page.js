"use client"

import { useEffect, useState } from "react"
import { supabaseCloud } from "@/lib/supabaseCloud"

export default function SuperAdminUsersPage() {
  const [restaurants, setRestaurants] = useState([])
  const [users, setUsers] = useState([])
  const [usersLoading, setUsersLoading] = useState(false)
  const [usersError, setUsersError] = useState("")
  const [userSearch, setUserSearch] = useState("")
  const [passwordTarget, setPasswordTarget] = useState(null)
  const [newUserPassword, setNewUserPassword] = useState("")
  const [userActionLoading, setUserActionLoading] = useState(false)
  const [form, setForm] = useState({
    restaurant_id: "",
    role: "admin",
    name: "",
    email: "",
    phone: "",
    username: "",
    password: "",
    confirmPassword: ""
  })
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showPassword, setShowPassword] = useState(false)
  const [created, setCreated] = useState(null)
  const [payment, setPayment] = useState({
    plugin_enabled: false,
    merchant_name: "",
    upi_id: "",
    merchant_reference: "",
    active: false,
    auto_payment_detection: false,
    voice_enabled: true,
    voice_language: "hi-IN",
    voice_audio_url: "",
    voice_audio_path: "",
    voice_audio_name: "",
    manual_qr_image_url: "",
    manual_qr_label: "Restaurant QR"
  })
  const [paymentLoading, setPaymentLoading] = useState(false)
  const [paymentSaving, setPaymentSaving] = useState(false)

  useEffect(() => {
    loadRestaurants()
  }, [])

  useEffect(() => {
    if (form.restaurant_id) loadPaymentAccount(form.restaurant_id)
  }, [form.restaurant_id])

  async function loadRestaurants() {
    try {
      setLoading(true)

      const {
        data: { session }
      } = await supabaseCloud.auth.getSession()

      if (!session?.access_token) {
        alert("Login session expired. Please login again.")
        return
      }

      const response = await fetch("/api/super-admin/users?type=restaurants", {
        headers: {
          Authorization: `Bearer ${session.access_token}`
        }
      })

      const result = await response.json()

      if (!response.ok || !result.success) {
        throw new Error(result.error || "Unable to load restaurants")
      }

      setRestaurants(result.restaurants || [])
      await loadUsers(session.access_token)

      if (!form.restaurant_id && result.restaurants?.length) {
        setForm(prev => ({
          ...prev,
          restaurant_id: result.restaurants[0].id
        }))
      }
    } catch (error) {
      console.error(error)
      alert(error.message || "Unable to load restaurants")
    } finally {
      setLoading(false)
    }
  }

  async function loadUsers(accessToken) {
    try {
      setUsersError("")
      setUsersLoading(true)
      let token = accessToken
      if (!token) { const { data: { session } } = await supabaseCloud.auth.getSession(); token = session?.access_token }
      if (!token) throw new Error("Login session expired")
      const response = await fetch("/api/super-admin/users?type=users", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to load users")
      setUsers(result.users || [])
    } catch (error) { console.error("LOAD SUPER ADMIN USERS ERROR:", error); setUsersError(error.message || "Unable to load users"); setUsers([]) }
    finally { setUsersLoading(false) }
  }

  async function changeUserPassword() {
    if (!passwordTarget || newUserPassword.length < 8) return alert("Password must be at least 8 characters")
    try {
      setUserActionLoading(true)
      const { data: { session } } = await supabaseCloud.auth.getSession()
      if (!session?.access_token) throw new Error("Login session expired")
      const response = await fetch("/api/super-admin/users", { method:"PATCH", headers:{ "Content-Type":"application/json", Authorization:`Bearer ${session.access_token}` }, body:JSON.stringify({ user_id:passwordTarget.id, password:newUserPassword }) })
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to update password")
      alert("Password updated successfully"); setPasswordTarget(null); setNewUserPassword("")
    } catch (error) { alert(error.message || "Unable to update password") }
    finally { setUserActionLoading(false) }
  }

  async function deleteUserAccount(target) {
    if (!window.confirm(`Permanently delete ${target.display_name || target.email || target.phone || "this user"}? This cannot be undone.`)) return
    try {
      setUserActionLoading(true)
      const { data: { session } } = await supabaseCloud.auth.getSession()
      if (!session?.access_token) throw new Error("Login session expired")
      const response = await fetch(`/api/super-admin/users?user_id=${encodeURIComponent(target.id)}`, { method:"DELETE", headers:{ Authorization:`Bearer ${session.access_token}` } })
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to delete user")
      setUsers(prev=>prev.filter(user=>user.id!==target.id)); alert("User deleted successfully")
    } catch (error) { alert(error.message || "Unable to delete user") }
    finally { setUserActionLoading(false) }
  }

  async function loadPaymentAccount(restaurantId) {
    try {
      setPaymentLoading(true)
      const { data: { session } } = await supabaseCloud.auth.getSession()
      if (!session?.access_token) return

      const response = await fetch(
        `/api/super-admin/payment-account?restaurant_id=${encodeURIComponent(restaurantId)}`,
        { headers: { Authorization: `Bearer ${session.access_token}` } }
      )
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to load payment settings")

      const a = result.account || {}
      setPayment({
        plugin_enabled: result.plugin_enabled === true,
        merchant_name: a.merchant_name || "",
        upi_id: a.upi_id || "",
        merchant_reference: a.merchant_reference || "",
        active: a.active === true,
        auto_payment_detection: a.auto_payment_detection === true,
        voice_enabled: a.voice_enabled !== false,
        voice_language: a.voice_language || "hi-IN",
        voice_audio_url: a.voice_audio_url || "",
        voice_audio_path: a.voice_audio_path || "",
        voice_audio_name: a.voice_audio_name || "",
        manual_qr_image_url: a.manual_qr_image_url || "",
        manual_qr_label: a.manual_qr_label || "Restaurant QR"
      })
    } catch (error) {
      console.error("LOAD PAYMENT ACCOUNT ERROR:", error)
    } finally {
      setPaymentLoading(false)
    }
  }

  async function uploadPaymentQr(file) {
    if (!file || !form.restaurant_id) return
    try {
      const { data: { session } } = await supabaseCloud.auth.getSession()
      if (!session?.access_token) throw new Error("Login session expired")
      const body = new FormData(); body.append("file", file); body.append("restaurant_id", form.restaurant_id)
      const response = await fetch("/api/payment-qr/upload", { method:"POST", headers:{ Authorization:`Bearer ${session.access_token}` }, body })
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to upload QR")
      setPayment(prev => ({ ...prev, manual_qr_image_url: result.url }))
    } catch (error) { alert(error.message || "Unable to upload QR") }
  }

  async function savePaymentAccount() {
    if (!form.restaurant_id) {
      alert("Select restaurant first")
      return
    }

    if (!payment.plugin_enabled) {
      alert("First activate Merchant Payments & Voice from Super Admin → Plugins.")
      return
    }

    if (payment.upi_id.trim() && !/^[^\s@]+@[^\s@]+$/.test(payment.upi_id.trim())) {
      alert("Enter a valid Merchant UPI ID, for example restaurant@upi")
      return
    }

    try {
      setPaymentSaving(true)
      const { data: { session } } = await supabaseCloud.auth.getSession()
      if (!session?.access_token) throw new Error("Login session expired. Please login again.")

      const response = await fetch("/api/super-admin/payment-account", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          restaurant_id: form.restaurant_id,
          merchant_name: payment.merchant_name.trim(),
          upi_id: payment.upi_id.trim(),
          merchant_reference: payment.merchant_reference.trim(),
          active: payment.active,
          auto_payment_detection: payment.auto_payment_detection,
          voice_enabled: payment.voice_enabled,
          voice_language: payment.voice_language,
          voice_audio_url: payment.voice_audio_url,
          voice_audio_path: payment.voice_audio_path,
          voice_audio_name: payment.voice_audio_name,
          manual_qr_image_url: payment.manual_qr_image_url,
          manual_qr_label: payment.manual_qr_label
        })
      })

      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to save payment settings")

      alert("Merchant UPI settings saved successfully ✅")
      await loadPaymentAccount(form.restaurant_id)
    } catch (error) {
      alert(error.message || "Unable to save merchant payment settings")
    } finally {
      setPaymentSaving(false)
    }
  }

  function updateField(name, value) {
    setForm(prev => ({
      ...prev,
      [name]: value
    }))
  }

  function generatePassword() {
    const chars =
      "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%"

    let password = ""
    const array = new Uint32Array(14)
    crypto.getRandomValues(array)

    for (let i = 0; i < array.length; i++) {
      password += chars[array[i] % chars.length]
    }

    setForm(prev => ({
      ...prev,
      password,
      confirmPassword: password
    }))
    setShowPassword(true)
  }

  async function createUser() {
    setCreated(null)

    if (!form.restaurant_id) {
      alert("Select restaurant")
      return
    }

    if (!form.name.trim()) {
      alert("Enter name")
      return
    }

    if (!form.email.trim() && !form.phone.trim()) {
      alert("Enter at least one contact: phone number or email")
      return
    }

    if (!form.username.trim()) {
      alert("Enter a username for username-based login")
      return
    }

    if (form.password.length < 8) {
      alert("Password must be at least 8 characters")
      return
    }

    if (form.password !== form.confirmPassword) {
      alert("Passwords do not match")
      return
    }

    try {
      setSaving(true)

      const {
        data: { session }
      } = await supabaseCloud.auth.getSession()

      if (!session?.access_token) {
        throw new Error("Login session expired. Please login again.")
      }

      const response = await fetch("/api/super-admin/users", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          restaurant_id: form.restaurant_id,
          role: form.role,
          name: form.name.trim(),
          email: form.email.trim().toLowerCase(),
          phone: form.phone.trim(),
          username: form.username.trim(),
          password: form.password
        })
      })

      const result = await response.json()

      if (!response.ok || !result.success) {
        throw new Error(result.error || "Unable to create user")
      }

      setCreated({
        name: form.name.trim(),
        email: form.email.trim().toLowerCase(),
        phone: form.phone.trim(),
        username: form.username.trim(),
        password: form.password,
        role: form.role,
        restaurant: restaurants.find(r => r.id === form.restaurant_id)?.name || ""
      })

      setForm(prev => ({
        ...prev,
        name: "",
        email: "",
        phone: "",
        username: "",
        password: "",
        confirmPassword: ""
      }))

      alert(`${form.role === "admin" ? "Admin" : "Staff"} created successfully ✅`)
    } catch (error) {
      console.error("CREATE USER ERROR:", error)
      alert(error.message || "Unable to create user")
    } finally {
      setSaving(false)
    }
  }

  const styles = {
    page: {
      minHeight: "100vh",
      padding: "35px",
      background:
        "linear-gradient(135deg,var(--background) 0%,var(--surface-2) 50%,var(--surface) 100%)",
      color: "var(--text)",
      fontFamily: "Inter, Arial, sans-serif"
    },
    wrap: {
      maxWidth: "1050px",
      margin: "0 auto"
    },
    header: {
      padding: "30px",
      borderRadius: "28px",
      marginBottom: "25px",
      background:
        "linear-gradient(135deg,var(--surface),var(--surface-2))",
      border: "1px solid rgba(var(--primary-rgb),.25)",
      boxShadow: "0 25px 60px rgba(0,0,0,.4)"
    },
    eyebrow: {
      color: "var(--primary)",
      letterSpacing: "2px",
      fontSize: "13px",
      fontWeight: "800"
    },
    title: {
      margin: "10px 0 8px",
      color: "var(--primary)",
      fontSize: "42px"
    },
    card: {
      padding: "30px",
      borderRadius: "25px",
      background: "rgba(var(--surface-2-rgb),.9)",
      border: "1px solid rgba(var(--primary-rgb),.2)",
      boxShadow: "0 20px 50px rgba(0,0,0,.3)"
    },
    grid: {
      display: "grid",
      gridTemplateColumns: "repeat(2,minmax(0,1fr))",
      gap: "18px"
    },
    label: {
      display: "block",
      marginBottom: "8px",
      color: "var(--muted)",
      fontSize: "13px",
      fontWeight: "700"
    },
    input: {
      width: "100%",
      boxSizing: "border-box",
      padding: "14px 15px",
      borderRadius: "12px",
      border: "1px solid rgba(var(--muted-rgb),.25)",
      background: "var(--background)",
      color: "var(--text)",
      outline: "none",
      fontSize: "15px"
    },
    full: {
      gridColumn: "1 / -1"
    },
    button: {
      width: "100%",
      marginTop: "22px",
      padding: "16px",
      border: "none",
      borderRadius: "14px",
      background: "linear-gradient(90deg,var(--primary),var(--warning))",
      color: "var(--surface)",
      fontWeight: "900",
      fontSize: "16px",
      cursor: "pointer"
    },
    result: {
      marginTop: "25px",
      padding: "22px",
      borderRadius: "18px",
      background: "rgba(var(--success-rgb),.08)",
      border: "1px solid rgba(var(--success-rgb),.35)"
    }
  }

  return (
    <main style={styles.page} className="super-admin-users-page">
      <style jsx global>{`
.super-admin-users-page .users-mobile-list{display:none}
.super-admin-users-page .user-mobile-card{border:1px solid rgba(var(--primary-rgb),.22);border-radius:16px;padding:15px;margin-bottom:12px;background:var(--background);min-width:0}
.super-admin-users-page .user-mobile-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.super-admin-users-page .user-mobile-head b{display:block;font-size:15px;overflow-wrap:anywhere}
.super-admin-users-page .user-mobile-head small,.super-admin-users-page .user-mobile-details small{display:block;color:var(--muted);font-size:11px;margin-top:4px}
.super-admin-users-page .user-mobile-status{font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--primary);border:1px solid rgba(var(--primary-rgb),.3);border-radius:20px;padding:5px 8px}
.super-admin-users-page .user-mobile-details{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin-top:14px}
.super-admin-users-page .user-mobile-details strong{display:block;font-size:13px;font-weight:600;overflow-wrap:anywhere;word-break:break-word;margin-top:3px}
.super-admin-users-page .user-mobile-actions{display:flex;gap:8px;margin-top:15px;flex-wrap:wrap}
.super-admin-users-page .user-mobile-actions button{flex:1;min-width:110px;padding:10px;border-radius:10px;border:1px solid rgba(var(--primary-rgb),.35);background:transparent;color:var(--primary);font-weight:700}
.super-admin-users-page .user-mobile-actions button:last-child{border-color:rgba(239,68,68,.35);color:var(--danger)}
@media(max-width:640px){
.super-admin-users-page{padding:16px!important}
.super-admin-users-page section{padding:20px!important;border-radius:20px!important}
.super-admin-users-page h1{font-size:29px!important;line-height:1.15!important}
.super-admin-users-page h2{font-size:23px!important;line-height:1.2!important}
.super-admin-users-page .users-table-wrap{display:none!important}
.super-admin-users-page .users-mobile-list{display:block!important}
.super-admin-users-page input,.super-admin-users-page select{max-width:100%}
}
`}</style>
      <div style={styles.wrap}>
        <section style={styles.header}>
          <div style={styles.eyebrow}>PREMIUM CONTROL CENTER</div>
          <h1 style={styles.title}>👤 Admin & Staff Manager</h1>
          <p style={{ color: "var(--muted)", margin: 0 }}>
            Create restaurant Admin and Staff login accounts.
          </p>
        </section>

        <section style={{ ...styles.card, marginBottom:24 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:12, flexWrap:"wrap" }}>
            <div><div style={styles.eyebrow}>ACCOUNT DIRECTORY</div><h2 style={{ margin:"8px 0 4px", color:"var(--text)" }}>All Restaurant Users</h2><p style={{ margin:0, color:"var(--muted)", fontSize:13 }}>Manage Admin and Staff access, passwords and accounts.</p></div>
            <button type="button" onClick={()=>loadUsers()} disabled={usersLoading} style={{ ...styles.button, width:"auto", margin:0, padding:"11px 16px", fontSize:13 }}>{usersLoading ? "Refreshing..." : "↻ Refresh"}</button>
          </div>
          <input value={userSearch} onChange={e=>setUserSearch(e.target.value)} placeholder="Search users, phone, username or restaurant" style={{ ...styles.input, marginTop:18 }} />
          <div className="users-table-wrap" style={{ overflowX:"auto", marginTop:14 }}><table style={{ width:"100%", borderCollapse:"collapse", minWidth:680, fontSize:13 }}>
            <thead><tr>{["User","Login details","Restaurant","Role","Actions"].map(label=><th key={label} style={{ textAlign:"left", padding:12, color:"var(--primary)", borderBottom:"1px solid rgba(var(--primary-rgb),.25)" }}>{label}</th>)}</tr></thead>
            <tbody>{users.filter(u=>[u.display_name,u.email,u.phone,u.username,u.restaurants?.name,u.role].filter(Boolean).join(" ").toLowerCase().includes(userSearch.toLowerCase())).map(u=><tr key={u.id}>
              <td style={{ padding:12, borderBottom:"1px solid rgba(var(--muted-rgb),.13)" }}><b>{u.display_name || "Unnamed user"}</b><div style={{ color:"var(--muted)", fontSize:11 }}>{u.id.slice(0,8)}…</div></td>
              <td style={{ padding:12, borderBottom:"1px solid rgba(var(--muted-rgb),.13)" }}><div>{u.email || "No email"}</div><div style={{ color:"var(--muted)" }}>{u.phone || "No phone"}</div><div style={{ color:"var(--muted)" }}>@{u.username || "No username"}</div></td>
              <td style={{ padding:12, borderBottom:"1px solid rgba(var(--muted-rgb),.13)" }}>{u.restaurants?.name || "—"}</td><td style={{ padding:12, borderBottom:"1px solid rgba(var(--muted-rgb),.13)" }}>{u.role}</td>
              <td style={{ padding:12, borderBottom:"1px solid rgba(var(--muted-rgb),.13)", whiteSpace:"nowrap" }}><button type="button" disabled={userActionLoading} onClick={()=>{setPasswordTarget(u);setNewUserPassword("")}} style={{ padding:"8px 10px", borderRadius:9, border:"1px solid rgba(var(--primary-rgb),.35)", background:"transparent", color:"var(--primary)", cursor:"pointer", marginRight:6 }}>Change password</button><button type="button" disabled={userActionLoading} onClick={()=>deleteUserAccount(u)} style={{ padding:"8px 10px", borderRadius:9, border:"1px solid rgba(239,68,68,.35)", background:"rgba(239,68,68,.08)", color:"var(--danger)", cursor:"pointer" }}>Delete</button></td>
            </tr>)}
            {usersLoading && <tr><td colSpan={5} style={{ padding:18, textAlign:"center", color:"var(--muted)" }}>Loading user accounts…</td></tr>}
            {!usersLoading && usersError && <tr><td colSpan={5} style={{ padding:18, textAlign:"center", color:"var(--danger)" }}>Unable to load users: {usersError} <button type="button" onClick={()=>loadUsers()} style={{ marginLeft:8, padding:"7px 12px", borderRadius:8, border:"1px solid currentColor", background:"transparent", color:"inherit" }}>Retry</button></td></tr>}
            {!usersLoading && !usersError && users.length===0 && <tr><td colSpan={5} style={{ padding:18, textAlign:"center", color:"var(--muted)" }}>No Admin or Staff accounts found.</td></tr>}
          </tbody></table></div>
          <div className="users-mobile-list">
            {users.filter(u=>[u.display_name,u.email,u.phone,u.username,u.restaurants?.name,u.role].filter(Boolean).join(" ").toLowerCase().includes(userSearch.toLowerCase())).map(u=><article className="user-mobile-card" key={u.id}>
              <div className="user-mobile-head"><div><b>{u.display_name || "Unnamed user"}</b><small>{u.restaurants?.name || "No restaurant"}</small></div><span className="user-mobile-status">{u.role}</span></div>
              <div className="user-mobile-details">
                <div><small>Username</small><strong>{u.username ? "@"+u.username : "—"}</strong></div>
                <div><small>Email</small><strong>{u.email || "—"}</strong></div>
                <div><small>Phone</small><strong>{u.phone || "—"}</strong></div>
              </div>
              <div className="user-mobile-actions"><button type="button" disabled={userActionLoading} onClick={()=>{setPasswordTarget(u);setNewUserPassword("")}}>Change password</button><button type="button" disabled={userActionLoading} onClick={()=>deleteUserAccount(u)}>Delete</button></div>
            </article>)}
            {!usersLoading && !usersError && users.length===0 && <div className="user-mobile-empty">No Admin or Staff accounts found.</div>}
          </div>
          {passwordTarget && <div style={{ marginTop:18, padding:18, borderRadius:14, border:"1px solid rgba(var(--primary-rgb),.3)", background:"var(--background)" }}>
            <b>Change password — {passwordTarget.display_name || passwordTarget.email || passwordTarget.phone}</b>
            <input type="password" value={newUserPassword} onChange={e=>setNewUserPassword(e.target.value)} placeholder="New password (minimum 8 characters)" autoComplete="new-password" style={{ ...styles.input, marginTop:12 }} />
            <div style={{ display:"flex", gap:10, marginTop:12 }}><button type="button" disabled={userActionLoading} onClick={changeUserPassword} style={{ ...styles.button, width:"auto", margin:0, padding:"11px 16px", fontSize:13 }}>{userActionLoading ? "Saving..." : "Save password"}</button><button type="button" onClick={()=>{setPasswordTarget(null);setNewUserPassword("")}} style={{ ...styles.button, width:"auto", margin:0, padding:"11px 16px", fontSize:13, background:"transparent", color:"var(--text)", border:"1px solid rgba(var(--muted-rgb),.25)" }}>Cancel</button></div>
          </div>}
        </section>

        <section style={styles.card}>
          <div style={styles.grid}>
            <div style={styles.full}>
              <label style={styles.label}>Restaurant</label>
              <select
                value={form.restaurant_id}
                onChange={e => updateField("restaurant_id", e.target.value)}
                style={styles.input}
                disabled={loading}
              >
                <option value="">
                  {loading ? "Loading restaurants..." : "Select Restaurant"}
                </option>
                {restaurants.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={styles.label}>Account Type</label>
              <select
                value={form.role}
                onChange={e => updateField("role", e.target.value)}
                style={styles.input}
              >
                <option value="admin">Admin</option>
                <option value="staff">Staff</option>
              </select>
            </div>

            <div>
              <label style={styles.label}>Name</label>
              <input
                value={form.name}
                onChange={e => updateField("name", e.target.value)}
                placeholder="Admin / Staff name"
                style={styles.input}
              />
            </div>

            <div style={styles.full}>
              <label style={styles.label}>Email (optional)</label>
              <input
                type="email"
                value={form.email}
                onChange={e => updateField("email", e.target.value)}
                placeholder="admin@restaurant.com (optional)"
                style={styles.input}
                autoComplete="off"
              />
            </div>
            <div>
              <label style={styles.label}>Phone Number (optional login)</label>
              <input type="tel" value={form.phone} onChange={e => updateField("phone", e.target.value)} placeholder="+91 98765 43210" style={styles.input} autoComplete="tel" />
            </div>
            <div>
              <label style={styles.label}>Username (required for login)</label>
              <input value={form.username} onChange={e => updateField("username", e.target.value)} placeholder="restaurantadmin" style={styles.input} autoComplete="username" />
            </div>

            <div>
              <label style={styles.label}>Password</label>
              <input
                type={showPassword ? "text" : "password"}
                value={form.password}
                onChange={e => updateField("password", e.target.value)}
                placeholder="Minimum 8 characters"
                style={styles.input}
                autoComplete="new-password"
              />
            </div>

            <div>
              <label style={styles.label}>Confirm Password</label>
              <input
                type={showPassword ? "text" : "password"}
                value={form.confirmPassword}
                onChange={e =>
                  updateField("confirmPassword", e.target.value)
                }
                placeholder="Confirm password"
                style={styles.input}
                autoComplete="new-password"
              />
            </div>

            <div style={styles.full}>
              <button
                type="button"
                onClick={generatePassword}
                style={{
                  ...styles.button,
                  marginTop: 0,
                  background: "transparent",
                  color: "var(--primary)",
                  border: "1px solid rgba(var(--primary-rgb),.35)"
                }}
              >
                🔐 Generate Strong Password
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={createUser}
            disabled={saving}
            style={{
              ...styles.button,
              opacity: saving ? 0.6 : 1,
              cursor: saving ? "not-allowed" : "pointer"
            }}
          >
            {saving
              ? "Creating..."
              : `Create ${form.role === "admin" ? "Admin" : "Staff"}`}
          </button>

          {created && (
            <div style={styles.result}>
              <h3 style={{ marginTop: 0, color: "var(--success)" }}>
                ✅ Account Created
              </h3>
              <p><b>Restaurant:</b> {created.restaurant}</p>
              <p><b>Role:</b> {created.role}</p>
              <p><b>Name:</b> {created.name}</p>
              <p><b>Login ID:</b> {created.phone || created.email}</p>
              {created.username && <p><b>Username:</b> {created.username}</p>}
              <p><b>Password:</b> {created.password}</p>
              <p style={{ color: "var(--muted)", fontSize: 13 }}>
                Save these credentials securely and give them only to the
                restaurant user.
              </p>
            </div>
          )}

          <section style={{
            marginTop: 28,
            padding: 24,
            borderRadius: 22,
            background: "rgba(var(--surface-2-rgb),.92)",
            border: "1px solid rgba(var(--primary-rgb),.22)",
            boxShadow: "0 18px 45px rgba(0,0,0,.22)"
          }}>
            <div style={{display:"flex",justifyContent:"space-between",gap:16,alignItems:"center",flexWrap:"wrap"}}>
              <div>
                <div style={{...styles.eyebrow, color:"var(--primary)"}}>MERCHANT PAYMENTS</div>
                <h2 style={{margin:"8px 0 5px",color:"var(--text)"}}>💳 Merchant UPI Account</h2>
                <p style={{margin:0,color:"var(--muted)",fontSize:13}}>
                  Connect the selected restaurant's UPI ID from Super Admin.
                </p>
              </div>
              <span style={{
                padding:"8px 12px",
                borderRadius:999,
                fontSize:12,
                fontWeight:800,
                background:payment.plugin_enabled ? "rgba(34,197,94,.12)" : "rgba(239,68,68,.12)",
                color:payment.plugin_enabled ? "var(--success)" : "var(--danger)",
                border:`1px solid ${payment.plugin_enabled ? "rgba(34,197,94,.25)" : "rgba(239,68,68,.25)"}`
              }}>
                {payment.plugin_enabled ? "PLUGIN ACTIVE" : "PLUGIN OFF"}
              </span>
            </div>

            {!payment.plugin_enabled && (
              <div style={{
                marginTop:16,
                padding:14,
                borderRadius:12,
                background:"rgba(245,158,11,.08)",
                border:"1px solid rgba(245,158,11,.25)",
                color:"var(--warning)",
                fontSize:13
              }}>
                Activate <b>Merchant Payments & Voice</b> for this restaurant from
                <b> Super Admin → Plugins</b> first.
              </div>
            )}

            <div style={{...styles.grid, marginTop:18}}>
              <div>
                <label style={styles.label}>Merchant / Restaurant Name</label>
                <input
                  value={payment.merchant_name}
                  onChange={e=>setPayment({...payment,merchant_name:e.target.value})}
                  placeholder="Restaurant name"
                  style={styles.input}
                  disabled={paymentLoading}
                />
              </div>

              <div>
                <label style={styles.label}>Merchant UPI ID</label>
                <input
                  value={payment.upi_id}
                  onChange={e=>setPayment({...payment,upi_id:e.target.value})}
                  placeholder="restaurant@upi"
                  style={styles.input}
                  disabled={paymentLoading}
                  autoComplete="off"
                />
              </div>

              <div>
                <label style={styles.label}>Merchant Reference</label>
                <input
                  value={payment.merchant_reference}
                  onChange={e=>setPayment({...payment,merchant_reference:e.target.value})}
                  placeholder="Optional reference"
                  style={styles.input}
                  disabled={paymentLoading}
                />
              </div>

              <div>
                <label style={styles.label}>Manual Payment QR Label</label>
                <input value={payment.manual_qr_label} onChange={e=>setPayment({...payment,manual_qr_label:e.target.value})} placeholder="Restaurant QR" style={styles.input} disabled={paymentLoading}/>
              </div>

              <div>
                <label style={styles.label}>Manual Payment QR Image</label>
                <input value={payment.manual_qr_image_url} onChange={e=>setPayment({...payment,manual_qr_image_url:e.target.value})} placeholder="QR image URL (any provider)" style={styles.input} disabled={paymentLoading}/>
                <input type="file" accept="image/*" onChange={e=>uploadPaymentQr(e.target.files?.[0])} disabled={!payment.plugin_enabled || paymentLoading} style={{...styles.input,marginTop:8}}/>
                {payment.manual_qr_image_url && <img src={payment.manual_qr_image_url} alt="Manual payment QR" style={{marginTop:8,width:130,height:130,objectFit:"contain",background:"#fff",padding:6,borderRadius:10}}/>}
              </div>

              <div style={{display:"flex",alignItems:"center",gap:12,paddingTop:25}}>
                <input
                  type="checkbox"
                  checked={payment.active}
                  onChange={e=>setPayment({...payment,active:e.target.checked})}
                  disabled={!payment.plugin_enabled || paymentLoading}
                  style={{width:18,height:18}}
                />
                <label style={{...styles.label,margin:0}}>Merchant account active</label>
              </div>

              <div style={{display:"flex",alignItems:"center",gap:12}}>
                <input
                  type="checkbox"
                  checked={payment.auto_payment_detection}
                  onChange={e=>setPayment({...payment,auto_payment_detection:e.target.checked})}
                  disabled={!payment.plugin_enabled || paymentLoading}
                  style={{width:18,height:18}}
                />
                <label style={{...styles.label,margin:0}}>Auto payment detection</label>
              </div>

              <div style={{display:"flex",alignItems:"center",gap:12}}>
                <input
                  type="checkbox"
                  checked={payment.voice_enabled}
                  onChange={e=>setPayment({...payment,voice_enabled:e.target.checked})}
                  disabled={!payment.plugin_enabled || paymentLoading}
                  style={{width:18,height:18}}
                />
                <label style={{...styles.label,margin:0}}>Voice payment announcement</label>
              </div>

              <div>
                <label style={styles.label}>Voice Language</label>
                <select
                  value={payment.voice_language}
                  onChange={e=>setPayment({...payment,voice_language:e.target.value})}
                  style={styles.input}
                  disabled={!payment.plugin_enabled || paymentLoading}
                >
                  <option value="hi-IN">Hindi</option>
                  <option value="en-IN">English (India)</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={savePaymentAccount}
              disabled={!payment.plugin_enabled || paymentSaving || paymentLoading}
              style={{
                ...styles.button,
                opacity:(!payment.plugin_enabled || paymentSaving || paymentLoading) ? .55 : 1,
                cursor:(!payment.plugin_enabled || paymentSaving || paymentLoading) ? "not-allowed" : "pointer"
              }}
            >
              {paymentSaving ? "Saving Merchant Payment..." : "💾 Save Merchant Payment Settings"}
            </button>
          </section>
        </section>
      </div>
    </main>
  )
}
