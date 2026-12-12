// Loads the trimmed wasm (Run A) through the unmodified wasm-bindgen glue and shows
// dummy_a_build's result, or the error.
import init, { Handle, dummy_a_build } from '/trimmed/spike_trim.js';

const out = document.getElementById('result');
try {
  await init({ module_or_path: '/trimmed/spike_trim_bg.wasm' });
  const h = new Handle();
  dummy_a_build(h, { n: 3 });
  out.textContent = JSON.stringify({ result: h.result() });
  h.free();
} catch (err) {
  out.textContent = JSON.stringify({ error: String(err) });
}
