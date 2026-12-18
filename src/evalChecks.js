// Offline evaluation of the deterministic checks layer.
// Generates seeded synthetic documents, injects known errors and measures
// detection rate per error type plus the false-positive rate on clean documents.
import { checkDocument } from './checks.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = x => Math.round(x * 100) / 100;
const innDigit = (d, w) => (w.reduce((s, x, i) => s + x * d[i], 0) % 11) % 10;

function makeInn(rand) {
  const d = Array.from({ length: 9 }, () => Math.floor(rand() * 10));
  d[0] = 1 + Math.floor(rand() * 9);
  d.push(innDigit(d, [2, 4, 10, 3, 5, 9, 4, 6, 8]));
  return d.join('');
}

const RATES = { '22%': 0.22, '10%': 0.1, '0%': 0 };

export function makeDoc(rand, today) {
  const n = 1 + Math.floor(rand() * 5);
  const lines = Array.from({ length: n }, (_, i) => {
    const qty = 1 + Math.floor(rand() * 20);
    const price = r2(10 + rand() * 990);
    const sum = r2(qty * price);
    const vat_rate = Object.keys(RATES)[Math.floor(rand() * 3)];
    const vat_sum = r2(sum * RATES[vat_rate]);
    return { n: i + 1, kind: 'товар', name: `Item ${i + 1}`, code: '', unit: 'шт', qty, price, sum_without_vat: sum,
      vat_rate, vat_sum, sum_with_vat: r2(sum + vat_sum), country: 'РОССИЯ', customs_decl: '', doubtful: [], note: '' };
  });
  const tot = key => r2(lines.reduce((a, l) => a + l[key], 0));
  const date = new Date(today); date.setDate(date.getDate() - Math.floor(rand() * 60));
  return {
    doc_type: 'УПД', number: String(1000 + Math.floor(rand() * 9000)), date: date.toISOString().slice(0, 10),
    supplier: { name: 'Supplier LLC', inn: makeInn(rand), kpp: '773601001' },
    buyer: { name: 'Buyer LLC', inn: makeInn(rand), kpp: '770401001' },
    lines, totals: { sum_without_vat: tot('sum_without_vat'), vat_sum: tot('vat_sum'), sum_with_vat: tot('sum_with_vat') },
    doubtful: [], warnings: [],
  };
}

// Each mutation breaks a clean document in one known way and names the field the check must flag.
export const MUTATIONS = {
  wrong_quantity:   { field: 'sum_without_vat', apply: d => { d.lines[0].qty += 1; } },
  wrong_price:      { field: 'sum_without_vat', apply: d => { d.lines[0].price = r2(d.lines[0].price + 5); } },
  wrong_vat_amount: { field: 'vat_sum', apply: d => { const l = d.lines.find(x => x.vat_rate !== '0%') ?? d.lines[0]; l.vat_sum = r2(l.vat_sum + 7); } },
  wrong_line_total: { field: 'sum_with_vat', apply: d => { d.lines[0].sum_with_vat = r2(d.lines[0].sum_with_vat + 10); } },
  wrong_grand_total:{ field: 'total_with_vat', apply: d => { d.totals.sum_with_vat = r2(d.totals.sum_with_vat + 100); } },
  bad_supplier_inn: { field: 'supplier_inn', apply: d => { const s = d.supplier.inn; d.supplier.inn = s.slice(0, 9) + ((+s[9] + 1) % 10); } },
  short_kpp:        { field: 'supplier_kpp', apply: d => { d.supplier.kpp = '77360100'; } },
  missing_number:   { field: 'number', apply: d => { d.number = ''; } },
  future_date:      { field: 'date', apply: d => { d.date = '2027-12-31'; } },
  missing_vat_rate: { field: 'vat_rate', apply: d => { d.lines[0].vat_rate = ''; } },
  import_no_customs:{ field: 'customs_decl', apply: d => { d.lines[0].country = 'КИТАЙ'; d.lines[0].customs_decl = ''; } },
};

export function runEval({ docs = 500, seed = 42, today = new Date('2026-11-08T12:00:00') } = {}) {
  const rand = rng(seed);
  let falsePositives = 0;
  const stats = Object.fromEntries(Object.keys(MUTATIONS).map(k => [k, { total: 0, caught: 0 }]));
  for (let i = 0; i < docs; i++) {
    const clean = makeDoc(rand, today);
    if (checkDocument(clean, today).length) falsePositives++;
    for (const [name, m] of Object.entries(MUTATIONS)) {
      const d = structuredClone(clean);
      m.apply(d);
      stats[name].total++;
      if (checkDocument(d, today).some(x => x.field === m.field)) stats[name].caught++;
    }
  }
  const total = Object.values(stats).reduce((a, s) => a + s.total, 0);
  const caught = Object.values(stats).reduce((a, s) => a + s.caught, 0);
  return { docs, seed, falsePositives, stats, total, caught };
}
