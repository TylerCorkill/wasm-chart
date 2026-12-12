import { bootstrapApplication } from '@angular/platform-browser';
import { line, register } from '@wasmchart/canvas';
// Defines <wasm-chart> without registering any chart (unlike `@wasmchart/canvas/auto`).
import '@wasmchart/canvas/element';
import { App } from './app/app';

register(line);
bootstrapApplication(App).catch((err: unknown) => console.error(err));
