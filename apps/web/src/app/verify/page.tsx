import { Verifier } from '@/components/verify/Verifier';
import '@/components/verify/verify.css';

export const metadata = { title: 'Verify a report · Erstwhile' };

export default function VerifyPage() {
  return (
    <>
    <header className="v-nav">
      <a href="/" className="v-brand">Erstwhile</a>
      <nav><a href="/app">Workbench</a><a className="on" href="/verify">Verify a report</a><a href="/benchmark">Benchmark</a><a href="/docs">API</a></nav>
    </header>
    <main className="verify-page">
      <h1>Verify a report</h1>
      <p className="lede">An Erstwhile report carries its own sealed record. This page checks the seal, that the file was not edited after issue, that its visible content is exactly what was sealed, and that the chain of custody is intact.</p>
      <Verifier />
    </main>
    </>
  );
}
