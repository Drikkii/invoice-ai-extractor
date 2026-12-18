import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runEval } from '../src/evalChecks.js';

test('checks eval: every injected error is caught and clean documents raise no flags', () => {
  const r = runEval({ docs: 200, seed: 7 });
  assert.equal(r.falsePositives, 0);
  for (const [name, s] of Object.entries(r.stats)) assert.equal(s.caught, s.total, name);
});
