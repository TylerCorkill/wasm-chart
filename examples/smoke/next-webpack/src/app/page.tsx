import { isSupported } from '@wasmchart/canvas';
import '@wasmchart/canvas/element';
import { hasHist } from './charts';
import { ChartView } from './chart-view';

// A server component: importing the packages here proves the import is server-safe (D10). The chart
// elements are rendered by the client child, so the server and the client markup match.
export default function Page() {
  return (
    <main data-server-import={typeof isSupported}>
      <ChartView hasHist={hasHist} />
    </main>
  );
}
