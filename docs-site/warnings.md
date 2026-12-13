<script setup>
import { data } from './warnings.data'
</script>

# Warnings

The SDK reports problems that do not stop a chart from drawing with `console.warn`, in every build (there is no development mode). Each warning is printed once per chart, or once per page when it is not about one chart, and starts with a stable code:

```
[wasmchart W010] x: 3 values ≤ 0 on a log axis drawn as gaps
[wasmchart W040] init({ gpu }) is ignored by @wasmchart/canvas
```

The form is `[wasmchart Wnnn] path: message`, or `[wasmchart Wnnn] message` when the warning has no path. Silence them all with `init({ warnings: false })`, before the first chart:

```ts
import { init } from '@wasmchart/canvas';

await init({ warnings: false });
```

There is no warning event API in 0.1.

Messages printed by the build plugins and the CLI (`[wasmchart] trimming skipped: ...`) are not warnings in this sense and have no code; they are described on the [trimming page](/trimming).

## Codes

The table is generated from `docs/warnings.md` in the repository when this site is built. `<k>`, `<n>` and the like stand for numbers in the printed message. A row marked "tests only" never appears in an application.

<table class="warnings-table">
  <thead>
    <tr><th>Code</th><th>Message</th><th>When</th><th>Added by</th></tr>
  </thead>
  <tbody>
    <tr v-for="row in data.rows" :key="row.code">
      <td><code>{{ row.code }}</code></td>
      <td v-html="row.message"></td>
      <td v-html="row.when"></td>
      <td>{{ row.addedBy }}</td>
    </tr>
  </tbody>
</table>
