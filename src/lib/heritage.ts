import type { NameSearchIndex } from './arabicSearch';

// The search index already resolved the parent chains. No branch labels or name matching.
export function directoryStats(index: NameSearchIndex) {
  const counts = new Map<string, number>();
  let generations = 0;
  const roots: string[] = [];
  for (const [id, entry] of index) {
    if (entry.generation === 1) roots.push(id);
    generations = Math.max(entry.generation, generations);
    if (entry.branchId) counts.set(entry.branchId, (counts.get(entry.branchId) || 0) + 1);
  }
  return { counts, generations, root: roots.length === 1 ? roots[0] : undefined };
}

export function personHash(id: string) {
  return '#person=' + encodeURIComponent(id);
}

export function readPersonHash(hash: string) {
  if (!hash.startsWith('#person=')) return '';
  try {
    return decodeURIComponent(hash.slice(8));
  } catch {
    return '';
  }
}

export function correctionContext(id: string, index: NameSearchIndex) {
  const person = index.get(id);
  if (!person) return '';
  const branch =
    index.get(person.branchId)?.original || (person.generation === 1 ? 'الجد الأكبر' : 'غير محدد');
  return [
    'طلب تصحيح بيانات',
    'الاسم الكامل — ' + person.lineage,
    'الفرع — ' + branch,
    'المعرّف — ' + id,
  ].join('\n');
}
