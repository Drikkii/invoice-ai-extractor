// Проверка ИНН по контрольному числу (алгоритм ФНС).
// 10 цифр — организация, 12 цифр — ИП / физлицо.

const W10 = [2, 4, 10, 3, 5, 9, 4, 6, 8];
const W11 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
const W12 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];

function checkDigit(digits, weights) {
  const sum = weights.reduce((acc, w, i) => acc + w * digits[i], 0);
  return (sum % 11) % 10;
}

/** @returns {{ok: boolean, kind?: 'org'|'person', reason?: string}} */
export function validateInn(raw) {
  const inn = String(raw ?? '').replace(/\s/g, '');
  if (!inn) return { ok: false, reason: 'ИНН не указан' };
  if (!/^\d+$/.test(inn)) return { ok: false, reason: 'в ИНН должны быть только цифры' };
  const d = [...inn].map(Number);
  if (inn.length === 10) {
    return checkDigit(d, W10) === d[9]
      ? { ok: true, kind: 'org' }
      : { ok: false, reason: 'не сходится контрольное число ИНН' };
  }
  if (inn.length === 12) {
    return checkDigit(d, W11) === d[10] && checkDigit(d, W12) === d[11]
      ? { ok: true, kind: 'person' }
      : { ok: false, reason: 'не сходится контрольное число ИНН' };
  }
  return { ok: false, reason: `в ИНН ${inn.length} цифр, а должно быть 10 или 12` };
}

export function validateKpp(raw) {
  const kpp = String(raw ?? '').replace(/\s/g, '');
  if (!kpp) return { ok: true }; // у ИП КПП нет — это нормально
  return /^\d{4}[\dA-Z]{2}\d{3}$/.test(kpp)
    ? { ok: true }
    : { ok: false, reason: 'КПП должен состоять из 9 знаков' };
}
