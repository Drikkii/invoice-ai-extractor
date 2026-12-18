import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUpdXml, parseIpName } from '../src/xmlupd.js';
import { encodeCp1251 } from '../src/cp1251.js';

const dec = b => new TextDecoder('windows-1251').decode(b);

/** Проверка, что XML правильно вложен (каждый открытый тег закрыт по порядку). */
function assertWellFormed(xml) {
  const stack = [];
  for (const m of xml.matchAll(/<(\/?)([^\s>/?!]+)[^>]*?(\/?)>/g)) {
    const [, close, name, self] = m;
    if (close) assert.equal(stack.pop(), name, `закрыт не тот тег: ${name}`);
    else if (!self) stack.push(name);
  }
  assert.deepEqual(stack, [], 'остались незакрытые теги');
}

const baseDoc = () => ({
  doc_type: 'УПД', upd_status: '1', number: 'МК-17', date: '2026-10-28',
  supplier: { name: 'ООО "Ромашка & Ко"', inn: '7707083893', kpp: '773601001', address: '101000, Москва г, Примерная ул, д. 1' },
  buyer: { name: 'ООО «Вектор Плюс»', inn: '7810559262', kpp: '781001001', address: '' },
  lines: [
    { n: 1, kind: 'товар', name: 'Профиль LED <золото>', code: 'HW-005', unit: 'шт', qty: 2, price: 1350.61,
      sum_without_vat: 2701.22, vat_rate: '22%', vat_sum: 594.27, sum_with_vat: 3295.49,
      country: 'КИТАЙ', country_code: '156', customs_decl: '10000000/010125/0000001' },
    { n: 2, kind: 'услуга', name: 'Услуга резки', code: '', unit: '', qty: null, price: null,
      sum_without_vat: 81.97, vat_rate: '22%', vat_sum: 18.03, sum_with_vat: 100, country: '', country_code: '', customs_decl: '' },
  ],
  totals: { sum_without_vat: 2783.19, vat_sum: 612.3, sum_with_vat: 3395.49 }, doubtful: [], warnings: [],
});

test('cp1251: кириллица, №, «», разложенная «й»', () => {
  const s = 'Счёт № 5 «Ёлка» Мой';
  assert.equal(dec(encodeCp1251(s)), s);
  assert.equal(dec(encodeCp1251('Мой')), 'Мой'); // «и» + знак краткости → «й»
  assert.equal(dec(encodeCp1251('m³')), 'm?');       // нет в 1251 → «?»
});

test('XML УПД: структура, кодировка, экранирование, суммы', () => {
  const { buffer, fileName, xml } = buildUpdXml(baseDoc(), new Date('2026-11-03T13:33:31'));
  assert.match(fileName, /^ON_NSCHFDOPPR_7810559262_7707083893_20261103_[0-9A-F-]{36}_0_0_0_0_0_00\.xml$/);
  assert.equal(dec(buffer), xml);
  assertWellFormed(xml);
  assert.match(xml, /^<\?xml version="1.0" encoding="windows-1251"\?><Файл /);
  assert.match(xml, /ВерсФорм="5.03"/);
  assert.match(xml, /Функция="СЧФДОП"/);
  assert.match(xml, /<СвСчФакт НомерДок="МК-17" ДатаДок="28.10.2026">/);
  assert.match(xml, /НаимОрг="ООО &quot;Ромашка &amp; Ко&quot;"/);
  assert.match(xml, /<\/ИдСв><Адрес><АдрИнф КодСтр="643" НаимСтран="РОССИЯ" АдрТекст="101000, Москва г, Примерная ул, д. 1" \/><\/Адрес><\/СвПрод>/);
  assert.match(xml, /<СвПокуп><ИдСв><СвЮЛУч[^>]*\/><\/ИдСв><\/СвПокуп>/); // пустой адрес — элемента нет
  assert.match(xml, /НаимТов="Профиль LED &lt;золото&gt;"/);
  assert.match(xml, /ОКЕИ_Тов="796" НаимЕдИзм="шт" КолТов="2" ЦенаТов="1350.61" СтТовБезНДС="2701.22" НалСт="22%"/);
  assert.match(xml, /<СвДТ КодПроисх="156" НомерДТ="10000000\/010125\/0000001" \/>/);
  assert.match(xml, /<ДопСведТов ПрТовРаб="1" АртикулТов="HW-005" \/>/);
  // услуга без количества: 1 × сумма, признак услуги
  assert.match(xml, /НаимТов="Услуга резки" КолТов="1" ЦенаТов="81.97" СтТовБезНДС="81.97"/);
  assert.match(xml, /<ДопСведТов ПрТовРаб="3" \/>/);
  assert.match(xml, /<ВсегоОпл СтТовБезНДСВсего="2783.19" СтТовУчНалВсего="3395.49"><СумНалВсего><СумНал>612.30<\/СумНал>/);
  assert.match(xml, /СодОпер="Товары переданы, услуги оказаны"/);
});

test('XML: ИП без НДС, акт → только передаточный документ (ДОП)', () => {
  const doc = baseDoc();
  doc.doc_type = 'Акт';
  doc.upd_status = '';
  doc.supplier = { name: 'ИП ПЕТРОВ ПЁТР ПЕТРОВИЧ', inn: '772615983433', kpp: '' };
  doc.lines = [{ n: 1, kind: 'услуга', name: 'Монтаж', code: '', unit: 'шт', qty: 1, price: 42800, sum_without_vat: 42800,
    vat_rate: 'без НДС', vat_sum: null, sum_with_vat: 42800, country: '', country_code: '', customs_decl: '' }];
  doc.totals = { sum_without_vat: 42800, vat_sum: null, sum_with_vat: 42800 };
  const { xml } = buildUpdXml(doc);
  assertWellFormed(xml);
  assert.match(xml, /Функция="ДОП"/);
  assert.match(xml, /НаимДокОпр="Акт"/);
  assert.match(xml, /<СвИП ИННФЛ="772615983433"><ФИО Фамилия="ПЕТРОВ" Имя="ПЁТР" Отчество="ПЕТРОВИЧ" \/><\/СвИП>/);
  assert.match(xml, /НалСт="без НДС"/);
  assert.match(xml, /<СумНал><БезНДС>без НДС<\/БезНДС><\/СумНал>/);
  assert.match(xml, /<СумНалВсего><БезНДС>без НДС<\/БезНДС><\/СумНалВсего>/);
  assert.match(xml, /СодОпер="Услуги оказаны в полном объеме"/);
});

test('УПД со статусом 2 — ДОП; имя ИП разбирается из разных написаний', () => {
  const doc = baseDoc();
  doc.upd_status = '2';
  assert.match(buildUpdXml(doc).xml, /Функция="ДОП"/);
  assert.deepEqual(parseIpName('Индивидуальный предприниматель Иванова Мария Сергеевна'),
    { Фамилия: 'Иванова', Имя: 'Мария', Отчество: 'Сергеевна' });
  assert.deepEqual(parseIpName('ИП Орлова А.В.'), { Фамилия: 'Орлова', Имя: 'А.В.', Отчество: undefined });
});
