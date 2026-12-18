// XML УПД в формате ФНС 5.03 (ON_NSCHFDOPPR) — для 1С: «Поступление» → «Загрузить» → «С компьютера».
// Из такого файла 1С создаёт поступление целиком: контрагент по ИНН, номер, дата, товары/услуги, НДС.
// Структура повторяет реальный файл 5.03 из Такском-Файлера, который 1С принимает.
// Где формат требует данных, которых нет на бумаге (подписант электронного документа), ставим нейтральные значения.
import { randomUUID } from 'node:crypto';
import { encodeCp1251 } from './cp1251.js';

// Единицы измерения → код ОКЕИ. Неизвестная единица — «0000» с названием как в документе (формат это допускает).
const OKEI = {
  'шт': '796', 'штук': '796', 'шт.': '796', 'кг': '166', 'г': '163', 'т': '168', 'л': '112',
  'м': '006', 'пог. м': '018', 'пог.м': '018', 'п.м': '018', 'м2': '055', 'м²': '055', 'кв.м': '055', 'кв. м': '055',
  'м3': '113', 'м³': '113', 'м^3': '113', 'куб.м': '113', 'куб. м': '113',
  'упак': '778', 'уп': '778', 'упак.': '778', 'компл': '839', 'к-т': '839', 'комплект': '839', 'набор': '704',
  'пар': '715', 'пара': '715', 'рул': '736', 'рулон': '736', 'ч': '356', 'час': '356',
  'усл': '876', 'усл.': '876', 'усл. ед': '876', 'усл.ед': '876', 'услуга': '876', 'ед': '642', 'ед.': '642',
};

// Страна → код ОКСМ (если в документе нет цифрового кода)
const OKSM = {
  'россия': '643', 'рф': '643', 'китай': '156', 'турция': '792', 'беларусь': '112', 'белоруссия': '112',
  'казахстан': '398', 'германия': '276', 'италия': '380', 'индия': '356', 'вьетнам': '704', 'корея': '410',
  'республика корея': '410', 'япония': '392', 'польша': '616', 'сша': '840', 'узбекистан': '860',
  'тайвань': '158', 'малайзия': '458', 'индонезия': '360', 'таиланд': '764', 'франция': '250', 'испания': '724',
};

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attrs = obj => Object.entries(obj)
  .filter(([, v]) => v !== undefined && v !== null && v !== '')
  .map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
const tag = (name, a = {}, children = '') => children
  ? `<${name}${attrs(a)}>${children}</${name}>`
  : `<${name}${attrs(a)} />`;

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const n2 = v => (isNum(v) ? v.toFixed(2) : undefined);
const nq = v => (isNum(v) ? String(Number(v.toFixed(11))) : undefined); // количество/цена: без лишних нулей
const ruDate = iso => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
};

