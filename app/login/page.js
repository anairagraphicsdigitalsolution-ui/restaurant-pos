"use client"

import { useEffect, useState } from "react"
import { supabaseCloud } from "@/lib/supabaseCloud"
import { DEFAULT_THEME, applyTheme } from "@/components/ThemeProvider"

export default function Login() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [resetLoading, setResetLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")
  const [successMsg, setSuccessMsg] = useState("")
  const [showPassword, setShowPassword] = useState(false)

  useEffect(() => {
    applyTheme(DEFAULT_THEME)
    const reason = new URLSearchParams(window.location.search).get("reason")
    if (reason) setErrorMsg(`⚠️ ${reason}`)
  }, [])

  async function handleLogin() {
    if (!email.trim() || !password) {
      setErrorMsg("Enter your login ID and password")
      setSuccessMsg("")
      return
    }
    setLoading(true)
    setErrorMsg("")
    setSuccessMsg("")
    try {
      const identifier = email.trim()
      const compact = identifier.replace(/[\\s()-]/g, "")
      const isPhone = /^\\+?[1-9]\\d{7,14}$/.test(compact)

      if (!identifier.includes("@") && !isPhone) {
        const response = await fetch("/api/auth/username-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ identifier, password }),
        })
        const payload = await response.json().catch(() => ({}))
        if (!response.ok || !payload?.session?.access_token || !payload?.session?.refresh_token) {
          setErrorMsg(payload?.error || "Invalid login ID or password")
          return
        }
        const { data, error } = await supabaseCloud.auth.setSession(payload.session)
        if (error || !data?.user) setErrorMsg("❌ Invalid login ID or password")
        return
      }

      const authIdentifier = isPhone ? (compact.startsWith("+") ? compact : "+91" + compact) : identifier.toLowerCase()
      const { data, error } = await supabaseCloud.auth.signInWithPassword({
        ...(isPhone ? { phone: authIdentifier } : { email: authIdentifier }),
        password,
      })
      if (error || !data?.user) {
        setErrorMsg(error?.message?.toLowerCase().includes("email not confirmed")
          ? "❌ Please confirm your email before logging in."
          : "❌ Invalid login ID or password")
      }
    } catch (error) {
      console.error("LOGIN ERROR:", error)
      setErrorMsg("❌ Unable to login. Please try again.")
    } finally {
      setLoading(false)
    }
  }

  async function handleForgotPassword() {
    if (!email.trim()) {
      setErrorMsg("Please enter your registered email address first")
      setSuccessMsg("")
      return
    }
    const resetEmail = email.trim().toLowerCase()
    if (!resetEmail.includes("@")) {
      setErrorMsg("For password recovery, enter the registered email address. Username/phone recovery is not available yet.")
      setSuccessMsg("")
      return
    }
    setResetLoading(true)
    setErrorMsg("")
    setSuccessMsg("")
    try {
      const redirectUrl = `${window.location.origin}/reset-password`
      const { error } = await supabaseCloud.auth.resetPasswordForEmail(resetEmail, { redirectTo: redirectUrl })
      if (error) setErrorMsg(`❌ ${error.message}`)
      else setSuccessMsg("✅ Password reset link has been sent to your email.")
    } catch (error) {
      console.error("FORGOT PASSWORD ERROR:", error)
      setErrorMsg("❌ Unable to send password reset email.")
    } finally {
      setResetLoading(false)
    }
  }

  return (
    <main className="anaira-login">
      <div className="login-ambient ambient-one" />
      <div className="login-ambient ambient-two" />
      <div className="login-layout">
        <section className="login-showcase" aria-label="Anaira platform">
          <div className="showcase-top"><span className="live-dot" /> ANAIRA BUSINESS PLATFORM</div>
          <div className="orbit-stage" aria-hidden="true">
            <div className="orbit orbit-a" /><div className="orbit orbit-b" /><div className="orbit orbit-c" />
            <div className="orbit-core">
              <img src="/Logo.png" alt="" />
            </div>
            <span className="orbit-node node-a" /><span className="orbit-node node-b" /><span className="orbit-node node-c" />
            <div className="floating-chip chip-one">✦ &nbsp; BUSINESS</div>
            <div className="floating-chip chip-two">◈ &nbsp; CONTROL</div>
          </div>
          <div className="showcase-copy">
            <p className="eyebrow">ONE PLATFORM. MANY POSSIBILITIES.</p>
            <h1>Run your business<br /><em>with clarity.</em></h1>
            <p>One secure workspace for your team, operations and growth.</p>
          </div>
          <div className="showcase-foot"><span>SECURE ACCESS</span><span>•</span><span>BUILT FOR BUSINESS</span></div>
        </section>

        <section className="login-card">
          <div className="card-highlight" />
          <div className="login-brand">
            <div className="brand-mark"><img src="/Logo.png" alt="Anaira Graphics logo" /></div>
            <div><div className="brand-name">Anaira Graphics</div><div className="brand-sub">DIGITAL SOLUTION</div></div>
          </div>

          <div className="login-heading">
            <span className="eyebrow">WELCOME BACK</span>
            <h2>Sign in to continue</h2>
            <p>Access your business dashboard securely.</p>
          </div>

          {errorMsg && <p className="login-alert alert-error" role="alert">{errorMsg}</p>}
          {successMsg && <p className="login-alert alert-success" role="status">{successMsg}</p>}

          <form className="login-form" onSubmit={(e) => { e.preventDefault(); handleLogin() }}>
            <label className="login-field">
              <span>Login ID</span>
              <input type="text" placeholder="Email, phone, username or user ID" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
            </label>
            <label className="login-field">
              <span>Password</span>
              <div className="login-password">
                <input type={showPassword ? "text" : "password"} placeholder="Enter your password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
                <button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? "HIDE" : "SHOW"}</button>
              </div>
            </label>
            <div className="login-forgot">
              <button type="button" onClick={handleForgotPassword} disabled={resetLoading}>{resetLoading ? "Sending reset link..." : "Forgot password?"}</button>
            </div>
            <button className="login-submit" type="submit" disabled={loading}>
              <span>{loading ? "Signing in..." : "Sign in"}</span><span className="submit-arrow">↗</span>
            </button>
          </form>

          <div className="login-security"><span className="security-icon">⌑</span><span><strong>Secure authentication</strong><small>Your connection is protected</small></span><span className="security-check">✓</span></div>
          <div className="login-footer">© {new Date().getFullYear()} Anaira Graphics &amp; Digital Solution</div>
        </section>
      </div>

      <style jsx>{`
        .anaira-login{min-height:100vh;min-height:100dvh;position:relative;isolation:isolate;overflow:hidden;display:grid;place-items:center;padding:34px 22px;background:radial-gradient(ellipse at 18% 12%,rgba(37,65,77,.34),transparent 38%),radial-gradient(ellipse at 85% 82%,rgba(143,95,22,.13),transparent 35%),#080c17;color:#f7f4ec;font-family:inherit}
        .anaira-login:before{content:"";position:absolute;inset:0;z-index:-1;opacity:.2;background-image:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);background-size:48px 48px;mask-image:linear-gradient(to bottom,black,transparent 90%)}
        .login-ambient{position:absolute;z-index:-1;border-radius:50%;filter:blur(90px);pointer-events:none}.ambient-one{width:360px;height:360px;top:-180px;left:-120px;background:rgba(34,120,112,.2)}.ambient-two{width:420px;height:420px;right:-180px;bottom:-230px;background:rgba(196,143,42,.16)}
        .login-layout{width:min(1080px,100%);display:grid;grid-template-columns:minmax(0,1.08fr) minmax(360px,.92fr);align-items:stretch;gap:24px;perspective:1600px}
        .login-showcase{position:relative;min-height:650px;padding:38px 42px 30px;border:1px solid rgba(224,179,77,.2);border-radius:30px;background:linear-gradient(145deg,rgba(25,35,48,.92),rgba(12,17,29,.94));box-shadow:inset 1px 1px 0 rgba(255,255,255,.07),0 35px 90px rgba(0,0,0,.38);overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;transform:rotateY(5deg);transform-origin:right center}
        .login-showcase:after{content:"";position:absolute;width:420px;height:420px;border:1px solid rgba(224,179,77,.08);border-radius:50%;right:-210px;top:90px;box-shadow:0 0 0 35px rgba(224,179,77,.018),0 0 0 70px rgba(224,179,77,.014);pointer-events:none}
        .showcase-top,.showcase-foot{display:flex;align-items:center;gap:10px;color:#c5b78f;font-size:10px;font-weight:800;letter-spacing:2px}.live-dot{width:7px;height:7px;border-radius:50%;background:#48d69a;box-shadow:0 0 12px #48d69a}
        .orbit-stage{height:310px;position:relative;display:grid;place-items:center;margin:8px 0}
        .orbit{position:absolute;border:1px solid rgba(229,183,76,.32);border-radius:50%;transform:rotate(-24deg)}.orbit-a{width:255px;height:255px;animation:spin 22s linear infinite}.orbit-b{width:205px;height:290px;transform:rotate(54deg);border-color:rgba(93,180,171,.28);animation:spin-rev 27s linear infinite}.orbit-c{width:300px;height:150px;transform:rotate(28deg);border-color:rgba(229,183,76,.2)}
        .orbit-core{width:128px;height:128px;border-radius:34px;display:grid;place-items:center;background:linear-gradient(145deg,#34404a,#111827 62%,#26202a);border:1px solid rgba(244,201,105,.65);box-shadow:inset 5px 5px 14px rgba(255,255,255,.12),inset -8px -8px 18px rgba(0,0,0,.65),0 24px 55px rgba(0,0,0,.6),0 0 38px rgba(218,167,60,.18);transform:rotateX(12deg) rotateY(-14deg);animation:core-float 5s ease-in-out infinite}.orbit-core img{width:76px;height:76px;object-fit:contain;border-radius:18px}
        .orbit-node{position:absolute;width:11px;height:11px;border-radius:50%;background:#e8bd5e;box-shadow:0 0 18px rgba(232,189,94,.9)}.node-a{top:39px;left:calc(50% + 93px)}.node-b{bottom:48px;left:calc(50% - 135px);background:#6cc7b4;box-shadow:0 0 18px rgba(108,199,180,.8)}.node-c{right:calc(50% - 143px);bottom:77px;width:7px;height:7px}
        .floating-chip{position:absolute;padding:10px 13px;border-radius:12px;background:linear-gradient(145deg,rgba(40,52,62,.96),rgba(15,22,34,.96));border:1px solid rgba(226,184,91,.3);box-shadow:0 12px 28px rgba(0,0,0,.35);font-size:10px;letter-spacing:1.2px;color:#e9d7aa;font-weight:800}.chip-one{top:37px;right:7%}.chip-two{bottom:35px;left:5%}
        .showcase-copy{position:relative;z-index:1}.eyebrow{font-size:10px;letter-spacing:2.4px;font-weight:800;color:#dcb65e}.showcase-copy h1{font-size:clamp(38px,4.4vw,57px);line-height:1.05;letter-spacing:-2px;margin:14px 0;color:#fbf8f0}.showcase-copy h1 em{font-style:normal;color:#e5bd63}.showcase-copy>p:last-child{font-size:14px;line-height:1.8;color:#9ba9b8;max-width:360px}.showcase-foot{color:#758292;font-size:9px;letter-spacing:1.6px}
        .login-card{position:relative;align-self:center;padding:38px 36px 26px;border-radius:28px;border:1px solid rgba(231,187,87,.35);background:linear-gradient(145deg,rgba(34,39,53,.98),rgba(17,22,35,.98));box-shadow:inset 1px 1px 0 rgba(255,255,255,.09),inset -1px -1px 0 rgba(0,0,0,.5),0 35px 85px rgba(0,0,0,.55),0 0 0 7px rgba(224,179,77,.025);transform:rotateY(-3deg) translateZ(18px);overflow:hidden}
        .card-highlight{position:absolute;top:0;left:12%;right:12%;height:1px;background:linear-gradient(90deg,transparent,#f0cf83,transparent);box-shadow:0 0 20px rgba(240,207,131,.6)}
        .login-brand{display:flex;align-items:center;gap:13px;margin-bottom:38px}.brand-mark{width:54px;height:54px;border-radius:17px;padding:5px;display:grid;place-items:center;background:linear-gradient(145deg,#f1d48b,#a77a2d);box-shadow:5px 7px 15px rgba(0,0,0,.3),inset 1px 1px 2px rgba(255,255,255,.7)}.brand-mark img{width:100%;height:100%;object-fit:contain;border-radius:12px;background:#101827}.brand-name{font-size:19px;font-weight:850;letter-spacing:.2px;color:#fff9ec}.brand-sub{font-size:9px;letter-spacing:2.5px;color:#d6b66d;margin-top:4px;font-weight:800}
        .login-heading h2{font-size:29px;letter-spacing:-.8px;margin:9px 0 7px;color:#fffaf1}.login-heading p{margin:0 0 25px;color:#a5afbd;font-size:13px;line-height:1.6}
        .login-alert{font-size:12px;line-height:1.5;padding:11px 13px;border-radius:12px;margin:0 0 15px}.alert-error{color:#ffb6ae;background:rgba(239,68,68,.1);border:1px solid rgba(239,68,68,.25)}.alert-success{color:#9ce6b5;background:rgba(34,197,94,.1);border:1px solid rgba(34,197,94,.25)}
        .login-form{display:flex;flex-direction:column;gap:17px}.login-field{display:flex;flex-direction:column;gap:8px}.login-field>span{font-size:11px;font-weight:800;letter-spacing:1px;color:#d8bd7b}.login-field input{width:100%;height:51px;border-radius:13px;border:1px solid rgba(210,183,119,.23);background:rgba(5,10,19,.55);color:#fffaf1;padding:0 15px;font-size:13px;outline:none;transition:border-color .2s,box-shadow .2s,transform .2s}.login-field input::placeholder{color:#748091}.login-field input:focus{border-color:#dcb65e;box-shadow:0 0 0 3px rgba(220,182,94,.1),inset 0 1px 5px rgba(0,0,0,.3);transform:translateY(-1px)}
        .login-password{position:relative}.login-password input{padding-right:65px}.password-toggle{position:absolute;right:10px;top:50%;transform:translateY(-50%);border:0;background:transparent;color:#d7b96d;font-size:9px;font-weight:900;letter-spacing:1px;padding:9px;cursor:pointer}
        .login-forgot{display:flex;justify-content:flex-end;margin-top:-5px}.login-forgot button{border:0;background:transparent;color:#e4c16f;font-size:11px;font-weight:700;cursor:pointer;padding:4px 0}.login-forgot button:disabled{opacity:.6;cursor:wait}
        .login-submit{height:54px;margin-top:2px;border:1px solid rgba(255,232,173,.55);border-radius:14px;background:linear-gradient(135deg,#f0ce7a 0%,#c89438 52%,#a87326 100%);color:#17130b;display:flex;align-items:center;justify-content:center;gap:12px;font-size:14px;font-weight:900;letter-spacing:.5px;cursor:pointer;box-shadow:0 12px 25px rgba(184,132,39,.23),inset 0 1px 0 rgba(255,255,255,.55);transition:transform .2s,box-shadow .2s,filter .2s}.login-submit:hover:not(:disabled){transform:translateY(-3px);box-shadow:0 17px 30px rgba(184,132,39,.32),inset 0 1px 0 rgba(255,255,255,.6);filter:brightness(1.05)}.login-submit:active:not(:disabled){transform:translateY(0)}.login-submit:disabled{opacity:.65;cursor:wait}.submit-arrow{font-size:18px}
        .login-security{display:flex;align-items:center;gap:11px;margin-top:23px;padding:13px;border-radius:13px;border:1px solid rgba(116,151,143,.16);background:rgba(104,155,142,.055)}.security-icon{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:rgba(106,183,158,.12);color:#8ad0b5;font-size:18px}.login-security strong,.login-security small{display:block}.login-security strong{font-size:10px;color:#d5e1dc}.login-security small{font-size:9px;color:#84958f;margin-top:3px}.security-check{margin-left:auto;color:#7ed6a8;font-weight:900}
        .login-footer{text-align:center;color:#697787;font-size:9px;letter-spacing:.3px;margin-top:22px}
        @keyframes spin{to{transform:rotate(336deg)}}@keyframes spin-rev{to{transform:rotate(-306deg)}}@keyframes core-float{0%,100%{transform:translateY(0) rotateX(12deg) rotateY(-14deg)}50%{transform:translateY(-9px) rotateX(16deg) rotateY(-8deg)}}
        @media(max-width:850px){.login-layout{max-width:480px;grid-template-columns:1fr;gap:0}.login-showcase{display:none}.login-card{width:100%;transform:none;padding:32px 28px 24px}.anaira-login{padding:22px 15px}.login-brand{margin-bottom:30px}}
        @media(max-width:390px){.login-card{padding:27px 20px 21px;border-radius:23px}.login-heading h2{font-size:25px}.brand-name{font-size:17px}}
        @media(prefers-reduced-motion:reduce){.orbit-a,.orbit-b,.orbit-core{animation:none}.login-submit,.login-field input{transition:none}}
      `}</style>
    </main>
  )
}
