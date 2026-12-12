#!/usr/bin/env node
// Enforces budgets.json against .budgets/measurements.json (WART-52; D17, X5). Size budgets and the
// CI speed guard (measured > factor x ciBaselineMs) both fail the run. Fails closed (C7): a missing
// or malformed file, or a missing measurement, is a failure. No limit lives in this file.
//   node scripts/budgets/check.mjs [--budgets <file>] [--measurements <file>]
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DEFAULT_BUDGETS, DEFAULT_MEASUREMENTS, parseArgs, readBudgets, readMeasurements } from './lib.mjs';

const WEBGPU_SKIP = 'skipped (no WebGPU adapter)';
const isWebGpu = (key) => key.includes(':gpu-webgpu:');
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * @returns {{ rows: { kind: string, key: string, status: 'ok'|'fail'|'skipped', limit: string, measured: string, target: string, message: string }[], failed: boolean }}
 */
export function check(budgets, measurements) {
  const rows = [];
  const used = new Set();
  const add = (kind, key, status, limit, measured, message, target = '') => rows.push({ kind, key, status, limit, measured, target, message });

  for (const [key, e] of Object.entries(budgets.size)) {
    used.add(key);
    if (typeof e.maxBytes === 'number') {
      const m = measurements[key];
      if (m === undefined) {
        add('size', key, 'fail', `${e.maxBytes} B`, '-', `${key}: measurement missing`);
      } else if (m > e.maxBytes) {
        add('size', key, 'fail', `${e.maxBytes} B`, `${m} B`, `${key}: ${m} B exceeds the budget of ${e.maxBytes} B (over by ${m - e.maxBytes} B)`);
      } else {
        add('size', key, 'ok', `${e.maxBytes} B`, `${m} B`, '');
      }
      continue;
    }
    // Trimmed line: trimmedLine <= fullRaw - slack x histogramRetained, all raw bytes (WART-43).
    const rawKey = `${key}:full-raw`;
    const retainedKey = `${key}:histogram-retained`;
    used.add(rawKey).add(retainedKey);
    const values = [measurements[key], measurements[rawKey], measurements[retainedKey]];
    const missing = [key, rawKey, retainedKey].filter((k) => measurements[k] === undefined);
    if (missing.length > 0) {
      add('size', key, 'fail', '-', '-', `${key}: measurement missing (${missing.join(', ')})`);
    } else if (!values.every(positive) || measurements[rawKey] < measurements[retainedKey]) {
      add('size', key, 'fail', '-', '-', `${key}: malformed measurements (${[key, rawKey, retainedKey].map((k) => `${k}=${measurements[k]}`).join(', ')}); each must be positive and full-raw >= histogram-retained`);
    } else {
      const [trimmed, raw, retained] = values;
      const limit = raw - e.histogramShareSlack * retained;
      const text = `${fmt(limit)} B`;
      if (trimmed > limit) {
        add('size', key, 'fail', text, `${trimmed} B`, `${key}: ${trimmed} B exceeds the budget of ${text} (full-raw ${raw} B minus ${e.histogramShareSlack} x histogram-retained ${retained} B)`);
      } else {
        add('size', key, 'ok', text, `${trimmed} B`, '');
      }
    }
  }

  for (const [key, e] of Object.entries(budgets.speed)) {
    used.add(key);
    const m = measurements[key];
    const target = e.targetMs === undefined ? '' : `${e.targetMs} ms`;
    const baseline = e.ciBaselineMs;
    const limit = baseline ? `${fmt(e.factor * baseline)} ms (${e.factor} x ${fmt(baseline)})` : 'baseline not set';
    if (e.reportOnly !== undefined) {
      // Shown, never enforced: the reason is in budgets.json.
      add('speed', key, 'skipped', 'report-only', m === undefined ? '-' : `${fmt(m)} ms`, `skipped: report-only, ${e.reportOnly}`, target);
    } else if (m === undefined) {
      if (isWebGpu(key)) add('speed', key, 'skipped', limit, '-', WEBGPU_SKIP, target);
      else add('speed', key, 'fail', limit, '-', `${key}: measurement missing`, target);
    } else if (!baseline) {
      add('speed', key, 'fail', limit, `${fmt(m)} ms`, `${key}: baseline not set (measured ${fmt(m)} ms); run scripts/budgets/update-baseline.mjs`, target);
    } else if (m > e.factor * baseline) {
      add('speed', key, 'fail', limit, `${fmt(m)} ms`, `${key}: ${fmt(m)} ms is more than ${e.factor} x the CI baseline of ${fmt(baseline)} ms (limit ${fmt(e.factor * baseline)} ms)`, target);
    } else {
      add('speed', key, 'ok', limit, `${fmt(m)} ms`, '', target);
    }
  }

  for (const key of Object.keys(measurements)) {
    if (!used.has(key)) add('other', key, 'skipped', '-', String(measurements[key]), 'ignored');
  }
  return { rows, failed: rows.some((r) => r.status === 'fail') };
}

export function renderTable(rows) {
  const lines = ['## Budgets', '', '| budget | kind | limit | measured | target | result |', '|---|---|---:|---:|---:|---|'];
  for (const r of rows) {
    const result = r.status === 'ok' ? 'ok' : r.status === 'skipped' ? r.message : `FAIL: ${r.message}`;
    lines.push(`| ${r.key} | ${r.kind} | ${r.limit} | ${r.measured} | ${r.target || '-'} | ${result} |`);
  }
  return lines.join('\n') + '\n';
}

function main() {
  const args = parseArgs(process.argv.slice(2), ['budgets', 'measurements']);
  const budgets = readBudgets(args.budgets ?? DEFAULT_BUDGETS);
  const measurements = readMeasurements(args.measurements ?? DEFAULT_MEASUREMENTS);
  const { rows, failed } = check(budgets, measurements);
  const table = renderTable(rows);
  console.log(table);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table);
  for (const r of rows.filter((x) => x.status === 'fail')) console.log(`::error::${r.message}`);
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(`::error::budgets: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  }
}
