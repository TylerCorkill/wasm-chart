import { describe, expect, it } from 'vitest';
import { PACKAGES } from './lib.mjs';
import { SCOPE_NOTE, checkAll, checkName, formatTable } from './check-names.mjs';

const notFound = async () => ({ code: 1, stdout: '', stderr: 'npm error code E404\nnpm error 404 Not Found' });
const found = async (name) => ({ code: 0, stdout: `${name}\n`, stderr: '' });
const failing = async () => ({ code: 1, stdout: '', stderr: 'npm error code ENOTFOUND\nnpm error network request failed' });

describe('check-names', () => {
  it('reports E404 as available, a hit as taken and anything else as error', async () => {
    expect((await checkName('@wasmchart/canvas', notFound)).status).toBe('available');
    expect((await checkName('@wasmchart/canvas', found)).status).toBe('taken');
    const err = await checkName('@wasmchart/canvas', failing);
    expect(err.status).toBe('error');
    expect(err.detail).toContain('ENOTFOUND');
  });

  it('reports a lookup that throws (a timeout) as error', async () => {
    const r = await checkName('@wasmchart/gpu', async () => {
      throw new Error('timed out');
    });
    expect(r).toMatchObject({ status: 'error' });
    expect(r.detail).toContain('timed out');
  });

  it('lists the six packages and then the scope row', async () => {
    const rows = await checkAll(notFound);
    expect(rows.map((r) => r.name)).toEqual([...PACKAGES.map((p) => p.name), '@wasmchart (scope)']);
  });

  it('marks the scope available? when every name is available', async () => {
    const rows = await checkAll(notFound);
    expect(rows.at(-1)).toMatchObject({ name: '@wasmchart (scope)', status: 'available?' });
  });

  it('marks the scope unknown when a name is taken or errors', async () => {
    const taken = await checkAll(async (name) => (name === '@wasmchart/cli' ? found(name) : notFound()));
    expect(taken.at(-1).status).toBe('unknown');
    const errored = await checkAll(async (name) => (name === '@wasmchart/gpu' ? failing() : notFound()));
    expect(errored.at(-1).status).toBe('unknown');
  });

  it('renders a markdown table and the limitation', async () => {
    const text = formatTable(await checkAll(notFound));
    expect(text).toContain('| name | status | detail |');
    expect(text).toContain('| @wasmchart/canvas | available |');
    expect(text).toContain(SCOPE_NOTE);
  });
});
