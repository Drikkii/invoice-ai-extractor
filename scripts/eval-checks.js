// Offline eval of the deterministic checks. No API key needed.
// Usage: npm run eval:checks [-- --docs 1000 --seed 7]
import { runEval } from '../src/evalChecks.js';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : def; };
const res = runEval({ docs: arg('docs', 500), seed: arg('seed', 42) });

console.log(`Synthetic documents: ${res.docs} (seed ${res.seed}), ${Object.keys(res.stats).length} error types injected into each\n`);
console.log('error type'.padEnd(20), 'caught'.padStart(8), 'rate'.padStart(8));
for (const [name, s] of Object.entries(res.stats)) {
  console.log(name.padEnd(20), `${s.caught}/${s.total}`.padStart(8), `${(100 * s.caught / s.total).toFixed(1)}%`.padStart(8));
}
console.log(`\nDetection overall: ${res.caught}/${res.total} (${(100 * res.caught / res.total).toFixed(1)}%)`);
console.log(`False positives on clean documents: ${res.falsePositives}/${res.docs} (${(100 * res.falsePositives / res.docs).toFixed(1)}%)`);
process.exit(res.caught === res.total && res.falsePositives === 0 ? 0 : 1);
