// Распознавание накладной (ТОРГ-12, УПД, счёт-фактура) через Claude API.
// ИИ только переписывает данные с документа и отмечает сомнительные места.
// Арифметику и ИНН проверяет код (src/checks.js), а не ИИ.
import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';

export const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
const EFFORT = process.env.CLAUDE_EFFORT || 'high';

// $ за 1 млн токенов (вход / выход) — для замера стоимости одного документа на пилоте.
const PRICES = {
  'claude-sonnet-5-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-opus-5-5': [4, 20],
};

const LINE_FIELDS = ['name', 'code', 'unit', 'qty', 'price', 'sum_without_vat', 'vat_rate', 'vat_sum', 'sum_with_vat',
  'country', 'country_code', 'customs_decl'];
const DOUBTFUL_LINE_FIELDS = ['kind', ...LINE_FIELDS];
const HEADER_FIELDS = ['doc_type', 'number', 'date', 'supplier_name', 'supplier_inn', 'supplier_kpp',
  'buyer_name', 'buyer_inn', 'buyer_kpp', 'total_without_vat', 'total_vat', 'total_with_vat'];
export const VAT_RATES = ['22%', '20%', '10%', '7%', '5%', '0%', 'без НДС'];

const str = { type: 'string' };
const num = { type: ['number', 'null'] };

const DOC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['doc_type', 'upd_status', 'number', 'date', 'supplier', 'buyer', 'lines', 'totals', 'doubtful', 'warnings'],
  properties: {
    doc_type: { type: 'string', enum: ['УПД', 'ТОРГ-12', 'Счёт-фактура', 'Товарная накладная', 'Акт', 'Другое'] },
    upd_status: { type: 'string', enum: ['1', '2', ''],
      description: 'Для УПД — цифра в поле «Статус» (1 — счёт-фактура и передаточный документ, 2 — только передаточный); иначе пустая строка' },
    number: str,
    date: { type: 'string', description: 'Дата документа в формате ГГГГ-ММ-ДД, пустая строка если не видно' },
    supplier: party(),
    buyer: party(),
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['n', 'kind', ...LINE_FIELDS, 'doubtful', 'note'],
        properties: {
          n: { type: 'integer', description: 'Номер строки по документу' },
          kind: { type: 'string', enum: ['товар', 'услуга'],
            description: 'товар — материальная вещь (на склад); услуга — работы, доставка, транспорт, монтаж, ' +
              'разгрузка, аренда, связь и т.п. Если неочевидно (например «изготовление … по ТЗ» в товарной накладной) — ' +
              'выбери более вероятное и добавь kind в doubtful' },
          name: { type: 'string', description: 'Наименование товара/услуги точно как в документе' },
          code: { type: 'string', description: 'Код/артикул товара, пустая строка если нет' },
          unit: { type: 'string', description: 'Единица измерения как в документе (шт, кг, упак …)' },
          qty: num,
          price: { type: ['number', 'null'], description: 'Цена за единицу БЕЗ НДС' },
          sum_without_vat: num,
          vat_rate: { type: 'string', enum: [...VAT_RATES, ''] },
          vat_sum: num,
          sum_with_vat: num,
          country: { type: 'string',
            description: 'Страна происхождения товара (графа 10а УПД) названием, как в документе; пустая строка если нет или прочерк' },
          country_code: { type: 'string',
            description: 'Цифровой код страны (графа 10 УПД, например 156), только цифры; пустая строка если нет' },
          customs_decl: { type: 'string',
            description: 'Регистрационный номер таможенной декларации или партии товара (графа 11 УПД); пустая строка если нет или прочерк' },
          doubtful: { type: 'array', items: { type: 'string', enum: DOUBTFUL_LINE_FIELDS },
            description: 'Поля этой строки, которые плохо видно или в которых ты не уверен' },
          note: { type: 'string', description: 'Короткое пояснение к сомнениям, иначе пустая строка' },
        },
      },
    },
    totals: {
      type: 'object',
      additionalProperties: false,
      required: ['sum_without_vat', 'vat_sum', 'sum_with_vat'],
      properties: { sum_without_vat: num, vat_sum: num, sum_with_vat: num },
    },
    doubtful: { type: 'array', items: { type: 'string', enum: HEADER_FIELDS },
      description: 'Поля шапки и итогов, в которых ты не уверен' },
    warnings: { type: 'array', items: str,
      description: 'Проблемы с самим фото: обрезан край, нет страницы, размыто и т.п. Не про арифметику.' },
  },
};

// В одном файле клиенты часто присылают несколько УПД подряд — каждый документ отдельно.
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['documents', 'skipped'],
  properties: {
    documents: { type: 'array', items: DOC_SCHEMA },
    skipped: { type: 'array', items: str,
      description: 'Что в файлах было, но не является накладной/УПД/актом и не перенесено (доверенность, письмо, счёт на оплату…)' },
  },
};

function party() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'inn', 'kpp', 'address'],
    properties: {
      name: { type: 'string', description: 'Название организации или ИП (без ФИО сотрудников)' },
      inn: { type: 'string', description: 'Только цифры, пустая строка если не видно' },
      kpp: { type: 'string', description: 'Только знаки КПП, пустая строка если нет' },
      address: { type: 'string', description: 'Адрес одной строкой, как в документе (без банковских реквизитов); пустая строка если нет' },
    },
  };
}

