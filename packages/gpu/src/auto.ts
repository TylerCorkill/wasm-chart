// Registers every chart and the <wasm-chart> element (WART-42): pure registration, no exports.
import { defineElement, histogram, line, register } from './index';

register(line, histogram);
defineElement();

export {};
