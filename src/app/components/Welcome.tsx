import { useMemo, useRef, type ReactNode } from 'react';
import {
  ArrowLeft,
  UsersRound,
  Network,
  Layers3,
  Search,
  TreeDeciduous,
  PenLine,
  Sprout,
  GitFork,
} from 'lucide-react';
import { mainBranches, type Person } from '@/lib/familyData';
import type { NameSearchIndex } from '@/lib/arabicSearch';
import { directoryStats } from '@/lib/heritage';

type Props = {
  profile?: import('@/lib/siteProfile').Profile;
  people: Person[];
  labels: string[];
  browseLabel: (label:string) => void;
  shareBranch?: (id:string)=>ReactNode;
  journal?: ReactNode;
  branchColor?: string;
  index: NameSearchIndex;
  failed: boolean;
  query: string;
  search: (query: string) => void;
  results: ReactNode;
  contribute: () => void;
  explore: (id: string) => void;
};

const steps = [
  [Search, 'ابحث باسمك', 'اكتب اسمك واسم والدك لتضييق نطاق البحث.'],
  [Network, 'تتبّع نسبك', 'اختر بطاقتك لتعرف فرعك وتستعرض سلسلة آبائك.'],
  [PenLine, 'شارك بمعلومة', 'أرسل إضافة أو تصحيحًا لتراجعه إدارة الشجرة.'],
] as const;

export default function Welcome({
  profile,people, shareBranch, journal, labels = [], browseLabel,
  branchColor,
  index,
  failed,
  query,
  search,
  results,
  contribute,
  explore,
}: Props) {
  const { counts, generations, root } = useMemo(() => directoryStats(index), [index]);
  const sons = useMemo(() => mainBranches(people), [people]);
  const input = useRef<HTMLInputElement>(null);
  const stats = [
    [UsersRound, people.length, 'أفراد العائلة'],
    [GitFork, sons.length, 'الفروع الرئيسية'],
    [Layers3, generations, 'الأجيال'],
  ] as const;
  return (
    <main className="welcome no-print" id="home">
      <section className="intro">
        <div className="tree-paint" aria-hidden="true" />
        <div className="intro-copy">
          <div className="motto">
            <Sprout size={22} /> اعرف أصلك وصِل رحمك
          </div>
          <h1>
            {profile?.heading || <>أهلًا بك في شجرة عائلة
            <br />
            <span>آل حويت بكفر هلال</span></>}
          </h1>
          <p>{profile?.intro || 'ابحث عن اسمك لتعرف فرعك وجيلك، وشارك النتيجة مع أهلك. إذا وجدت معلومة ناقصة أو خطأ، أخبرنا لنصححه.'}</p>
          <div className="finder">
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                input.current?.focus();
                search(query);
              }}
            >
              <Search size={24} />
              <input
                maxLength={300}
                ref={input}
                type="search"
                placeholder="ابحث باسمك أو اسم قريبك"
                aria-expanded={!!results}
                aria-controls={results ? 'family-results' : undefined}
                aria-label="البحث في شجرة العائلة"
                value={query}
                onChange={(e) => search(e.target.value)}
                onFocus={(e) => {
                  if (query) search(query);
                  if (window.innerWidth < 801)
                    e.currentTarget.closest('form')?.scrollIntoView({ block: 'start' });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') search('');
                }}
              />
              <button type="submit">ابحث عن اسمك</button>
            </form>
            {!results && <small className="block mt-2">مثال: محمد السيد موسى</small>}
            {results}
          </div>
          <div className="intro-actions">
            <a href="#tree">
              <Network size={21} />
              استكشف شجرة العائلة
            </a>
            <button onClick={contribute}>
              <PenLine size={20} />
              ساهم في تحديث الشجرة
            </button>
          </div>
        </div>
      </section>
      <section className="family-stats" aria-label="إحصائيات الشجرة">
        {failed ? (
          <p role="alert">
            تعذّر تحميل الشجرة. <button onClick={() => location.reload()}>إعادة المحاولة</button>
          </p>
        ) : !people.length ? (
          <p role="status">جارٍ تجهيز شجرة العائلة… يمكنك كتابة الاسم الآن.</p>
        ) : (
          stats.map(([Icon, value, title]) => (
            <div key={title}>
              <i>
                <Icon />
              </i>
              <span>
                <strong>{value.toLocaleString('ar-EG')}</strong>
                {title}
              </span>
            </div>
          ))
        )}
      </section>
      <section id="branches" className="welcome-block">
        <h2>فروع العائلة الرئيسية</h2>
        <div className="branch-grid">
          {sons.map((son) => (
            <article key={son.id}>
            <button
              onClick={() => explore(son.id)}
              style={{
                borderTopColor:
                  branchColor ||
                  son.cardBgColor ||
                  son.leafColor ||
                  (son.gender === 'أنثى' ? '#fcd9d9' : '#add7a0'),
              }}
            >
              <TreeDeciduous
                size={42}
                strokeWidth={1.35}
                color={
                  branchColor ||
                  son.cardBgColor ||
                  son.leafColor ||
                  (son.gender === 'أنثى' ? '#fcd9d9' : '#add7a0')
                }
              />
              <b>
                {son.name === 'احمد' ? 'أحمد' : son.name} {root && index.get(root)?.original}
              </b>
              <span>{counts.get(son.id)?.toLocaleString('ar-EG')} فرد</span>
              <small>
                استكشف الفرع <ArrowLeft size={17} />
              </small>
            </button>
            {shareBranch?.(son.id)}
            </article>
          ))}
        </div>
        {!!labels.length && (
          <label className="block mt-6">
            تصفّح حسب التسمية المسجّلة على البطاقة
            <select className="custom-select mt-2 min-h-11" value="" onChange={e=>{if(e.target.value) browseLabel(e.target.value);}}>
              <option value="">اختر تسمية</option>
              {labels.map(label=><option key={label} value={label}>{label}</option>)}
            </select>
          </label>
        )}
      </section>
      {journal}
      <section className="welcome-block guide">
        <h2>كيف تستخدم الشجرة؟</h2>
        <div>
          {steps.map(([Icon, title, body]) => (
            <article key={title}>
              <Icon />
              <b>{title}</b>
              {body}
            </article>
          ))}
        </div>
      </section>

      <footer style={{flexWrap:'wrap',gap:16}}>
        {profile?.facebook && <a href={profile.facebook} rel="noreferrer" target="_blank">فيسبوك</a>}
        شجرة عائلة آل حويت · كفر هلال <a href="#home">العودة للأعلى ↑</a>
      </footer>
    </main>
  );
}
