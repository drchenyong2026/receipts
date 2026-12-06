import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Receipts — Verifiable token due-diligence by an autonomous agent',
  description: 'Every claim in a Receipts audit report cites the Coingecko API or Solana RPC call that produced it, and the report hash anchors on-chain.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
