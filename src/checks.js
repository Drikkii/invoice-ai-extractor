// Проверки распознанной накладной — в коде, без ИИ.
// Каждая проблема: { line: индекс строки или null (шапка/итоги), field, message }.
import { validateInn, validateKpp } from './inn.js';

const RATE = { '22%': 0.22, '20%': 0.2, '10%': 0.1, '7%': 0.07, '5%': 0.05, '0%': 0, 'без НДС': 0 };

const near = (a, b, tol) => Math.abs(a - b) <= tol + 1e-9;
const isNum = v => typeof v === 'number' && Number.isFinite(v);
export const money = v => (isNum(v)
  ? v.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : '—');

const LINE_LABEL = {
  kind: 'товар или услуга', name: 'наименование', code: 'артикул', unit: 'ед. изм.', qty: 'количество', price: 'цена',
  sum_without_vat: 'сумма без НДС', vat_rate: 'ставка НДС', vat_sum: 'НДС', sum_with_vat: 'сумма с НДС',
  country: 'страна происхождения', customs_decl: 'номер ТД',
};
const HEADER_LABEL = {
  doc_type: 'вид документа', number: 'номер', date: 'дата',
  supplier_name: 'поставщик', supplier_inn: 'ИНН поставщика', supplier_kpp: 'КПП поставщика',
  buyer_name: 'покупатель', buyer_inn: 'ИНН покупателя', buyer_kpp: 'КПП покупателя',
  total_without_vat: 'итог без НДС', total_vat: 'итог НДС', total_with_vat: 'итог с НДС',
};

