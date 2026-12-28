import type { Metadata, Viewport } from "next";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/noto-sans-devanagari";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Home · Kirana Agent", template: "%s · Kirana Agent" },
  description: "Sales, inventory, customer udhar and activity for Kirana Agent.",
};

export const viewport: Viewport = { themeColor: "#f8f8f2", viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
