import Papa from 'papaparse';
import type { Person } from './familyData';

const numbers = [
  'manualX',
  'manualY',
  'edgeWidth',
  'nodeScale',
  'cardWidth',
  'cardHeight',
  'cardFontSize',
  'cardBorderWidth',
  'cardBorderRadius',
];
const columns = [
  'id',
  'name',
  'gender',
  'fatherId',
  'branch',
  'motherName',
  'fatherName',
  'birthDate',
  'deathDate',
  'notes',
  'leafColor',
  'edgeColor',
  'cardBgColor',
  'cardTextColor',
  'cardBorderColor',
  ...numbers,
];

function invalid(): never {
  throw new Error('راجع صيغة الملف والمعرّفات وعلاقات الأب والقيم الرقمية قبل الاستيراد');
}

export function parseTreeFile(text: string, json: boolean): Person[] {
  if (text.includes('\0')) invalid();
  const input = text.replace(/^\uFEFF/, '');
  let rows: unknown;
  if (json) rows = JSON.parse(input);
  else {
    const parsed = Papa.parse<Record<string, string>>(input, {
      header: true,
      skipEmptyLines: 'greedy',
      delimitersToGuess: [',', ';', '\t'],
      transformHeader: (key) => {
        const aliases = new Map([
          ['الاسم', 'name'],
          ['X', 'manualX'],
          ['Y', 'manualY'],
          ['x', 'manualX'],
          ['y', 'manualY'],
        ]);
        return aliases.get(key.trim()) ?? key.trim();
      },
    });
    if (parsed.errors.length || parsed.meta.fields?.some((k) => !columns.includes(k))) invalid();
    rows = parsed.data;
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 25000) invalid();
  const ids = new Set<string>();
  const records = rows.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) invalid();
    for (const [key, value] of Object.entries(row)) {
      if (!columns.includes(key) || (typeof value === 'string' && value.includes('\0'))) invalid();
      if (numbers.includes(key)) {
        if (value == null || value === '') {
          delete row[key];
          continue;
        }
        if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) invalid();
        if (!Number.isFinite(Number(value))) invalid();
        row[key] = Number(value);
      } else if (value != null && typeof value !== 'string') invalid();
    }
    if (
      !row.id?.trim() ||
      row.id !== row.id.trim() ||
      ids.has(row.id) ||
      !row.name?.trim() ||
      typeof row.fatherId !== 'string' ||
      row.fatherId !== row.fatherId.trim() ||
      typeof row.branch !== 'string'
    )
      invalid();
    ids.add(row.id);
    return { gender: '', manualX: 0, manualY: 0, ...row } as Person;
  });
  const parents = new Map(records.map((p) => [p.id, p.fatherId]));
  const done = new Set<string>();
  for (const row of records) {
    let id = row.id;
    const path = new Set<string>();
    while (id && !done.has(id)) {
      if (path.has(id) || !parents.has(id)) invalid();
      path.add(id);
      id = parents.get(id)!;
    }
    path.forEach((key) => done.add(key));
  }
  if (records.filter((p) => !p.fatherId).length !== 1) invalid();
  return records;
}

export function exportTreeCSV(persons: Person[]) {
  return '\uFEFF' + Papa.unparse(persons, { columns, escapeFormulae: true });
}
