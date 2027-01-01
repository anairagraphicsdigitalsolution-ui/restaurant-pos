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
            <footer className="anaira-global-footer" aria-label="Anaira contact information">
              <span>Powered by <a href="https://graphics.anairapos.in" target="_blank" rel="noreferrer">Anaira Graphics &amp; Digital Solution</a></span>
              <nav aria-label="Contact Anaira">
                <a href="tel:+919736500084">Call 9736500084</a>
                <a href="https://wa.me/919736500084" target="_blank" rel="noreferrer">WhatsApp 9736500084</a>
                <a href="tel:+919736580084">Call 9736580084</a>
                <a href="https://wa.me/919736580084" target="_blank" rel="noreferrer">WhatsApp 9736580084</a>
              </nav>
            </footer>
          </ThemeProvider>
        </AuthProvider>

      </body>

    </html>
  )
}