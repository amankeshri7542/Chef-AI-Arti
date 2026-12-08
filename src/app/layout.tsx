import { ClerkProvider } from "@clerk/nextjs";
import { clerkEnabled } from "@/lib/clerk-enabled";
import type { Metadata, Viewport } from "next";
import { Poppins, Noto_Sans_Devanagari, Playfair_Display } from "next/font/google";
import "./globals.css";
import SWUpdater from "@/components/SWUpdater/SWUpdater";
import PHProvider from "@/components/PHProvider/PHProvider";

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  // 700 is used for bold labels and buttons (and weight 650 resolves to it);
  // without the real face the browser synthesises a smeared faux bold.
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const playfair = Playfair_Display({
  variable: "--font-playfair",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  // .t-ital (italic taglines) needs a real italic face, not a slanted fake.
  style: ["normal", "italic"],
  display: "swap",
});

const devanagari = Noto_Sans_Devanagari({
  variable: "--font-devanagari",
  subsets: ["devanagari"],
  weight: ["400", "600"],
  display: "swap",
});

export const metadata: Metadata = {
  applicationName: "Chef Arti",
  title: {
    default: "Chef Arti — Aaj kya banao?",
    template: "%s · Chef Arti",
  },
  description: "Hinglish-first AI rasoi assistant for everyday Indian cooking.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Chef Arti",
  },
  formatDetection: {
    telephone: false,
    address: false,
    email: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#E8640C",
  colorScheme: "light",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="hi"
      className={`${poppins.variable} ${devanagari.variable} ${playfair.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {clerkEnabled ? (
          <ClerkProvider>
            <PHProvider>
              <SWUpdater />
              {children}
            </PHProvider>
          </ClerkProvider>
        ) : (
          <PHProvider>{children}</PHProvider>
        )}
      </body>
    </html>
  );
}
