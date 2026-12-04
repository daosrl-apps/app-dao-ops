import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

export const metadata: Metadata = {
  title: "dao-ops",
  description: "Daily de línea — pintura en polvo",
  // iOS "Agregar a inicio": nombre bajo el ícono + apertura fullscreen (sin
  // barra de Safari), pensado para las tablets/tótems de la planta. El ícono lo
  // genera Next a partir de src/app/apple-icon.png (apple-touch-icon 180×180).
  appleWebApp: {
    capable: true,
    title: "DAO Ops",
    statusBarStyle: "default",
  },
};

// Tablets fijas en tótems: bloqueamos zoom y orientación para que el operario
// no la "destornille" sin querer.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#1e40af",
};

/**
 * Tipografía global unificada para toda la app DAO PLANTA (Inter).
 * Limpia, legible en tablas, títulos, botones, tablets y teléfonos.
 */
const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  variable: "--font-inter",
});

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={inter.variable}>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                if (window.self !== window.top || window.location.search.indexOf('embed=true') !== -1) {
                  document.documentElement.classList.add('is-embedded');
                }
              } catch (e) {
                document.documentElement.classList.add('is-embedded');
              }
            `,
          }}
        />
      </head>
      <body className="font-sans antialiased min-h-screen">{children}</body>
    </html>
  );
}
