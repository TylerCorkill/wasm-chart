import { bootstrapApplication } from '@angular/platform-browser';
// Defines <wasm-chart> without registering any chart; ./charts registers the charts.
import '@wasmchart/canvas/element';
import { App } from './app';

bootstrapApplication(App).catch((err: unknown) => console.error(err));
