import "@fontsource/inter/400.css"
import "@fontsource/inter/500.css"
import "@fontsource/inter/600.css"
import "@fontsource/inter/700.css"
import "@fontsource/inter/800.css"
import AuthProvider from "@/components/AuthProvider"
import { ThemeProvider } from "@/components/ThemeProvider"
import RestaurantRuntimeGate from "@/components/RestaurantRuntimeGate"
import MobileSyncRuntime from "@/components/MobileSyncRuntime"
import "./globals.css"

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
}

export const metadata = {
  title: "Anaira Graphics",
  description: "Premium Restaurant SaaS Platform",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {

  return (
    <html lang="en">

      <body>

        <AuthProvider>
          <ThemeProvider>
            <RestaurantRuntimeGate />
            <MobileSyncRuntime />
            {children}

          <footer className="anaira-global-footer" aria-label="Anaira Graphics contact links">
            <span className="anaira-footer-credit">Powered by <a href="https://graphics.anairapos.in" target="_blank" rel="noopener noreferrer">Anaira Graphics &amp; Digital Solution</a></span>
            <span className="anaira-footer-links">
              <a href="tel:+919736500084" aria-label="Call 9736500084">☎ 9736500084</a>
              <a href="https://wa.me/919736500084" target="_blank" rel="noopener noreferrer" aria-label="WhatsApp 9736500084">WhatsApp</a>
              <a href="tel:+919736580084" aria-label="Call 9736580084">☎ 9736580084</a>
              <a href="https://wa.me/919736580084" target="_blank" rel="noopener noreferrer" aria-label="WhatsApp 9736580084">WhatsApp</a>
              <a href="https://graphics.anairapos.in" target="_blank" rel="noopener noreferrer">Graphics Website ↗</a>
            </span>
          </footer>
          <style>{`
            .anaira-global-footer{width:100%;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px 22px;padding:12px 18px calc(12px + env(safe-area-inset-bottom));background:linear-gradient(100deg,#080d16,#111827 52%,#080d16);border-top:1px solid rgba(213,170,75,.22);color:#aab4c2;font:500 11px/1.5 Inter,Arial,sans-serif;position:relative;z-index:20}
            .anaira-footer-credit{color:#aab4c2}
            .anaira-global-footer a{color:#e6c16f;text-decoration:none;font-weight:700}
            .anaira-global-footer a:hover{text-decoration:underline;color:#ffe3a0}
            .anaira-footer-links{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:8px 16px}
            @media(max-width:640px){.anaira-global-footer{gap:7px;padding:10px 12px calc(12px + env(safe-area-inset-bottom));font-size:10px}.anaira-footer-links{gap:8px 12px}}
          `}</style>

          </ThemeProvider>
        </AuthProvider>

      </body>

    </html>
  )
}