const SYSTEM = `Ты переносишь данные с бумажных первичных документов (УПД, ТОРГ-12, счёт-фактура, товарная накладная, акт) для загрузки в 1С:Бухгалтерию.
На вход — один или несколько файлов (фото или PDF, в PDF может быть много страниц). Файлы идут по порядку.

Сколько документов:
- Один документ может занимать несколько страниц или файлов («Лист 2», продолжение таблицы, итог на последней странице) — это ОДИН элемент documents.
- Если в файлах несколько разных документов (разные номера/даты/поставщики — например три УПД подряд в одном PDF), верни каждый отдельным элементом documents в порядке следования.
- Доверенности, письма, счета на оплату и прочее, что не является накладной/УПД/актом, — не переноси, перечисли в skipped.

Правила:
- Переписывай ровно то, что напечатано или написано. Ничего не придумывай и не пересчитывай: если число не видно, ставь null и добавляй поле в doubtful.
- Если символ читается неоднозначно (3/8, 1/7, 0/6, запятая/точка), запиши наиболее вероятный вариант и обязательно добавь поле в doubtful с пояснением в note.
- doubtful и note — только про то, насколько уверенно ты ПРОЧИТАЛ значение (размыто, перекрыто, исправлено от руки). Арифметику (количество × цена, НДС, итоги) не проверяй и не комментируй — это делает программа после тебя. Если всё чётко напечатано, но не сходится — просто перепиши как есть.
- Числа — обычными числами с точкой как разделителем дробной части, без пробелов и знака рубля.
- price — цена за единицу без НДС; sum_without_vat — стоимость без НДС; vat_sum — сумма НДС; sum_with_vat — стоимость с НДС.
- Для каждой строки укажи kind: товар или услуга — в 1С они загружаются на разные вкладки поступления.
- В lines — только строки таблицы с товарами и услугами. Строки «Итого», «Всего по накладной», «Итого по странице» в lines не включай; итог документа — в totals.
- Если строка таблицы продолжается на следующей странице, это одна строка.
- Если у услуги в документе нет количества и цены (стоит прочерк, есть только сумма) — qty и price = null, это нормально, в doubtful не добавляй.
- Поставщик (продавец, исполнитель, грузоотправитель-продавец) — supplier; покупатель (заказчик, грузополучатель-покупатель) — buyer.
- Название ИП пиши как в документе (это название контрагента). ФИО подписантов, кладовщиков, водителей, паспортные данные не выписывай.
- Если чего-то не хватает (обрезан край, нет страницы с итогами) — напиши в warnings этого документа.`;

let client;
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY.includes('...')) {
    throw new Error('NO_API_KEY');
  }
  client ??= new Anthropic();
  return client;
}

/** Сжимает фото: поворот по EXIF, длинная сторона до 2000 px, JPEG. */
export async function prepareImage(buffer) {
  return sharp(buffer)
    .rotate()
    .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
}

/**
 * Общий вызов Claude: файлы (фото/PDF) + инструкция → JSON строго по схеме.
 * @param {{kind: 'image'|'pdf', data: Buffer}[]} pages
 * @returns {Promise<{data: object, usage: object, costUsd: number|null, model: string}>}
 */
export async function extractWithClaude(pages, { system, schema, task }) {
  const content = [];
  for (const [i, p] of pages.entries()) {
    content.push({ type: 'text', text: `Файл ${i + 1} из ${pages.length} (${p.kind === 'pdf' ? 'PDF' : 'фото'}):` });
    if (p.kind === 'pdf') {
      content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.data.toString('base64') } });
    } else {
      const jpeg = await prepareImage(p.data);
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } });
    }
  }
  content.push({ type: 'text', text: task });

  const params = {
    model: MODEL,
    max_tokens: 32000,
    system,
    messages: [{ role: 'user', content }],
    output_config: { effort: EFFORT, format: { type: 'json_schema', schema } },
  };
  // У Haiku нет серверного запасного варианта при отказе — параметр только для Sonnet/Opus.
  if (!MODEL.startsWith('claude-haiku')) {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }

  const response = await getClient().beta.messages.stream(params).finalMessage();

  if (response.stop_reason === 'refusal') throw new Error('REFUSAL');
  if (response.stop_reason === 'max_tokens') throw new Error('TOO_LONG');
  const text = response.content.find(b => b.type === 'text')?.text;
  if (!text) throw new Error('EMPTY_RESPONSE');

  const price = PRICES[response.model] ?? PRICES[MODEL];
  const u = response.usage;
  const costUsd = price
    ? ((u.input_tokens + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.1) * price[0]
      + u.output_tokens * price[1]) / 1e6
    : null;

  return { data: JSON.parse(text), usage: u, costUsd, model: response.model };
}

/**
 * Накладные/УПД/акты: каждый документ отдельно.
 * @returns {Promise<{docs: object[], skipped: string[], usage: object, costUsd: number|null, model: string}>}
 */
export async function recognize(pages) {
  const { data, ...meta } = await extractWithClaude(pages, {
    system: SYSTEM, schema: SCHEMA, task: 'Перенеси данные документов по схеме.',
  });
  return { docs: data.documents, skipped: data.skipped, ...meta };
}
