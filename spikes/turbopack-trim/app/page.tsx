import { Chart } from './chart';

// A server component, statically prerendered (no force-dynamic).
export default function Page() {
  return (
    <main>
      <h1>wasm-chart in Next.js (Turbopack)</h1>
      <Chart />
    </main>
  );
}