/** @param {object} doc результат recognize() @param {Date} [today] */
export function checkDocument(doc, today = new Date()) {
  const issues = [];
  // repeat = то же замечание для ещё одной ячейки: в Excel подсветить, в списке не повторять
  const add = (line, field, message, repeat = false) => issues.push({ line, field, message, repeat });

  // --- Шапка ---
  if (!doc.number) add(null, 'number', 'не найден номер документа');
  checkDate(doc.date, today, add);
  // КПП поставщика обязателен только в счёте-фактуре/УПД; в актах и ТОРГ-12 его часто нет — это не ошибка.
  // КПП покупателя (это клиент бухгалтера) для загрузки не нужен — не придираемся.
  const kppRequired = ['УПД', 'Счёт-фактура'].includes(doc.doc_type);
  for (const [who, p] of [['supplier', doc.supplier], ['buyer', doc.buyer]]) {
    const label = who === 'supplier' ? 'поставщика' : 'покупателя';
    if (!p.name) add(null, `${who}_name`, `не найдено название ${label}`);
    const inn = validateInn(p.inn);
    if (!inn.ok) add(null, `${who}_inn`, `ИНН ${label}: ${inn.reason}`);
    const kpp = validateKpp(p.kpp);
    if (!kpp.ok) add(null, `${who}_kpp`, `КПП ${label}: ${kpp.reason}`);
    if (who === 'supplier' && kppRequired && inn.ok && inn.kind === 'org' && !p.kpp) {
      add(null, 'supplier_kpp', 'у организации-поставщика не найден КПП');
    }
  }
  for (const f of doc.doubtful ?? []) {
    add(null, f, `нечётко видно: ${HEADER_LABEL[f] ?? f}`);
  }

  // --- Строки ---
  if (!doc.lines?.length) add(null, 'lines', 'не найдено ни одной товарной строки');
  doc.lines?.forEach((l, i) => {
    const n = `стр. ${l.n ?? i + 1}`;
    // У услуг количество и цену часто не пишут (прочерк) — достаточно суммы
    const sumOnlyService = l.kind === 'услуга' && !isNum(l.qty) && !isNum(l.price) && isNum(l.sum_without_vat);
    for (const f of sumOnlyService ? ['sum_without_vat'] : ['qty', 'price', 'sum_without_vat']) {
      if (!isNum(l[f])) add(i, f, `${n}: не распознано поле «${LINE_LABEL[f]}»`);
    }
    if (isNum(l.qty) && isNum(l.price) && isNum(l.sum_without_vat)) {
      const calc = l.qty * l.price;
      // цена округлена до копеек → допускаем погрешность до полкопейки на единицу
      if (!near(calc, l.sum_without_vat, 0.01 + Math.abs(l.qty) * 0.005)) {
        add(i, 'sum_without_vat',
          `${n}: количество × цена = ${money(calc)}, а в документе ${money(l.sum_without_vat)}`);
      }
    }
    if (!l.vat_rate) add(i, 'vat_rate', `${n}: не указана ставка НДС`);
    const rate = RATE[l.vat_rate];
    if (rate !== undefined && isNum(l.sum_without_vat)) {
      const vat = isNum(l.vat_sum) ? l.vat_sum : 0;
      if (!near(l.sum_without_vat * rate, vat, 0.02)) {
        add(i, 'vat_sum',
          `${n}: НДС ${l.vat_rate} от ${money(l.sum_without_vat)} = ${money(l.sum_without_vat * rate)}, а в документе ${money(vat)}`);
      }
    }
    if (isNum(l.sum_without_vat) && isNum(l.sum_with_vat)) {
      const vat = isNum(l.vat_sum) ? l.vat_sum : 0;
      if (!near(l.sum_without_vat + vat, l.sum_with_vat, 0.01)) {
        add(i, 'sum_with_vat',
          `${n}: сумма без НДС + НДС = ${money(l.sum_without_vat + vat)}, а в документе ${money(l.sum_with_vat)}`);
      }
    }
    // Импортный товар: в счёте-фактуре/УПД должен быть номер ТД (графа 11)
    if (l.kind !== 'услуга' && l.country && !/^(росси|рф\b|643)/i.test(l.country.trim()) && !l.customs_decl) {
      add(i, 'customs_decl', `${n}: страна происхождения «${l.country}», но не найден номер таможенной декларации`);
    }
    // Все сомнения ИИ по строке — одним замечанием, но каждое поле подсветится в Excel
    const unsure = [...new Set((l.doubtful ?? []).filter(f => f !== 'kind'))];
    if (l.doubtful?.includes('kind')) {
      // пояснение (note) общее на строку — покажем его один раз: здесь, если других сомнений нет
      add(i, 'kind', `${n}: уточните, товар это или услуга (сейчас — ${l.kind}, лист «${l.kind === 'услуга' ? 'Услуги' : 'Товары'}»)` +
        `${l.note && !unsure.length ? ` — ${l.note}` : ''}`);
    }
    if (unsure.length) {
      const msg = `${n}: нечётко видно ${unsure.map(f => `«${LINE_LABEL[f] ?? f}»`).join(', ')}${l.note ? ` — ${l.note}` : ''}`;
      for (const f of unsure) add(i, f, msg, unsure.length > 1 && f !== unsure[0]);
    }
  });

  // --- Итоги = сумма строк ---
  const t = doc.totals ?? {};
  const sum = key => (doc.lines ?? []).reduce((a, l) => a + (isNum(l[key]) ? l[key] : 0), 0);
  for (const [key, field, label] of [
    ['sum_without_vat', 'total_without_vat', 'без НДС'],
    ['vat_sum', 'total_vat', 'НДС'],
    ['sum_with_vat', 'total_with_vat', 'с НДС'],
  ]) {
    if (isNum(t[key]) && doc.lines?.length && !near(sum(key), t[key], 0.05)) {
      add(null, field, `итог ${label}: сумма строк ${money(sum(key))}, а в документе ${money(t[key])}`);
    }
  }

  return issues;
}

/** Замечания для показа человеку — без повторов одного и того же текста. */
export function uniqueMessages(issues) {
  return [...new Set(issues.filter(x => !x.repeat).map(x => x.message))];
}

function checkDate(date, today, add) {
  if (!date) return add(null, 'date', 'не найдена дата документа');
  const d = new Date(`${date}T00:00:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(d.getTime())) {
    return add(null, 'date', `непонятная дата «${date}»`);
  }
  if (d > today) add(null, 'date', 'дата документа в будущем');
  const yearAgo = new Date(today);
  yearAgo.setFullYear(today.getFullYear() - 1);
  if (d < yearAgo) add(null, 'date', 'документу больше года — проверьте дату');
}
