import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { validateInn, validateKpp } from '../src/inn.js';
import { checkDocument, uniqueMessages } from '../src/checks.js';
import { buildWorkbook, fileName } from '../src/export1c.js';

// ИНН реальных крупных компаний (публичные данные) — заведомо правильные контрольные числа
const SBER = '7707083893';
const YANDEX = '7736207543';

test('ИНН: 10 цифр, правильный и с ошибкой', () => {
  assert.deepEqual(validateInn(SBER), { ok: true, kind: 'org' });
  assert.equal(validateInn('7707083894').ok, false);
  assert.equal(validateInn('77070838').ok, false);
  assert.equal(validateInn('').ok, false);
  assert.equal(validateInn('77О7083893').ok, false); // буква О вместо нуля
});

test('ИНН: 12 цифр (ИП)', () => {
  // собираем ИНН ИП с правильными контрольными цифрами
  const base = [7, 7, 0, 1, 2, 3, 4, 5, 6, 7];
  const cd = (d, w) => (w.reduce((a, x, i) => a + x * d[i], 0) % 11) % 10;
  const d11 = cd(base, [7, 2, 4, 10, 3, 5, 9, 4, 6, 8]);
  const d12 = cd([...base, d11], [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]);
  const inn = [...base, d11, d12].join('');
  assert.deepEqual(validateInn(inn), { ok: true, kind: 'person' });
  assert.equal(validateInn(inn.slice(0, 11) + ((d12 + 1) % 10)).ok, false);
});

test('КПП', () => {
  assert.equal(validateKpp('773601001').ok, true);
  assert.equal(validateKpp('').ok, true);
  assert.equal(validateKpp('77360100').ok, false);
});

const goodDoc = () => ({
  doc_type: 'УПД', number: '1234', date: '2026-11-02',
  supplier: { name: 'ПАО Сбербанк', inn: SBER, kpp: '773601001' },
  buyer: { name: 'ООО Яндекс', inn: YANDEX, kpp: '770401001' },
  lines: [
    { n: 1, name: 'Бумага А4', code: '', unit: 'упак', qty: 10, price: 350, sum_without_vat: 3500,
      vat_rate: '22%', vat_sum: 770, sum_with_vat: 4270, doubtful: [], note: '' },
    { n: 2, name: 'Ручка синяя', code: 'R-1', unit: 'шт', qty: 3, price: 33.33, sum_without_vat: 100,
      vat_rate: '22%', vat_sum: 22, sum_with_vat: 122, doubtful: [], note: '' },
  ],
  totals: { sum_without_vat: 3600, vat_sum: 792, sum_with_vat: 4392 },
  doubtful: [], warnings: [],
});
const TODAY = new Date('2026-11-08T12:00:00');

test('правильный документ — без замечаний (округление цены до копеек допустимо)', () => {
  assert.deepEqual(checkDocument(goodDoc(), TODAY), []);
});

test('ловит ошибки арифметики, НДС, итогов и ИНН', () => {
  const doc = goodDoc();
  doc.lines[0].qty = 11;                 // 11 × 350 ≠ 3500
  doc.lines[1].vat_sum = 25;             // 22% от 100 ≠ 25 (и сумма с НДС не сходится)
  doc.supplier.inn = '7707083894';       // неверное контрольное число
  doc.totals.sum_with_vat = 4400;        // итог ≠ сумме строк
  const fields = checkDocument(doc, TODAY).map(x => `${x.line}:${x.field}`);
  assert.ok(fields.includes('0:sum_without_vat'), fields.join());
  assert.ok(fields.includes('1:vat_sum'));
  assert.ok(fields.includes('1:sum_with_vat'));
  assert.ok(fields.includes('null:supplier_inn'));
  assert.ok(fields.includes('null:total_with_vat'));
});

test('сомнения ИИ и пустые поля попадают в замечания', () => {
  const doc = goodDoc();
  doc.lines[0].doubtful = ['qty'];
  doc.lines[0].note = '1 или 7';
  doc.lines[1].price = null;
  doc.doubtful = ['number'];
  doc.date = '2027-01-01';
  const msgs = checkDocument(doc, TODAY).map(x => x.message);
  assert.ok(msgs.some(m => m.includes('1 или 7')));
  assert.ok(msgs.some(m => m.includes('не распознано поле «цена»')));
  assert.ok(msgs.some(m => m.includes('нечётко видно: номер')));
  assert.ok(msgs.some(m => m.includes('в будущем')));
});

