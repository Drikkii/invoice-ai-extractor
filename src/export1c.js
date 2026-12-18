// Excel для загрузки в 1С:Бухгалтерию 3.0:
// «Поступление (акты, накладные, УПД)» → табличная часть «Товары» → кнопка «Загрузить».
// Лист «Товары» — таблица для загрузки, лист «Документ» — шапка и список замечаний.
// Сомнительные ячейки — жёлтые, причина — в примечании к ячейке.
import ExcelJS from 'exceljs';
import { uniqueMessages } from './checks.js';

const YELLOW = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
const MONEY = '#,##0.00';

const COLUMNS = [
  { key: 'n', header: '№', width: 5 },
  { key: 'name', header: 'Номенклатура', width: 50 },
  { key: 'code', header: 'Артикул', width: 14 },
  { key: 'unit', header: 'Ед. изм.', width: 9 },
  { key: 'qty', header: 'Количество', width: 12, numFmt: '#,##0.###' },
  { key: 'price', header: 'Цена', width: 13, numFmt: MONEY },
  { key: 'sum_without_vat', header: 'Сумма', width: 14, numFmt: MONEY },
  { key: 'vat_rate', header: '% НДС', width: 9 },
  { key: 'vat_sum', header: 'НДС', width: 13, numFmt: MONEY },
  { key: 'sum_with_vat', header: 'Всего', width: 14, numFmt: MONEY },
  { key: 'country', header: 'Страна происхождения', width: 16 },
  { key: 'customs_decl', header: 'Таможенная декларация', width: 30 },
];

const HEADER_ROWS = [
  ['doc_type', 'Вид документа', d => d.doc_type],
  ['number', 'Номер', d => d.number],
  ['date', 'Дата', d => formatDate(d.date)],
  ['supplier_name', 'Поставщик', d => d.supplier.name],
  ['supplier_inn', 'ИНН поставщика', d => d.supplier.inn],
  ['supplier_kpp', 'КПП поставщика', d => d.supplier.kpp],
  ['buyer_name', 'Покупатель', d => d.buyer.name],
  ['buyer_inn', 'ИНН покупателя', d => d.buyer.inn],
  ['buyer_kpp', 'КПП покупателя', d => d.buyer.kpp],
  ['total_without_vat', 'Итого без НДС', d => d.totals.sum_without_vat, MONEY],
  ['total_vat', 'Итого НДС', d => d.totals.vat_sum, MONEY],
  ['total_with_vat', 'Итого с НДС', d => d.totals.sum_with_vat, MONEY],
];

export function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : (iso ?? '');
}

function flag(cell, messages) {
  cell.fill = YELLOW;
  cell.note = messages.join('\n');
}

function addLinesSheet(wb, title, columns, rows, issues) {
  const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map(({ key, header, width }) => ({ key, header, width }));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).eachCell(c => { c.fill = HEADER_FILL; });

  rows.forEach(({ line, i }, k) => {
    // Услуга записана только суммой (кол-во и цена — прочерк): для 1С ставим 1 × сумма
    const sumOnly = line.kind === 'услуга' && line.qty == null && line.price == null && line.sum_without_vat != null;
    const value = key => {
      if (key === 'n') return k + 1; // № — по порядку на этом листе: в 1С нумерация своя
      if (sumOnly && key === 'qty') return 1;
      if (sumOnly && key === 'price') return line.sum_without_vat;
      return line[key] ?? null;
    };
    const row = ws.addRow(Object.fromEntries(columns.map(c => [c.key, value(c.key)])));
    for (const c of columns) {
      const cell = row.getCell(c.key);
      if (c.numFmt) cell.numFmt = c.numFmt;
      const msgs = issues.filter(x => x.line === i && x.field === c.key).map(x => x.message);
      if (msgs.length) flag(cell, msgs);
      else if (sumOnly && (c.key === 'qty' || c.key === 'price')) {
        cell.note = 'В документе не указано (прочерк) — для 1С подставлено: 1 × сумма';
      }
    }
    // строка под вопросом (в т.ч. по полю, которого нет на листе) — подсветим номер
    if (issues.some(x => x.line === i)) row.getCell('n').fill = YELLOW;
  });
}

/** @returns {Promise<Buffer>} */
export async function buildWorkbook(doc, issues) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'invoice-ai-extractor';

  // --- Товары и Услуги: в 1С это разные вкладки поступления, поэтому и листы разные ---
  // Индекс строки i — сквозной по doc.lines: по нему замечания привязаны к ячейкам.
  const indexed = doc.lines.map((line, i) => ({ line, i }));
  const goods = indexed.filter(x => x.line.kind !== 'услуга');
  const services = indexed.filter(x => x.line.kind === 'услуга');
  if (goods.length || !services.length) addLinesSheet(wb, 'Товары', COLUMNS, goods, issues);
  if (services.length) {
    addLinesSheet(wb, 'Услуги', COLUMNS.filter(c => !['country', 'customs_decl', 'code'].includes(c.key)),
      services, issues);
  }

  // --- Документ ---
  const hs = wb.addWorksheet('Документ');
  hs.columns = [{ width: 22 }, { width: 60 }];
  for (const [field, label, get, numFmt] of HEADER_ROWS) {
    const row = hs.addRow([label, get(doc) ?? '']);
    row.getCell(1).font = { bold: true };
    if (numFmt) row.getCell(2).numFmt = numFmt;
    const msgs = issues.filter(x => x.line === null && x.field === field).map(x => x.message);
    if (msgs.length) flag(row.getCell(2), msgs);
  }

  hs.addRow([]);
  const msgs = uniqueMessages(issues);
  const title = hs.addRow([msgs.length ? `Проверить (${msgs.length})` : 'Замечаний нет ✅']);
  title.font = { bold: true };
  for (const m of msgs) hs.addRow(['', m]).getCell(2).fill = YELLOW;
  for (const w of doc.warnings ?? []) hs.addRow(['', `⚠️ ${w}`]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function fileName(doc) {
  const safe = s => String(s ?? '').replace(/[\\/:*?"<>|«»]/g, '').replace(/\s+/g, '_').slice(0, 40);
  const parts = [doc.doc_type, doc.number && `№${doc.number}`, formatDate(doc.date), doc.supplier?.name]
    .filter(Boolean).map(safe);
  return `${parts.join('_') || 'Накладная'}.xlsx`;
}
