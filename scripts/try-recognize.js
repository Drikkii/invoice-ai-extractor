// Распознать файл(ы) из консоли — для проверки на реальных фото и сканах.
// Запуск: node scripts/try-recognize.js фото1.jpg [фото2.jpg …]
// Результат: сводка в консоли + Excel рядом с первым файлом.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { recognize } from '../src/recognize.js';
import { checkDocument, uniqueMessages } from '../src/checks.js';
import { buildWorkbook, fileName } from '../src/export1c.js';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('Укажите файл: node scripts/try-recognize.js фото.jpg');
  process.exit(1);
}

const started = Date.now();
const pages = files.map(f => ({ kind: f.toLowerCase().endsWith('.pdf') ? 'pdf' : 'image', data: readFileSync(f) }));
const { docs, skipped, usage, costUsd, model } = await recognize(pages);

for (const doc of docs) {
  const issues = checkDocument(doc);
  console.log(JSON.stringify(doc, null, 2));
  const msgs = uniqueMessages(issues);
  console.log(msgs.length ? `\nЗамечания (${msgs.length}):` : '\nЗамечаний нет');
  for (const m of msgs) console.log(' •', m);
  const out = path.join(path.dirname(files[0]), fileName(doc));
  writeFileSync(out, await buildWorkbook(doc, issues));
  console.log(`Excel: ${out}\n`);
}
if (skipped.length) console.log('Пропущено:', skipped.join('; '));
console.log(`${model}: документов ${docs.length}, ${((Date.now() - started) / 1000).toFixed(1)} с, ` +
  `вход ${usage.input_tokens} / выход ${usage.output_tokens} токенов, ≈ $${costUsd?.toFixed(4)}`);
