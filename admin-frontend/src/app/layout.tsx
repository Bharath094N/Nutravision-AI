import type { Metadata } from "next";
import "./globals.css";
import { AdminAuthProvider } from "@/lib/auth-context";

export const metadata: Metadata = {
  title: "NutriVision Admin Portal",
  description: "Enterprise governance portal for NutriVision AI food databases, recipes, AI settings, and user operations.",
};

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AdminAuthProvider>{children}</AdminAuthProvider>
      </body>
    </html>
  );
}
