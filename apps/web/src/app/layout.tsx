import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Erstwhile · see what the document said before',
  description:
    'A forensic workbench for questioned PDFs. Erstwhile recovers the earlier revisions hidden inside a file, runs twelve independent detectors, weighs the evidence on the ENFSI verbal scale and exports a sealed, court-ready report.',
  metadataBase: new URL(process.env.ERSTWHILE_PUBLIC_ORIGIN ?? 'https://erstwhile-pdf.vercel.app'),
  openGraph: { title: 'Erstwhile', description: 'It said 32,000.00 before. Recover the earlier revision hidden inside an edited PDF.', type: 'website' },
};

export const viewport: Viewport = { themeColor: '#0a0a0b', colorScheme: 'dark' };

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
