import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "GrinchShop · Il Grinch non ruberà le nostre ricerche (vettoriali)!",
  description: "Demo: vector search, hybrid search e trigrammi in SQL Server 2025 / Azure SQL Database",
  icons: { icon: "/img/bit-felice.svg" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="it">
      <body>{children}</body>
    </html>
  );
}
