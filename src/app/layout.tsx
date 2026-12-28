import type { Metadata, Viewport } from "next";
import "@fontsource-variable/dm-sans";
import "./globals.css";
import { Header, Navigation } from "@/modules/shop/shell";

export const metadata: Metadata = {
  title: { default: "Home · Sharma Kirana", template: "%s · Sharma Kirana" },
  description: "Sales, inventory, customer udhar and activity for Sharma Kirana.",
};

export const viewport: Viewport = { themeColor: "#f8f8f2", viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">Skip to content</a>
        <Header />
        <main id="main" tabIndex={-1} className="frame outline-none">{children}</main>
        <Navigation />
      </body>
    </html>
  );
}
