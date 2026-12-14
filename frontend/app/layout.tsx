import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'Fieldnote | Regional planning', description: 'Evidence-led regional planning workspace' };
export default function RootLayout({children}: {children: React.ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
