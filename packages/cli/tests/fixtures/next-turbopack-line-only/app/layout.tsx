import type { ReactNode } from 'react';

export const metadata = { title: 'wasmchart trim fixture (Turbopack)' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
