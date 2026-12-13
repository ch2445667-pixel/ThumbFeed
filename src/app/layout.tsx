import type { Metadata, Viewport } from "next";
import { Urbanist } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/lib/authContext";
import { QueryProvider } from "@/lib/QueryProvider";
import { AppearanceProvider } from "@/lib/appearanceContext";
import { GlassBackdrop } from "@/components/GlassBackdrop";
import { InitialLoader } from "@/components/InitialLoader";

const urbanist = Urbanist({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800"],
  variable: "--font-urbanist",
  display: "swap",
});

export const metadata: Metadata = {
  title: "ThumbFeed",
  description: "High-CTR YouTube and Pinterest thumbnail inspiration gallery with multi-image clipboard paste, bulk extraction, cloud auto-sync, and smart tagging.",
  icons: {
    icon: [
      { url: "/assets/aistudio/Pixels_69326c89.svg", type: "image/svg+xml" },
    ],
    shortcut: "/assets/aistudio/Pixels_69326c89.svg",
    apple: "/assets/aistudio/Pixels_69326c89.svg",
  },
  openGraph: {
    title: "ThumbFeed",
    description: "High-CTR YouTube and Pinterest thumbnail inspiration gallery with multi-image clipboard paste, bulk extraction, cloud auto-sync, and smart tagging.",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#040406" },
    { media: "(prefers-color-scheme: dark)", color: "#040406" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${urbanist.variable} dark`}
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                document.documentElement.classList.add('dark');

                // Prevent benign 404/network image load events from bubbling to global window error listeners
                window.addEventListener('error', function(e) {
                  if (e && e.target && (e.target.tagName === 'IMG' || e.target.tagName === 'LINK' || e.target.tagName === 'VIDEO')) {
                    if (typeof e.stopPropagation === 'function') e.stopPropagation();
                  }
                }, true);
              })();
            `,
          }}
        />
      </head>
      <body
        className={`${urbanist.className} bg-[#040406] text-white antialiased`}
        suppressHydrationWarning
      >
        <InitialLoader />
        <AuthProvider>
          <QueryProvider>
            <AppearanceProvider>
              <GlassBackdrop />
              <div className="relative z-10 min-h-screen">{children}</div>
            </AppearanceProvider>
          </QueryProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
