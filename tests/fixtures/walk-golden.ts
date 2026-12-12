// Writes tests/fixtures/walk-golden.json: `walk(20)` three times on one seed-42 generator
// (the `line-3x20` fixture's y columns). Run: node tests/fixtures/walk-golden.ts
import { writeFileSync } from 'node:fs';
import { Gen, walk } from './gen.ts';

const gen = new Gen(42);
const walks = [0, 1, 2].map(() => Array.from(walk(gen, 20)));
writeFileSync(new URL('./walk-golden.json', import.meta.url), JSON.stringify({ seed: 42, n: 20, walks }, null, 2) + '\n');