/** «ИП Иванов Иван Иванович» → {Фамилия, Имя, Отчество} */
export function parseIpName(name) {
  const rest = String(name ?? '')
    .replace(/индивидуальный\s+предприниматель/i, '')
    .replace(/^\s*ИП\s+/i, '')
    .replace(/["«»]/g, '')
    .trim().split(/\s+/).filter(Boolean);
  const [Фамилия = 'Не указана', Имя = 'Не указано', ...other] = rest;
  return { Фамилия, Имя, Отчество: other.join(' ') || undefined };
}

function participant(tagName, p) {
  const inn = String(p.inn ?? '').replace(/\D/g, '');
  const id = inn.length === 12
    ? tag('СвИП', { ИННФЛ: inn }, tag('ФИО', parseIpName(p.name)))
    : tag('СвЮЛУч', { НаимОрг: p.name || 'Не указано', ИННЮЛ: inn || undefined, КПП: p.kpp || undefined });
  // Адрес — одной строкой, как делает Диадок: <Адрес><АдрИнф КодСтр="643" НаимСтран="РОССИЯ" АдрТекст="…"/></Адрес>
  const address = p.address?.trim()
    ? tag('Адрес', {}, tag('АдрИнф', { КодСтр: '643', НаимСтран: 'РОССИЯ', АдрТекст: p.address.trim() }))
    : '';
  return tag(tagName, {}, tag('ИдСв', {}, id) + address);
}

function vatXml(tagName, rate, sum) {
  return rate === 'без НДС' || rate === ''
    ? tag(tagName, {}, '<БезНДС>без НДС</БезНДС>')
    : tag(tagName, {}, `<СумНал>${n2(sum ?? 0)}</СумНал>`);
}

function line(l, i) {
  const service = l.kind === 'услуга';
  const sumOnly = service && !isNum(l.qty) && !isNum(l.price) && isNum(l.sum_without_vat);
  const qty = sumOnly ? 1 : l.qty;
  const price = sumOnly ? l.sum_without_vat : l.price;
  const unit = String(l.unit ?? '').trim();
  const okei = unit ? (OKEI[unit.toLowerCase()] ?? '0000') : undefined;
  const rate = l.vat_rate || 'без НДС';
  const vat = isNum(l.vat_sum) ? l.vat_sum : 0;
  const withVat = isNum(l.sum_with_vat) ? l.sum_with_vat : (isNum(l.sum_without_vat) ? l.sum_without_vat + vat : undefined);

  const countryCode = /^\d{3}$/.test(l.country_code ?? '') ? l.country_code : OKSM[String(l.country ?? '').trim().toLowerCase()];
  const imported = countryCode && countryCode !== '643';
  return tag('СведТов', {
    НомСтр: i + 1,
    НаимТов: l.name || 'Без наименования',
    ОКЕИ_Тов: okei,
    НаимЕдИзм: unit || undefined,
    КолТов: nq(qty),
    ЦенаТов: nq(price),
    СтТовБезНДС: n2(l.sum_without_vat),
    НалСт: rate,
    СтТовУчНал: n2(withVat),
  }, [
    imported ? tag('СвДТ', { КодПроисх: countryCode, НомерДТ: l.customs_decl || undefined }) : '',
    // 1 — товар (имущество), 3 — услуга: по этому признаку 1С раскладывает строки по вкладкам
    tag('ДопСведТов', { ПрТовРаб: service ? '3' : '1', АртикулТов: l.code || undefined }),
    tag('Акциз', {}, '<БезАкциз>без акциза</БезАкциз>'),
    vatXml('СумНал', rate, vat),
  ].join(''));
}

/**
 * @param {object} doc документ из recognize()
 * @param {Date} [now]
 * @returns {{fileName: string, buffer: Buffer, xml: string}}
 */
export function buildUpdXml(doc, now = new Date()) {
  // Счёт-фактура есть только у УПД со статусом 1 и у счёта-фактуры; накладная, акт, УПД-2 — только передаточный документ
  const isInvoice = (doc.doc_type === 'УПД' && doc.upd_status !== '2') || doc.doc_type === 'Счёт-фактура';
  const func = isInvoice ? 'СЧФДОП' : 'ДОП';
  const docName = {
    'УПД': 'Универсальный передаточный документ', 'ТОРГ-12': 'Товарная накладная',
    'Товарная накладная': 'Товарная накладная', 'Акт': 'Акт', 'Счёт-фактура': 'Счет-фактура',
  }[doc.doc_type] ?? 'Документ об отгрузке';
  const date = ruDate(doc.date);
  const number = doc.number || 'б/н';

  const pad = x => String(x).padStart(2, '0');
  const today = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`;
  const time = `${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`;
  const ymd = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;

  // Имя файла: ON_NSCHFDOPPR_<получатель>_<отправитель>_<дата>_<GUID>_… — идентификаторов ЭДО нет, берём ИНН
  const id = `ON_NSCHFDOPPR_${doc.buyer.inn || '0'}_${doc.supplier.inn || '0'}_${ymd}_${randomUUID().toUpperCase()}_0_0_0_0_0_00`;

  const lines = doc.lines ?? [];
  const sum = key => lines.reduce((a, l) => a + (isNum(l[key]) ? l[key] : 0), 0);
  const t = doc.totals ?? {};
  const totalNoVat = isNum(t.sum_without_vat) ? t.sum_without_vat : sum('sum_without_vat');
  const totalVat = isNum(t.vat_sum) ? t.vat_sum : sum('vat_sum');
  const totalWithVat = isNum(t.sum_with_vat) ? t.sum_with_vat : totalNoVat + totalVat;
  const noVat = lines.every(l => !l.vat_rate || l.vat_rate === 'без НДС');

  const hasGoods = lines.some(l => l.kind !== 'услуга');
  const hasServices = lines.some(l => l.kind === 'услуга');
  const operation = hasGoods && hasServices ? 'Товары переданы, услуги оказаны'
    : hasServices ? 'Услуги оказаны в полном объеме' : 'Товары переданы';

  const s = doc.supplier;
  const sellerTitle = `${s.name || ''}${s.inn ? `, ИНН${s.kpp ? '/КПП' : ''} ${s.inn}${s.kpp ? `/${s.kpp}` : ''}` : ''}`;

  const xml = '<?xml version="1.0" encoding="windows-1251"?>' + tag('Файл', {
    ИдФайл: id, ВерсФорм: '5.03', ВерсПрог: 'invoice-ai-extractor 1.0',
  }, tag('Документ', {
    КНД: '1115131',
    Функция: func,
    ПоФактХЖ: 'Документ об отгрузке товаров (выполнении работ), передаче имущественных прав (документ об оказании услуг)',
    НаимДокОпр: docName,
    ДатаИнфПр: today,
    ВремИнфПр: time,
    НаимЭконСубСост: sellerTitle || undefined,
  }, [
    tag('СвСчФакт', { НомерДок: number, ДатаДок: date }, [
      participant('СвПрод', doc.supplier),
      tag('ДокПодтвОтгрНом', { РеквНаимДок: docName, РеквНомерДок: number, РеквДатаДок: date }),
      participant('СвПокуп', doc.buyer),
      tag('ДенИзм', { КодОКВ: '643', НаимОКВ: 'Российский рубль' }),
    ].join('')),
    tag('ТаблСчФакт', {}, [
      ...lines.map(line),
      tag('ВсегоОпл', { СтТовБезНДСВсего: n2(totalNoVat), СтТовУчНалВсего: n2(totalWithVat) },
        noVat ? tag('СумНалВсего', {}, '<БезНДС>без НДС</БезНДС>') : tag('СумНалВсего', {}, `<СумНал>${n2(totalVat)}</СумНал>`)),
    ].join('')),
    tag('СвПродПер', {}, tag('СвПер', { СодОпер: operation, ДатаПер: date }, '<БезДокОснПер>1</БезДокОснПер>')),
    // Подписант обязателен по формату. ФИО подписантов мы с бумаги не переносим (осознанное решение: персональные данные не переносим) —
    // ставим нейтральное значение; файл загружается в 1С как неподписанный.
    tag('Подписант', { Должн: 'Не указана', ДатаПодДок: today, СпосПодтПолном: '1' },
      tag('ФИО', { Фамилия: 'Не указана', Имя: 'Не указано' })),
  ].join('')));

  return { fileName: `${id}.xml`, buffer: encodeCp1251(xml), xml };
}
