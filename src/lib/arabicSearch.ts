/** Comparison-only normalization. Never use this value to persist/display a name. */
export function normalizeArabic(text: string): string {
  return text
    .normalize('NFKC')
    .replace(
      /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7-\u06E8\u06EA-\u06ED\u0898-\u089F\u08CA-\u08E1\u08E3-\u08FF\u0640]/g,
      ''
    )
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/[ئى]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

// Explicit compound-name vocabulary: do not collapse arbitrary word boundaries.
const abdEndings = new Set(
  normalizeArabic(
    'الله الرحمن الرحيم الملك القدوس السلام المؤمن المهيمن العزيز الجبار المتكبر الخالق البارئ المصور الغفار القهار الوهاب الرزاق الفتاح العليم القابض الباسط الخافض الرافع المعز المذل السميع البصير الحكم العدل اللطيف الخبير الحليم العظيم الغفور الشكور العلي الكبير الحفيظ المقيت الحسيب الجليل الكريم الرقيب المجيب الواسع الحكيم الودود المجيد الباعث الشهيد الحق الوكيل القوي المتين الولي الحميد المحصي المبدئ المعيد المحيي المميت الحي القيوم الواجد الماجد الواحد الاحد الصمد القادر المقتدر المقدم المؤخر الاول الاخر الظاهر الباطن الوالي المتعالي البر التواب المنتقم العفو الرؤوف المقسط الجامع الغني المغني المانع الضار النافع النور الهادي البديع الباقي الوارث الرشيد الصبور المحسن الستار'
  ).split(' ')
);
const dinPrefixes = new Set([
  'نور',
  'صلاح',
  'سيف',
  'علاء',
  'بهاء',
  'ضياء',
  'جمال',
  'كمال',
  'شمس',
  'بدر',
  'زين',
  'عز',
  'نجم',
  'تقي',
  'محيي',
]);

/** Receives normalizeArabic output; joins only recognized, complete compounds. */
export function normalizeCompoundNames(normalized: string): string {
  const words = normalized.split(' ');
  const result: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = words[i + 1];
    if ((word === 'عبد' && abdEndings.has(next)) || (dinPrefixes.has(word) && next === 'الدين')) {
      result.push(word + next);
      i++;
    } else {
      result.push(word);
    }
  }
  return result.join(' ');
}

type NamedPerson = { id: string; name: string; fatherId?: string };
export type NameSearchEntry = Readonly<{
  original: string;
  normalized: string;
  canonical: string;
  fatherId: string;
  generation: number;
  branchId: string;
  lineage: string;
  path: string;
}>;
export type NameSearchIndex = ReadonlyMap<string, NameSearchEntry>;

/** Reuse unchanged names, remove deleted ids, and preserve input order for ties. */
export function buildNameIndex(
  persons: readonly NamedPerson[],
  previous?: NameSearchIndex
): NameSearchIndex {
  const people = new Map<string, NamedPerson>();
  for (const p of persons) if (!people.has(p.id)) people.set(p.id, p);
  if (previous && previous.size === people.size) {
    const old = previous.entries();
    let unchanged = true;
    for (const [id, p] of people) {
      const pair = old.next().value;
      if (
        !pair ||
        pair[0] !== id ||
        pair[1].original !== p.name ||
        pair[1].fatherId !== (p.fatherId || '')
      ) {
        unchanged = false;
        break;
      }
    }
    if (unchanged) return previous;
  }
  // Resolve parents first, even for unsorted pages. A broken path has no inferred branch.
  const resolved = new Map<string, NameSearchEntry>();
  const roots = [...people.values()].filter((p) => !p.fatherId);
  for (const start of people.values()) {
    if (resolved.has(start.id)) continue;
    const stack: NamedPerson[] = [];
    const seen = new Set<string>();
    let p: NamedPerson | undefined = start;
    while (p && !resolved.has(p.id) && !seen.has(p.id)) {
      seen.add(p.id);
      stack.push(p);
      p = people.get(p.fatherId || '');
    }
    while (stack.length) {
      const node = stack.pop()!;
      const fatherId = node.fatherId || '';
      const parent = resolved.get(fatherId);
      const generation = parent?.generation
        ? parent.generation + 1
        : !fatherId && roots.length === 1
          ? 1
          : 0;
      const branchId = generation === 2 ? node.id : parent?.branchId || '';
      const old = previous?.get(node.id);
      const normalized = old?.original === node.name ? old.normalized : normalizeArabic(node.name);
      const canonical = normalizeCompoundNames(normalized);
      const lineage = parent?.generation ? node.name + ' ' + parent.lineage : node.name;
      const path = parent?.generation ? canonical + ' ' + parent.path : canonical;
      resolved.set(
        node.id,
        old &&
          old.original === node.name &&
          old.fatherId === fatherId &&
          old.lineage === lineage &&
          old.generation === generation &&
          old.branchId === branchId &&
          old.path === path
          ? old
          : {
              original: node.name,
              fatherId,
              normalized,
              canonical,
              lineage,
              path,
              generation,
              branchId,
            }
      );
    }
  }
  return new Map([...people.keys()].map((id) => [id, resolved.get(id)!]));
}

export function searchPersons(
  query: string,
  _persons: readonly NamedPerson[],
  index: NameSearchIndex,
  branchId = '',
  generation = 0
): string[] {
  const original = query.trim();
  const normalized = normalizeArabic(query);
  if (!normalized) return [];
  const key = normalizeCompoundNames(normalized);
  const multi = key.includes(' ');
  // While typing a known compound, match its joined prefix too.
  const prefix = key.replace(/(^| )عبد ال([^ ]*)$/, '$1عبدال$2');
  const buckets: string[][] = Array.from({ length: 6 }, () => []);
  for (const [id, entry] of index) {
    if (
      !entry.normalized ||
      (branchId && entry.branchId !== branchId) ||
      (generation && entry.generation !== generation)
    )
      continue;
    // Anchor at the individual, never return every descendant of a matching ancestor.
    if (entry.original === original || entry.lineage === original) buckets[0].push(id);
    else if (entry.canonical === key || entry.path === key) buckets[1].push(id);
    else if (entry.path.startsWith(key + ' ')) buckets[2].push(id);
    else if (entry.path.startsWith(key)) buckets[3].push(id);
    else if (!multi && entry.canonical.includes(' ' + key)) buckets[4].push(id);
    else if (!multi && entry.canonical.includes(key)) buckets[5].push(id);
    else if (
      multi &&
      (entry.normalized.startsWith(normalized) ||
        (prefix !== key &&
          (entry.path.startsWith(prefix) ||
            (prefix.startsWith('عبدال') && entry.canonical.includes(' ' + prefix)))))
    )
      buckets[3].push(id);
  }
  return buckets.flat();
}
