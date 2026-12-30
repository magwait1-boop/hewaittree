'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  LayoutDashboard,
  Network,
  Inbox,
  BookOpen,
  Settings,
  ShieldCheck,
  History,
  DatabaseBackup,
  LogOut,
  Menu,
  X,
  UsersRound,
  Clock3,
  CheckCircle2,
  CircleX,
  RefreshCw,
  ArrowUpLeft,
  TriangleAlert,
  ChartNoAxesCombined,
  ArrowLeft,
  TreeDeciduous,
} from 'lucide-react';
import { useFamilySession } from '@/contexts/FamilySessionContext';
import { createClient } from '@/lib/supabase/client';
import { fetchAllPersons } from '@/lib/famNodeService';
import { buildNameIndex, mainBranches, type Person } from '@/lib/familyData';
import { directoryStats } from '@/lib/heritage';
import { kinds, sections } from '@/lib/familyContent';
import AuthModal from '../components/AuthModal';
import AppLogo from '@/components/ui/AppLogo';
import { People, InboxPanel, SettingsPanel, Roles, Backup } from './Panels';
import FamilyCardRequests from './FamilyCardRequests';
import './office.css';

const pages = [
  ['الرئيسية', LayoutDashboard],
  ['إدارة الأنساب', Network],
  ['المساهمات', Inbox],
  ['المحتوى العائلي', BookOpen],
  ['إعدادات الموقع', Settings],
  ['المستخدمون والصلاحيات', ShieldCheck],
  ['سجل العمليات', History],
  ['النسخ الاحتياطي', DatabaseBackup],
] as const;
type Stats = {
  decisions: Record<string, number> | null;
  sections: Record<string, number> | null;
  drafts: number;
  requests: number;
  metrics: Record<string, number> | null;
  kinds?: Record<string, number>;
  popular?: {id:string; action:'view'|'share'; branch:boolean; amount:number}[];
};
type Log = {
  seq: number;
  stamp: string;
  actor: string;
  entity: string;
  action: string;
  target: string;
  previous: unknown;
  current_value: unknown;
};
const labels: Record<string, string> = {
  fam_nodes: 'بيانات فرد',
  fam_requests: 'طلب أنساب',
  visitor_feedback: 'المساهمات والمحتوى',
  site_profile: 'إعدادات الموقع',
  tree_import_log: 'استيراد',
  feedback_admins: 'صلاحيات النشر',
  tree_supervisors: 'صلاحيات مشرف',
  tree_admins: 'صلاحيات مدير',
  app_settings: 'إعدادات الشجرة',
  tree_redactions: 'الخصوصية',
};
const number = (n: number) => n.toLocaleString('ar-EG');
function ratio(part?: number, total?: number) {
  return total ? ((part || 0) / total).toLocaleString('ar-EG', {style:'percent', maximumFractionDigits:1}) : '—';
}
export type Tools = { people: Person[]; refresh: () => void; notify: (message: string) => void };
function Activity({ rows, full = false }: { rows: Log[]; full?: boolean }) {
  return (
    <div className="activity">
      {rows.length === 0 && <p>لا توجد عمليات مسجلة بعد.</p>}
      {rows.slice(0, full ? 50 : 5).map((r) => (
        <details key={r.seq}>
          <summary>
            <History size={18} />
            <span>
              {
                ({ UPDATE: 'تعديل', INSERT: 'إضافة', DELETE: 'إزالة' } as Record<string, string>)[
                  r.action
                ]
              }{' '}
              · {labels[r.entity] || r.entity}
            </span>
            <time>
              {new Date(r.stamp).toLocaleString('ar-EG', {
                dateStyle: 'short',
                timeStyle: 'short',
              })}
            </time>
          </summary>
          <p>
            المنفذ · <bdi>{r.actor}</bdi>
            <br />
            الهدف · <bdi>{r.target}</bdi>
          </p>
          {r.previous != null && (
            <p>
              قبل · <bdi>{JSON.stringify(r.previous)}</bdi>
            </p>
          )}
          {r.current_value != null && (
            <p>
              بعد · <bdi>{JSON.stringify(r.current_value)}</bdi>
            </p>
          )}
        </details>
      ))}
    </div>
  );
}
export default function Office() {
  const { loading, currentUser: user, signIn, signOut, permissions } = useFamilySession();
  const admin = user?.role === 'admin',
    content = admin || !!user?.content;
  const [page, setPage] = useState(0),
    [drawer, setDrawer] = useState(false),
    [version, reload] = useState(0);
  const [people, setPeople] = useState<Person[]>([]),
    [stats, setStats] = useState<Stats>(),
    [events, setEvents] = useState<Log[]>([]);
  const [notice, notify] = useState(''),
    [error, fail] = useState(false),
    [busy, setBusy] = useState(true);
  const [offset, setOffset] = useState(0);
  const visible = [
    true,
    admin || permissions.can_edit || permissions.can_moderate,
    content,
    content,
    admin,
    admin,
    admin,
    admin,
  ];
  const index = useMemo(() => buildNameIndex(people), [people]);
  const { counts, generations, root } = useMemo(() => directoryStats(index), [index]);
  const sons = useMemo(() => mainBranches(people), [people]);
  useEffect(() => {
    if (!user) return;
    let active = true;
    setBusy(true);
    fail(false);
    const db = createClient();
    Promise.all([
      fetchAllPersons(),
      db.rpc('office_stats'),
      admin
        ? db
            .from('office_log')
            .select('*')
            .order('seq', { ascending: false })
            .range(offset, offset + 49)
        : null,
    ])
      .then(([rows, result, log]) => {
        if (!active) return;
        if (!rows || result.error || !result.data || log?.error) throw Error();
        setPeople(rows);
        setStats(result.data);
        setEvents(log?.data || []);
      })
      .catch(() => {
        if (active) fail(true);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [user?.username, admin, version, offset]);
  useEffect(() => {
    if (!content || !user) return;
    let active = true;
    let previous: string | undefined;
    let timer: ReturnType<typeof setTimeout>;
    async function checkInbox() {
      try {
        if (document.hidden) return;
        const { data, error } = await createClient().from('visitor_feedback')
          .select('id').eq('editorial', false).order('created_at', { ascending: false })
          .order('id').limit(1);
        if (!active || error) return;
        const latest = data?.[0]?.id || '';
        if (latest && previous !== undefined && latest !== previous)
          notify('وصلت مساهمة جديدة. حدّث صندوق المساهمات لمراجعتها.');
        previous = latest;
      } finally {
        if (active) timer = setTimeout(checkInbox, 30000);
      }
    }
    void checkInbox();
    return () => { active = false; clearTimeout(timer); };
  }, [content, user?.username]);
  useEffect(() => {
    if (notice) {
      const id = setTimeout(() => notify(''), 6000);
      return () => clearTimeout(id);
    }
  }, [notice]);
  if (loading) return <p className="p-8">جارٍ التحقق من الصلاحيات…</p>;
  if (!user) return <AuthModal onLogin={signIn} onClose={() => location.assign('/')} />;
  const navigate = (n: number) => {
    if (visible[n]) {
      setPage(n);
      setDrawer(false);
      setOffset(0);
      document.querySelector('.office-main')?.scrollTo(0, 0);
    }
  };
  const tools = { people, refresh: () => reload((v) => v + 1), notify };
  const pending = stats?.decisions?.pending || 0;
  const disconnected =
    people.length - Array.from(counts.values()).reduce((n, c) => n + c, 0) - (root ? 1 : 0);
  const published = Object.values(stats?.sections || {}).reduce((n, c) => n + c, 0);
  return (
    <div className="office" dir="rtl">
      {drawer && <button aria-label="إغلاق" className="veil" onClick={() => setDrawer(false)} />}
      <aside className={drawer ? 'shown' : ''}>
        <div className="brand">
          <AppLogo size={46} />
          <div>
            عائلة آل حويت<small>لوحة الإدارة · كفر هلال</small>
          </div>
          <button className="mobile" onClick={() => setDrawer(false)} aria-label="إغلاق القائمة">
            <X />
          </button>
        </div>
        <nav>
          {pages.map(
            ([label, Icon], i) =>
              visible[i] && (
                <button
                  key={label}
                  onClick={() => navigate(i)}
                  aria-current={i === page ? 'page' : undefined}
                >
                  <Icon size={20} />
                  {label}
                  {i === 2 && pending > 0 && <b>{number(pending)}</b>}
                </button>
              )
          )}
        </nav>
        <footer>
          <a href="/tree">
            <TreeDeciduous size={20} />
            عرض الشجرة
            <ArrowUpLeft size={17} />
          </a>
          <button onClick={() => signOut()}>
            <LogOut size={19} />
            تسجيل الخروج
          </button>
        </footer>
      </aside>
      <main className="office-main">
        <header>
          <button aria-label="فتح القائمة" className="mobile" onClick={() => setDrawer(true)}>
            <Menu />
          </button>
          <h1>{page ? pages[page][0] : 'نظرة عامة'}</h1>
          <button
            className="refresh"
            aria-label="تحديث الإحصائيات"
            onClick={tools.refresh}
            disabled={busy}
          >
            <RefreshCw size={18} />
          </button>
          <div className="identity">
            <ShieldCheck />
            <div>
              {user.username}
              <small>{admin ? 'المدير العام' : content ? 'مشرف المحتوى' : 'مشرف الشجرة'}</small>
            </div>
          </div>
        </header>
        {notice && (
          <div className="notice" role="status">
            {notice}
          </div>
        )}
        <div className="desk" key={page}>
          {error ? (
            <p role="alert">تعذّر تحميل اللوحة. راجع صلاحيات الحساب وترحيل الإدارة ثم اضغط تحديث.</p>
          ) : busy || !stats ? (
            <p>جارٍ تحديث البيانات…</p>
          ) : !visible[page] ? null : page === 0 ? (
            <>
              <div className="intro-office">
                <div>
                  <h2>أهلًا بك، {user.username}</h2>
                  <p>ملخص شجرة العائلة ومشاركات أهلنا</p>
                </div>
                <span>
                  {new Date().toLocaleDateString('ar-EG', {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                </span>
              </div>
              <section className="kpi">
                {(
                  [
                    ['أفراد العائلة', people.length, UsersRound],
                    ['مساهمات معلّقة', pending, Clock3],
                    ['مساهمات معتمدة', stats.decisions?.approved || 0, CheckCircle2],
                    ['مساهمات مرفوضة', stats.decisions?.rejected || 0, CircleX],
                  ] as const
                ).map(([name, total, Icon]) => (
                  <article key={name}>
                    <i>
                      <Icon />
                    </i>
                    <div>
                      {name}
                      <strong>{number(total)}</strong>
                    </div>
                  </article>
                ))}
              </section>
              <div className="dash">
                <section>
                  <h3>
                    <Network />
                    توزيع الفروع <small>{number(generations)} أجيال</small>
                  </h3>
                  {sons.map((p, i) => (
                    <div className="distribution" key={p.id}>
                      <span>{p.name} حويت</span>
                      <div>
                        <i
                          style={{
                            width:
                              ((counts.get(p.id) || 0) * 100) / Math.max(1, ...counts.values()) +
                              '%',
                            background:
                              p.cardBgColor ||
                              p.leafColor ||
                              ['#26806d', '#b88435', '#668baf', '#9870a8'][i],
                          }}
                        />
                      </div>
                      <b>{number(counts.get(p.id) || 0)}</b>
                    </div>
                  ))}
                  <p>{root ? 'يُحتسب الجد الأكبر منفصلًا عن الفروع.' : 'تعذّر تحديد الجذر.'}</p>
                </section>
                <section>
                  <h3>
                    <TriangleAlert />
                    للمراجعة
                  </h3>
                  {(!root || sons.length !== 4 || disconnected !== 0) && (
                    <p role="alert">تحقق من الجذر والفروع. خارج التصنيف {number(disconnected)}</p>
                  )}
                  {(
                    [
                      [pending, 'مساهمات بانتظار القرار', 2],
                      [stats.requests, 'طلبات تعديل الأنساب', 1],
                      [stats.drafts, 'مسودات غير منشورة', 3],
                    ] as const
                  ).map(([n, text, i]) => (
                    <button
                      className="task"
                      disabled={!visible[i]}
                      key={i}
                      onClick={() => navigate(i)}
                    >
                      <b>{number(n)}</b>
                      {text}
                      {visible[i] && <ArrowLeft size={17} />}
                    </button>
                  ))}
                </section>
                {admin && (
                  <section>
                    <h3>
                      <History />
                      أحدث العمليات<button onClick={() => navigate(6)}>عرض الكل</button>
                    </h3>
                    <Activity rows={events} />
                  </section>
                )}
                <section>
                  <h3>
                    <BookOpen />
                    المحتوى المنشور<small>{number(published)} منشور</small>
                  </h3>
                  {Object.entries(sections).map(([key, label]) => (
                    <div className="line" key={key}>
                      {label}
                      <b>{number(stats.sections?.[key] || 0)}</b>
                    </div>
                  ))}
                </section>
              </div>
              {admin && (
                <section>
                  <h3>
                    <ChartNoAxesCombined />
                    التفاعل خلال ٣٠ يومًا
                  </h3>
                  <div className="metrics">
                    {Object.entries({
                      visit: 'فتح الموقع',
                      facebook_group: 'رابط جروب فيسبوك المميز',
                      search: 'عمليات البحث',
                      empty: 'بحث دون نتائج',
                      share: 'المشاركة والنسخ',
                      card_open: 'ضغطات شارك بطاقتي',
                      contributions: 'المساهمات الواردة',
                    }).map(([key, label]) => (
                      <div key={key}>
                        {label}
                        <strong>{number(stats.metrics?.[key] || 0)}</strong>
                      </div>
                    ))}
                  </div>
                  <div className="line">نسبة البحث دون نتائج<b>{ratio(stats.metrics?.empty,stats.metrics?.search)}</b></div>
                  <div className="line">مشاركة أو إرسال بعد البحث<b>{ratio(stats.metrics?.converted,stats.metrics?.search_session)}</b></div>
                  {stats.kinds && Object.entries(kinds).map(([key,label])=>
                    <div className="line" key={key}>{label}<b>{number(stats.kinds?.[key] || 0)}</b></div>)}
                  <p>نسبة التفاعل تقديرية لكل فتح للصفحة شهد بحثًا. تشمل المشاركة فتح رابط خارجي أو النسخ، ولا تؤكد نشره. لا تُحفظ عبارات البحث ولا هويات الزوار.</p>
                  <p>رابط قياس زيارات الجروب <bdi dir="ltr">/?utm_source=family_facebook_group</bdi></p>
                  {!!stats.popular?.length && <h3>أكثر البطاقات فتحًا ومشاركة</h3>}
                  {stats.popular?.map(row=>
                    <div key={row.action + ':' + row.id} className="line">
                      {row.action==='share'?'مشاركة':'فتح'} · {row.branch?'فرع':'بطاقة'} {index.get(row.id)?.lineage || 'غير متاحة'}
                      <b>{number(row.amount)}</b>
                    </div>)}
                </section>
              )}
            </>
          ) : page === 1 ? (
            <People {...tools} user={user} />
          ) : page === 2 || page === 3 ? (
            <>
              {page === 2 && admin && <FamilyCardRequests />}
              <InboxPanel {...tools} editorial={page === 3} />
            </>
          ) : page === 4 ? (
            <SettingsPanel {...tools} />
          ) : page === 5 ? (
            <Roles {...tools} />
          ) : page === 6 ? (
            <section>
              <Activity rows={events} full />
              <button disabled={!offset} onClick={() => setOffset(offset - 50)}>
                الأحدث
              </button>{' '}
              <button disabled={events.length < 50} onClick={() => setOffset(offset + 50)}>
                الأقدم
              </button>
            </section>
          ) : (
            <Backup {...tools} />
          )}
        </div>
      </main>
    </div>
  );
}
