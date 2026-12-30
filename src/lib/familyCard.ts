import type { Person } from './familyData';
import { mainBranchOf } from './familyData';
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
    generation: ancestry.size - 1, children: direct.length, descendants: seen.size - 1,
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
