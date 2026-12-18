// Eval of the LLM extraction step against hand-labelled documents. Needs ANTHROPIC_API_KEY.
// Cases: eval/cases/<name>.(jpg|png|pdf) + eval/cases/<name>.expected.json (same shape as recognize() output).
// Usage: npm run eval:extraction
import 'dotenv/config';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { recognize } from '../src/recognize.js';
import { checkDocument } from '../src/checks.js';

const dir = path.resolve('eval/cases');
const files = existsSync(dir) ? readdirSync(dir).filter(f => /\.(jpe?g|png|pdf)$/i.test(f)) : [];
if (!files.length) {
  console.error('No cases in eval/cases. Add <name>.jpg and <name>.expected.json (see eval/README.md).');
  process.exit(1);
}

const norm = v => (typeof v === 'string' ? v.trim().toLowerCase() : v);
const close = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.011 : norm(a) === norm(b));
let fields = 0, correct = 0, docsClean = 0, cost = 0, n = 0;
const misses = [];

for (const f of files) {
  const expectedPath = path.join(dir, f.replace(/\.[^.]+$/, '.expected.json'));
  if (!existsSync(expectedPath)) { console.warn(`skip ${f}: no .expected.json`); continue; }
  const exp = JSON.parse(readFileSync(expectedPath, 'utf8'));
  const page = { kind: f.toLowerCase().endsWith('.pdf') ? 'pdf' : 'image', data: readFileSync(path.join(dir, f)) };
  const { docs, costUsd } = await recognize([page]);
  const got = docs[0] ?? {};
  n++; cost += costUsd ?? 0;
  const pairs = [
    ['number', exp.number, got.number], ['date', exp.date, got.date],
    ['supplier_inn', exp.supplier?.inn, got.supplier?.inn], ['buyer_inn', exp.buyer?.inn, got.buyer?.inn],
    ['total_with_vat', exp.totals?.sum_with_vat, got.totals?.sum_with_vat],
    ['line_count', exp.lines?.length, got.lines?.length],
    ...(exp.lines ?? []).flatMap((l, i) => ['qty', 'price', 'sum_without_vat', 'vat_sum']
      .map(k => [`line${i + 1}.${k}`, l[k], got.lines?.[i]?.[k]])),
  ];
  for (const [name, e, g] of pairs) {
    fields++;
    if (close(e, g)) correct++; else misses.push(`${f}: ${name} expected ${e}, got ${g}`);
  }
  if (!checkDocument(got).length) docsClean++;
}

console.log(`Documents: ${n}; field accuracy: ${correct}/${fields} (${(100 * correct / fields).toFixed(1)}%)`);
console.log(`Documents passing all checks without flags: ${docsClean}/${n}; total cost ~ $${cost.toFixed(4)}`);
for (const m of misses) console.log(' x', m);
