import type { Person } from './familyData';
import { buildNameIndex } from './arabicSearch';

export function checkLineage(people: Person[]) {
  const index = buildNameIndex(people);
  const roots = people.filter((p) => !p.fatherId);
  const branches = people.filter((p) => p.fatherId === roots[0]?.id);
  if (
    index.size !== people.length ||
    roots.length !== 1 ||
    roots[0].name.trim() !== 'حويت' ||
    branches.length !== 4 ||
    branches
      .map((p) => p.name.trim().replace('أ', 'ا'))
      .sort()
      .join('|') !== ['احمد', 'موسى', 'العزب', 'حسين'].sort().join('|') ||
    people.some((p) => !p.id.trim() || !p.name.trim() || !index.get(p.id)?.generation)
  )
    throw Error('راجع الجذر والفروع الأربعة. توجد علاقة مقطوعة أو دائرية أو معرّف مكرر.');
  return index;
}
export function previewChange(people: Person[], next: Person, editing: boolean) {
  const before = buildNameIndex(people);
  const old = people.find((p) => p.id === next.id);
  if (!!old !== editing) throw Error('المعرّف غير صالح للعملية');
  const after = checkLineage(
    old ? people.map((p) => (p.id === next.id ? next : p)) : [...people, next]
  );
  const current = after.get(next.id)!;
  const duplicate =
    next.name.trim() !== 'بنت' &&
    (old?.name.trim() !== next.name.trim() || old?.fatherId !== next.fatherId) &&
    people.some(
      (p) => p.id !== next.id && p.name.trim() === next.name.trim() && p.fatherId === next.fatherId
    );
  let moved = 0,
    descendants = 0;
  for (const [id, entry] of before) {
    if (entry.branchId !== after.get(id)?.branchId) moved++;
    let cursor = entry.fatherId;
    while (cursor) {
      if (cursor === next.id) {
        descendants++;
        break;
      }
      cursor = after.get(cursor)?.fatherId || '';
    }
  }
  return {
    duplicate,
    moved,
    descendants,
    from: before.get(before.get(next.id)?.branchId || '')?.original,
    to: after.get(current.branchId)?.original,
    generation: current.generation,
  };
}
export async function digest(rows: unknown) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(rows))
  );
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
}
export async function verifyFile(text: string) {
  const pack = JSON.parse(text);
  if (
    pack?.format !== 'hewait-tree-v1' ||
    !Array.isArray(pack.rows) ||
    !pack.rows.length ||
    pack.rows.length !== pack.count ||
    pack.sha256 !== (await digest(pack.rows))
  )
    throw Error('ملف غير مكتمل أو بصمة غير مطابقة');
  return pack.rows as Person[];
}

export function confirmLineage(people: Person[], next: Person, editing: boolean, action: string) {
  const impact = previewChange(people, next, editing);
  const parent = people.find((p) => p.id === next.fatherId);
  return window.confirm(
    [
      next.name + ' · ' + next.id,
      'الأب · ' + (parent ? parent.name + ' · ' + parent.id : '—'),
      'الفرع السابق · ' + (impact.from || '—'),
      'الفرع بعد الحفظ · ' + (impact.to || '—'),
      'الجيل ' +
        impact.generation +
        ' · الذرية ' +
        impact.descendants +
        ' · ينتقل بين الفروع ' +
        impact.moved,
      impact.duplicate ? 'تنبيه · يوجد اسم مطابق للأب نفسه. تأكد أنه فرد مستقل.' : '',
      action,
    ].join('\n')
  );
}
