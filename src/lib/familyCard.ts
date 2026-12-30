import type { Person } from './familyData';
import { getGeneration, mainBranchOf } from './familyData';
import type { NameSearchIndex } from './arabicSearch';

const branchColors: Record<string, string> = {
  أحمد: '#07533f', احمد: '#07533f', موسى: '#59234f', حسين: '#75283c', العزب: '#80500d',
};

export function cardFacts(
  id: string,
  people: Map<string, Person>,
  children: Map<string, string[]>,
  index: NameSearchIndex,
) {
  const person = people.get(id);
  const entry = index.get(id);
  if (!person || !entry?.generation) return null;
  const ancestry = new Set<string>();
  let ancestor: Person | undefined = person;
  while (ancestor) {
    if (ancestry.has(ancestor.id) || !ancestor.name.trim() || ancestor.name.trim() === 'خاص') return null;
    ancestry.add(ancestor.id);
    if (!ancestor.fatherId) break;
    ancestor = people.get(ancestor.fatherId);
  }
  if (!ancestor || ancestor.name.trim() !== 'حويت') return null;
  const branch = mainBranchOf(id, people);
  const root = id === ancestor.id;
  const branchName = branch?.name.trim();
  const color = root ? '#4f3317' : branchName && branchColors[branchName];
  if (!color) return null;
  const direct = children.get(id) || [];
  const pending = [...direct];
  const seen = new Set([id]);
  while (pending.length) {
    const descendant = pending.pop()!;
    if (seen.has(descendant)) continue;
    seen.add(descendant);
    for (const child of children.get(descendant) || []) pending.push(child);
  }
  return {
    person, name: entry.lineage, root, color,
    branch: root ? 'الجد المؤسس' : 'فرع ' + branchName,
    generation: getGeneration(id, people), children: direct.length, descendants: seen.size - 1,
  };
}

export const cardFields = {
  birth_date: 'تاريخ الميلاد', photo: 'الصورة الشخصية', occupation: 'المهنة',
  residence: 'محل الإقامة', contact: 'وسيلة التواصل', notes: 'ملاحظات',
} as const;

export type CardField = keyof typeof cardFields;
export type CardPatch = Partial<Record<CardField, string>>;

export const cardRelationships = { self: 'صاحب البطاقة', parent: 'ولي الأمر', relative: 'قريب', other: 'أخرى' } as const;

export function requestedCardChanges(values: CardPatch, original: CardPatch, photoConsent: boolean): CardPatch {
  return Object.fromEntries(
    (Object.keys(cardFields) as CardField[]).flatMap(field => {
      const value = values[field]?.trim();
      if (!value || value === original[field]?.trim() || (field === 'photo' && !photoConsent)) return [];
      return [[field, value]];
    }),
  );
}

export function stripCanvasJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes[0] !== 255 || bytes[1] !== 216) throw Error('Invalid canvas JPEG');
  const clean = new Uint8Array(bytes.length);
  clean.set(bytes.subarray(0, 2));
  let target = 2;
  for (let offset = 2; offset + 3 < bytes.length;) {
    const marker = bytes[offset + 1];
    const length = bytes[offset + 2] * 256 + bytes[offset + 3];
    const end = offset + 2 + length;
    if (bytes[offset] !== 255 || length < 2 || end > bytes.length) throw Error('Invalid JPEG segment');
    if (marker === 218) {
      clean.set(bytes.subarray(offset), target);
      return clean.subarray(0, target + bytes.length - offset);
    }
    // Canvas can attach an ICC profile in APP2. Only the JFIF header is needed.
    if (!(marker >= 225 && marker <= 239) && marker !== 254) {
      clean.set(bytes.subarray(offset, end), target);
      target += end - offset;
    }
    offset = end;
  }
  throw Error('Missing JPEG scan');
}
