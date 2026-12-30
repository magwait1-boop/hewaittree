'use client';
import { useMemo, useState } from 'react';
import type { NameSearchIndex } from '@/lib/arabicSearch';

type Props = {
  index: NameSearchIndex;
  matches: string[];
  active: number;
  branch: string;
  recordedLabels: string[];
  recordedLabel: string;
  onLabel: (label: string) => void;
  generation: number;
  filter: (branch: string, generation: number) => void;
  choose: (position: number, details: boolean) => void;
  close: () => void;
  suggest: () => void;
};

export default function SearchResults({
  index,
  matches,
  active,
  branch,
  recordedLabels, recordedLabel, onLabel,
  generation,
  filter,
  choose,
  close,
  suggest,
}: Props) {
  const [limit, setLimit] = useState(10);
  const { branches, generations } = useMemo(() => {
    const branches: [string, string][] = [];
    const levels = new Set<number>();
    for (const [id, person] of index) {
      if (person.generation === 2) branches.push([id, person.original]);
      if (person.generation) levels.add(person.generation);
    }
    return { branches, generations: Array.from(levels).sort((a, b) => a - b) };
  }, [index]);
  const filtered = !!(branch || generation || recordedLabel);
  return (
    <section
      id="family-results"
      aria-label="نتائج البحث"
      dir="rtl"
      className="no-print absolute right-2 z-30 flex flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl sm:right-4"
      style={{
        top: 'calc(var(--tree-controls-height) + 6px)',
        width: 'min(430px, calc(100% - 1rem))',
        maxHeight: 'calc(100% - var(--tree-controls-height) - 18px)',
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
    >
      <div className="flex items-center justify-between px-4 py-1">
        <h2 className="font-bold text-foreground">
          نتائج البحث{' '}
          <span className="mx-1 rounded-full bg-primary/15 px-2 text-primary">
            {matches.length.toLocaleString('ar-EG')}
          </span>
        </h2>
        <button className="min-h-11 px-2 text-sm text-muted-foreground" onClick={close}>
          إخفاء النتائج ×
        </button>
      </div>
      <div className="flex gap-2 border-b border-border px-3 pb-3">
        <select
          aria-label="الفرع الرئيسي"
          className="custom-select min-w-0 flex-1"
          value={branch}
          onChange={(e) => filter(e.target.value, generation)}
        >
          <option value="">كل الفروع</option>
          {branches.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label="الجيل"
          className="custom-select min-w-0 flex-1"
          value={generation}
          onChange={(e) => filter(branch, Number(e.target.value))}
        >
          <option value={0}>كل الأجيال</option>
          {generations.map((n) => (
            <option key={n} value={n}>
              الجيل {n.toLocaleString('ar-EG')}
            </option>
          ))}
        </select>
      </div>
      {!!recordedLabels.length && <select
        className="custom-select mx-3 my-1 min-h-11 shrink-0"
        style={{width:'calc(100% - 1.5rem)'}}
        aria-label="تسمية الفرع المسجلة"
        value={recordedLabel}
        onChange={e=>onLabel(e.target.value)}
      >
        <option value="">كل التسميات المسجلة</option>
        {recordedLabels.map(label=><option key={label} value={label}>{label}</option>)}
      </select>}
      <div className="overflow-y-auto overscroll-contain">
        {matches.slice(0, limit).map((id, i) => {
          const row = index.get(id)!;
          const father = index.get(row.fatherId)?.original;
          return (
            <article
              key={id}
              className={
                'border-b border-border px-4 py-3 ' + (active === i ? 'bg-primary/10' : '')
              }
            >
              <h3 className="break-words text-base font-bold leading-6 text-foreground">
                {row.lineage}
              </h3>
              <div className="mt-1 flex flex-wrap gap-x-4 text-sm text-muted-foreground">
                <span>الأب {father || '—'}</span>
                <span>
                  {row.generation === 1
                    ? 'الجد الأكبر'
                    : 'فرع ' + (index.get(row.branchId)?.original || 'غير محدد')}
                </span>
                <span>
                  الجيل {row.generation ? row.generation.toLocaleString('ar-EG') : 'غير محدد'}
                </span>
              </div>
              <div className="mt-2 flex gap-2">
                <button
                  className="btn-base btn-primary min-h-11 flex-1 justify-center"
                  onClick={() => choose(i, false)}
                >
                  عرض في الشجرة
                </button>
                <button
                  className="btn-base min-h-11 flex-1 justify-center"
                  onClick={() => choose(i, true)}
                >
                  فتح البطاقة
                </button>
              </div>
            </article>
          );
        })}
        {limit < matches.length && (
          <button
            className="btn-base w-full justify-center"
            onClick={() => setLimit((n) => n + 10)}
          >
            عرض المزيد
          </button>
        )}
        {!matches.length && (
          <div className="space-y-3 p-5 text-center">
            <p role="status" className="font-bold">
              {filtered ? 'لا توجد نتائج ضمن هذه التصفية' : 'لم نجد اسمًا مطابقًا في الشجرة'}
            </p>
            {filtered ? (
              <button className="btn-base" onClick={() => {onLabel(''); filter('', 0);}}>
                إزالة التصفية
              </button>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  ربما لم يُضف الاسم بعد أو كُتب بطريقة مختلفة. جرّب الاسم الأول واسم الأب فقط، أو أخبرنا لنضيفه.
                </p>
                <button className="btn-base btn-primary" onClick={suggest}>
                  أضف اسمي إلى الشجرة
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