test('импортный товар без номера ТД — замечание; российский — нет', () => {
  const doc = goodDoc();
  doc.lines[0].country = 'КИТАЙ';
  doc.lines[0].customs_decl = '';
  doc.lines[1].country = 'Россия';
  doc.lines[1].customs_decl = '';
  const issues = checkDocument(doc, TODAY);
  assert.deepEqual(issues.map(x => `${x.line}:${x.field}`), ['0:customs_decl']);
  doc.lines[0].customs_decl = '10702070/150926/3123456/1';
  assert.deepEqual(checkDocument(doc, TODAY), []);
});

test('Excel: товары и услуги — на разных листах, замечания у своих строк', async () => {
  const doc = goodDoc();
  doc.lines[0].kind = 'товар';
  doc.lines[1].kind = 'услуга';
  doc.lines[1].name = 'Доставка';
  doc.lines[1].vat_sum = 25; // ошибка в услуге
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook(doc, checkDocument(doc, TODAY)));
  const goods = wb.getWorksheet('Товары');
  const services = wb.getWorksheet('Услуги');
  assert.equal(goods.rowCount, 2);
  assert.equal(services.rowCount, 2);
  assert.equal(services.getRow(2).getCell(2).value, 'Доставка');
  assert.equal(services.getRow(2).getCell(1).value, 1); // нумерация на листе своя
  const header = services.getRow(1).values.filter(Boolean);
  assert.ok(!header.includes('Страна происхождения'));
  const vatCol = header.indexOf('НДС') + 1;
  assert.equal(services.getRow(2).getCell(vatCol).fill?.fgColor?.argb, 'FFFFFF00');
  assert.equal(goods.getRow(2).getCell(1).fill?.fgColor?.argb, undefined);
});

test('услуга только суммой (кол-во и цена — прочерк): без замечаний, в Excel 1 × сумма', async () => {
  const doc = goodDoc();
  Object.assign(doc.lines[1], { kind: 'услуга', name: 'Резка', qty: null, price: null });
  assert.deepEqual(checkDocument(doc, TODAY), []);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook(doc, []));
  const row = wb.getWorksheet('Услуги').getRow(2);
  const header = wb.getWorksheet('Услуги').getRow(1).values;
  assert.equal(row.getCell(header.indexOf('Количество')).value, 1);
  assert.equal(row.getCell(header.indexOf('Цена')).value, 100);
});

test('КПП: покупателя не требуем; поставщика — только в УПД/счёте-фактуре', () => {
  const doc = goodDoc();
  doc.buyer.kpp = '';
  assert.deepEqual(checkDocument(doc, TODAY), []);
  doc.supplier.kpp = '';
  assert.deepEqual(checkDocument(doc, TODAY).map(x => x.field), ['supplier_kpp']);
  doc.doc_type = 'ТОРГ-12';
  assert.deepEqual(checkDocument(doc, TODAY), []);
});

test('сомнение «товар или услуга» — отдельное понятное замечание', () => {
  const doc = goodDoc();
  Object.assign(doc.lines[0], { kind: 'услуга', doubtful: ['kind'], note: 'изготовление по ТЗ' });
  const msgs = uniqueMessages(checkDocument(doc, TODAY));
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /товар это или услуга.*Услуги.*изготовление по ТЗ/);
});

test('строка «без НДС» не даёт ложной ошибки', () => {
  const doc = goodDoc();
  doc.lines = [{ n: 1, name: 'Услуга', code: '', unit: 'шт', qty: 1, price: 500, sum_without_vat: 500,
    vat_rate: 'без НДС', vat_sum: null, sum_with_vat: 500, doubtful: [], note: '' }];
  doc.totals = { sum_without_vat: 500, vat_sum: null, sum_with_vat: 500 };
  assert.deepEqual(checkDocument(doc, TODAY), []);
});

test('Excel: числа — числами, сомнительные ячейки жёлтые с примечанием', async () => {
  const doc = goodDoc();
  doc.lines[0].qty = 11;
  const issues = checkDocument(doc, TODAY);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook(doc, issues));

  const ws = wb.getWorksheet('Товары');
  assert.equal(ws.getRow(1).getCell(2).value, 'Номенклатура');
  assert.equal(ws.getRow(2).getCell(5).value, 11);          // количество — число
  const sumCell = ws.getRow(2).getCell(7);                   // «Сумма» в строке с ошибкой
  assert.equal(sumCell.fill?.fgColor?.argb, 'FFFFFF00');
  assert.match(String(sumCell.note?.texts?.map(t => t.text).join('') ?? sumCell.note), /количество × цена/);
  assert.equal(ws.getRow(3).getCell(7).fill?.fgColor?.argb, undefined); // правильная строка не подсвечена

  assert.ok(wb.getWorksheet('Документ'));
  assert.equal(fileName(doc), 'УПД_№1234_02.11.2026_ПАО_Сбербанк.xlsx');
});
