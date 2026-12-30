import { useEffect, useMemo, useState } from 'react';
import type { Tools } from './page';
import { buildNameIndex, mainBranches, type Person } from '@/lib/familyData';
import { searchPersons } from '@/lib/arabicSearch';
import { checkLineage, digest, confirmLineage, verifyFile } from '@/lib/office';
import { fetchAllPersons, writePerson, importPersons } from '@/lib/famNodeService';
import { insertRequest } from '@/lib/famRequestService';
import { type CurrentUser, getPermissions } from '@/lib/familyPermissions';
import { parseTreeFile } from '@/lib/treeFiles';
import { confirmImportNames } from '@/lib/nameConfirmation';
import {
  fetchSupervisors,
  addSupervisor,
  deleteSupervisor,
  type Supervisor,
} from '@/lib/supervisorService';
import { createClient } from '@/lib/supabase/client';
import { readProfile, type Profile } from '@/lib/siteProfile';
import { kinds, sections, portrait } from '@/lib/familyContent';
import type { VisitorFeedback } from '@/lib/visitorFeedbackService';
import NodeModal from '../components/NodeModal';
import ContentReview from '../components/ContentReview';

const failure = 'تعذّر تأكيد العملية. راجع البيانات والصلاحيات وحدّث الصفحة قبل المحاولة مجددًا.';
const options = (items: Record<string, string>) =>
  Object.entries(items).map(([k, v]) => (
    <option key={k} value={k}>
      {v}
    </option>
  ));
export function People({ people, refresh, user, notify }: Tools & { user: CurrentUser }) {
  const [query, search] = useState(''),
    [editing, edit] = useState<Person | null>(),
    [parent, setParent] = useState('');
  const index = useMemo(() => buildNameIndex(people), [people]),
    map = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const results = query.trim()
    ? map.has(query.trim())
      ? [query.trim()]
      : searchPersons(query, people, index)
    : [...map.keys()];
  const can = getPermissions(user);
  async function save(data: Person) {
    const next = editing
      ? {
          ...editing,
          name: data.name,
          gender: data.gender,
          fatherId: data.fatherId,
          birthDate: data.birthDate,
          deathDate: data.deathDate,
          notes: data.notes,
        }
      : { ...data, branch: '' };
    if (next.fatherId !== editing?.fatherId) next.fatherName = map.get(next.fatherId)?.name || '';
    try {
      if (
        !confirmLineage(
          people,
          next,
          !!editing,
          user.role === 'admin' ? 'تأكيد الحفظ؟' : 'إرسال الطلب للمراجعة؟'
        )
      )
        return;
      const type = editing ? 'edit' : 'add';
      const ok =
        user.role === 'admin'
          ? await writePerson(type, next.id, next)
          : await insertRequest({
              reqId: '',
              type,
              targetId: next.id,
              data: next,
              by: user.username,
              createdAt: '',
            });
      if (ok === 'cancelled') return;
      if (ok !== true) throw Error(failure);
      edit(undefined);
      notify(user.role === 'admin' ? 'حُفظ التعديل' : 'أُرسل الطلب للمراجعة');
      refresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : failure);
    }
  }
  return (
    <section>
      <h3>
        دليل الأفراد <small>{results.length} نتيجة</small>
      </h3>
      <input
        className="field"
        type="search"
        aria-label="بحث في الأنساب"
        placeholder="ابحث بالاسم أو سلسلة النسب أو المعرّف"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <p>تظهر أول ٥٠ نتيجة. ضيّق البحث بالمعرّف عند تشابه الأسماء.</p>
      {can.can_moderate && (
        <a className="primary" href="/moderation-screen">
          مراجعة طلبات الأنساب في شاشة المراجعة
        </a>
      )}
      {results.slice(0, 50).map((id) => {
        const p = map.get(id)!;
        return (
          <div className="line" key={id}>
            <div>
              <strong>
                {p.name} {map.get(p.fatherId)?.name}
              </strong>
              <small>
                {id} · {map.get(index.get(id)?.branchId || '')?.name || 'الجد الأكبر'}
              </small>
            </div>
            {can.can_edit && (
              <>
                <button onClick={() => edit(p)}>تعديل</button>
                {p.fatherId && (
                  <button
                    onClick={() => {
                      setParent(id);
                      edit(null);
                    }}
                  >
                    إضافة ابن
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
      {editing !== undefined && (
        <NodeModal
          lineageOnly
          editing={editing}
          parentId={parent}
          persons={people}
          currentUser={user}
          personMap={map}
          onSave={save}
          onClose={() => edit(undefined)}
        />
      )}
    </section>
  );
}
const states = { pending: 'معلّقة', approved: 'معتمدة', rejected: 'مرفوضة' };
type Entry = VisitorFeedback & {
  editorial: boolean;
  decision: keyof typeof states;
  reason: string;
};
function Review({ entry: m, people, refresh, notify }: Tools & { entry?: Entry }) {
  const [pid, link] = useState(m?.person_id || ''),
    [bid, branch] = useState(m?.branch_id || ''),
    [reason, explain] = useState(''),
    [photo, image] = useState(m?.photo || null),
    [busy, wait] = useState(false);
  const branches = mainBranches(people),
    index = useMemo(() => buildNameIndex(people), [people]);
  const links = (
    <div className="fields">
      <label>
        معرّف الشخص
        <input
          className="field"
          value={pid}
          onChange={(e) => {
            const id = e.target.value.trim();
            link(id);
            branch(index.get(id)?.branchId || '');
          }}
        />
        {pid && (people.find((p) => p.id === pid)?.name || 'غير موجود')}
      </label>
      <label>
        الفرع
        <select className="field" value={bid} onChange={(e) => branch(e.target.value)}>
          <option value="">دون فرع</option>
          {branches.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  async function run(task: PromiseLike<{ error: unknown }>) {
    wait(true);
    try {
      if ((await task).error) throw Error();
      notify('حُفظ القرار');
      refresh();
    } catch {
      notify(failure);
    } finally {
      wait(false);
    }
  }
  function decide(verdict: string) {
    if (!m || reason.trim().length < 3) return notify('اكتب سبب القرار في ثلاث حروف على الأقل');
    if (confirm('تأكيد القرار النهائي؟ لن تتغير الشجرة تلقائيًا.'))
      void run(
        createClient().rpc('decide_feedback', {
          item: m.id,
          verdict,
          explanation: reason,
          pid: pid || null,
          bid: bid || null,
        })
      );
  }
  return (
    <div className="review">
      {m && !m.editorial && (
        <>
          <p>{m.message}</p>
          <p>
            {m.name} · {m.phone || 'دون هاتف'} · {m.person_id || 'دون ارتباط'}
          </p>
          {m.reason && <p>القرار · {m.reason}</p>}
          {m.decision === 'pending' && (
            <>
              {m.photo && <img src={m.photo} alt="المرفق" />}
              {links}
              <textarea
                className="field"
                placeholder="سبب القرار (إلزامي)"
                maxLength={500}
                value={reason}
                onChange={(e) => explain(e.target.value)}
              />
              <button className="primary" disabled={busy} onClick={() => decide('approved')}>
                قبول للمراجعة التحريرية
              </button>{' '}
              <button disabled={busy} onClick={() => decide('rejected')}>
                رفض الطلب
              </button>
            </>
          )}
        </>
      )}
      {(!m || (m.editorial && !m.approved_at)) && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run(
              createClient().rpc('save_article', {
                item: m?.id || null,
                category: f.get('section'),
                title_text: f.get('title'),
                body_text: f.get('body'),
                image_data: photo,
                pid: pid || null,
                bid: bid || null,
              })
            );
          }}
        >
          <label>
            القسم
            <select className="field" name="section" defaultValue={m?.section || 'history'}>
              {options(sections)}
            </select>
          </label>
          <label>
            العنوان
            <input
              className="field"
              name="title"
              required
              minLength={3}
              maxLength={110}
              defaultValue={m?.headline || ''}
            />
          </label>
          <label>
            المادة
            <textarea
              className="field"
              rows={5}
              required
              minLength={5}
              maxLength={3000}
              name="body"
              defaultValue={m?.story || ''}
            />
          </label>
          {links}
          <input
            type="file"
            disabled={busy}
            accept="image/png,image/jpeg,image/webp"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) {
                wait(true);
                try {
                  image(await portrait(file));
                } catch {
                  notify('تعذر تجهيز الصورة');
                } finally {
                  wait(false);
                }
              }
            }}
          />
          {photo && (
            <>
              <img src={photo} alt="المرفق" />
              <button type="button" onClick={() => image(null)}>
                إزالة المرفق من المسودة
              </button>
            </>
          )}
          <button className="primary" disabled={busy}>
            حفظ المسودة
          </button>
        </form>
      )}
      {m?.decision === 'approved' && !m.editorial && !m.approved_at && m.kind!=='thanks' &&
        <details>
          <summary>تعديل ارتباط المساهمة قبل النشر</summary>
          {links}
          <button type="button" disabled={busy} onClick={()=>run(createClient().rpc('link_contribution',
            {item:m.id,pid:pid||null,bid:bid||null}))}>حفظ الارتباط</button>
        </details>}
      {m?.decision === 'approved' && <ContentReview key={JSON.stringify([m.id,m.person_id,m.branch_id])} scope="tree" message={m} onChange={refresh} />}
    </div>
  );
}
export function InboxPanel(tools: Tools & { editorial: boolean }) {
  const { people, editorial } = tools;
  const [rows, set] = useState<Entry[]>(),
    [page, go] = useState(0),
    [filters, apply] = useState<Record<string, string>>({}),
    [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    set(undefined);
    fail(false);
    let q = createClient()
      .from('visitor_feedback')
      .select('*')
      .eq('editorial', editorial)
      .order('created_at', { ascending: false })
      .order('id');
    for (const k of ['kind', 'decision', 'branch_id']) if (filters[k]) q = q.eq(k, filters[k]);
    if (filters.date)
      q = q
        .gte('created_at', filters.date + 'T00:00:00Z')
        .lt('created_at', new Date(Date.parse(filters.date) + 86400000).toISOString());
    const word = filters.word?.replace(/[^\p{L}\p{N} ]/gu, '').trim();
    if (word)
      q = editorial
        ? q.ilike('headline', '%' + word + '%')
        : q.or('message.ilike.%' + word + '%,name.ilike.%' + word + '%');
    void q.range(page * 10, page * 10 + 10).then(({ data, error }) => {
      if (live) {
        fail(!!error);
        set(data || []);
      }
    });
    return () => {
      live = false;
    };
  }, [filters, page, editorial]);
  return (
    <section>
      {editorial && (
        <details>
          <summary>＋ إنشاء مسودة جديدة</summary>
          <Review {...tools} />
        </details>
      )}
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          apply(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>);
          go(0);
        }}
      >
        <input
          className="field"
          name="word"
          placeholder={editorial ? 'عنوان المادة' : 'الاسم أو نص المساهمة'}
        />
        {!editorial && (
          <>
            <select className="field" name="kind">
              <option value="">كل الأنواع</option>
              {options(kinds)}
            </select>
            <select className="field" name="decision">
              <option value="">كل الحالات</option>
              {options(states)}
            </select>
          </>
        )}
        <select className="field" name="branch_id">
          <option value="">كل الفروع</option>
          {mainBranches(people).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input className="field" type="date" aria-label="التاريخ بالتوقيت العالمي" name="date" />
        <button className="primary">بحث وتصفية</button>
      </form>
      <p>
        {error
          ? failure
          : !rows
            ? 'جارٍ التحميل…'
            : !rows.length
              ? 'لا توجد نتائج مطابقة'
              : editorial
                ? 'اسحب المنشور قبل تحريره مجددًا.'
                : 'القبول لا ينشر المادة ولا يغيّر بيانات الشجرة.'}
      </p>
      {rows?.slice(0, 10).map((m) => (
        <details key={m.id}>
          <summary>
            {editorial ? m.headline : kinds[m.kind]} ·{' '}
            {m.approved_at ? 'منشور' : editorial ? 'مسودة' : states[m.decision]}{' '}
            <time>{new Date(m.created_at).toLocaleDateString('ar-EG')}</time>
          </summary>
          <Review {...tools} entry={m} />
        </details>
      ))}
      <button disabled={!page} onClick={() => go(page - 1)}>
        السابق
      </button>{' '}
      <button disabled={!rows || rows.length <= 10} onClick={() => go(page + 1)}>
        التالي
      </button>
    </section>
  );
}

export function SettingsPanel({ refresh, notify }: Tools) {
  const [p, set] = useState<Profile>(),
    [busy, wait] = useState(false);
  useEffect(() => {
    readProfile(true)
      .then(set)
      .catch(() => notify(failure));
  }, [notify]);
  if (!p) return <p>بانتظار إعدادات الموقع</p>;
  return (
    <section>
      <h3>هوية الموقع وبياناته العامة</h3>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!confirm('تأكيد حفظ الإعدادات؟ التواصل وواتساب للإدارة فقط. راجع خلو العنوان والتعريف من البيانات الخاصة.')) return;
          wait(true);
          try {
            const { error } = await createClient()
              .from('site_profile')
              .update(p)
              .eq('singleton', true)
              .select('singleton')
              .single();
            if (error) throw Error();
            notify('تم حفظ الإعدادات');
            refresh();
          } catch {
            notify(failure);
          } finally {
            wait(false);
          }
        }}
      >
        {(['heading', 'intro', 'contact', 'facebook', 'whatsapp'] as const).map((key, i) => (
          <label key={key}>
            {
              [
                'العنوان الترحيبي',
                'التعريف بالعائلة',
                'التواصل (خاص بالإدارة)',
                'رابط فيسبوك',
                'رابط واتساب (خاص بالإدارة)',
              ][i]
            }
            <input
              className="field"
              value={p[key]}
              maxLength={[120, 350, 150, 220, 40][i]}
              type={i >= 3 ? 'url' : 'text'}
              onChange={(e) => set({ ...p, [key]: e.target.value })}
            />
          </label>
        ))}
        <label>
          الشعار
          <input
            disabled={busy}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) {
                wait(true);
                try {
                  const logo = await portrait(file);
                  set((v) => v && { ...v, logo });
                } catch {
                  notify('تعذر تجهيز الشعار');
                } finally {
                  wait(false);
                }
              }
            }}
          />
        </label>
        {p.logo && (
          <>
            <img width="80" src={p.logo} alt="الشعار" />
            <button type="button" onClick={() => set({ ...p, logo: null })}>
              استعادة الشعار الأصلي
            </button>
          </>
        )}
        <h3>الأقسام الظاهرة</h3>
        <div className="fields">
          {Object.entries(sections).map(([key, title]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={!p.hidden.includes(key)}
                onChange={(e) =>
                  set({
                    ...p,
                    hidden: e.target.checked
                      ? p.hidden.filter((k) => k !== key)
                      : [...p.hidden, key],
                  })
                }
              />{' '}
              {title}
            </label>
          ))}
        </div>
        <button className="primary" disabled={busy}>
          حفظ الإعدادات
        </button>
      </form>
    </section>
  );
}
export function Roles({ refresh, notify }: Tools) {
  const [tree, setTree] = useState<Supervisor[]>(),
    [content, setContent] = useState<string[]>(),
    [busy, wait] = useState(false);
  useEffect(() => {
    fetchSupervisors()
      .then(setTree)
      .catch(() => notify(failure));
    void createClient()
      .from('feedback_admins')
      .select('user_id')
      .then(({ data, error }) =>
        error ? notify(failure) : setContent((data || []).map((r) => r.user_id))
      );
  }, [notify]);
  async function change(member: string, add: boolean, publish: boolean, name = '') {
    if (
      !confirm(
        (add ? 'منح' : 'سحب') +
          ' صلاحية ' +
          (publish ? 'المحتوى' : 'الأنساب') +
          ' للحساب ' +
          member +
          '؟'
      )
    )
      return;
    wait(true);
    try {
      if (publish) {
        if ((await createClient().rpc('content_access', { member, allow_access: add })).error)
          throw Error();
      } else if (add)
        await addSupervisor(name, member, {
          can_edit: true,
          can_delete: false,
          can_moderate: false,
          can_style: false,
        });
      else await deleteSupervisor(member);
      notify('تم تحديث الصلاحيات');
      refresh();
    } catch {
      notify(failure);
    } finally {
      wait(false);
    }
  }
  return (
    <section>
      <h3>إسناد دور لحساب مصادقة موجود</h3>
      <p>
        مشرف الأنساب يرسل طلبات تعديل فقط. مشرف المحتوى يراجع المساهمات وينشرها. تعيين المدير العام
        خارج هذه الواجهة.
      </p>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void change(
            String(f.get('uid')).trim(),
            true,
            f.get('role') === 'content',
            String(f.get('alias'))
          );
        }}
      >
        <input className="field" name="uid" required placeholder="معرّف حساب Auth" />
        <input className="field" name="alias" placeholder="اسم مشرف الأنساب" />
        <select name="role" className="field">
          <option value="tree">مشرف أنساب</option>
          <option value="content">مشرف محتوى</option>
        </select>
        <button disabled={busy} className="primary">
          منح الدور
        </button>
      </form>
      <h3>مشرفو الأنساب</h3>
      {tree?.map((r) => (
        <div className="line" key={r.id}>
          <span>
            {r.username} · {r.id}
            <small>
              {[
                r.can_edit && 'طلبات',
                r.can_moderate && 'اعتماد',
                r.can_style && 'تنسيق',
                r.can_delete && 'حذف',
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </span>
          <button disabled={busy} onClick={() => change(String(r.id), false, false)}>
            سحب
          </button>
        </div>
      ))}
      <h3>مشرفو المحتوى</h3>
      {content?.map((id) => (
        <div className="line" key={id}>
          {id}
          <button disabled={busy} onClick={() => change(id, false, true)}>
            سحب
          </button>
        </div>
      ))}
    </section>
  );
}
async function revision() {
  const { data, error } = await createClient().from('tree_revision').select('version').single();
  if (error || !data) throw Error();
  return data.version;
}
export function Backup({ notify, refresh }: Tools) {
  const [busy, wait] = useState(false),
    [snapshot, set] = useState<{
      rows: Person[];
      version: number;
      conflicts: number;
      additions: number;
    }>();
  async function processFile(file?: File) {
    wait(true);
    set(undefined);
    try {
      const version = await revision(),
        current = await fetchAllPersons();
      if (!current || version !== (await revision())) throw Error();
      const clean = current.map(({ approvedPhotoPath, ...p }) => p);
      if (!file) {
        checkLineage(clean);
        parseTreeFile(JSON.stringify(clean), true);
        const blob = new Blob(
          [
            JSON.stringify({
              format: 'hewait-tree-v1',
              count: clean.length,
              sha256: await digest(clean),
              rows: clean,
            }),
          ],
          { type: 'application/json' }
        );
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'hewait-' + Date.now() + '.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        return;
      }
      if (file.size > 50 * 1024 * 1024) throw Error();
      const rows = parseTreeFile(JSON.stringify(await verifyFile(await file.text())), true);
      checkLineage(rows);
      const index = new Map(rows.map((p) => [p.id, p]));
      const canonical = (p: Person) => JSON.stringify(p, Object.keys(p).sort());
      const conflicts = clean.filter(
        (p) => !index.has(p.id) || canonical(index.get(p.id)!) !== canonical(p)
      ).length;
      const existing = new Set(clean.map((p) => p.id));
      set({ rows, version, conflicts, additions: rows.filter((p) => !existing.has(p.id)).length });
    } catch {
      notify('فشل التحقق من البصمة أو الأنساب أو ثبات البيانات. لم تُنفّذ استعادة.');
    } finally {
      wait(false);
    }
  }
  async function restore() {
    if (
      !snapshot ||
      snapshot.conflicts ||
      !confirm('تأكيد استعادة المعرّفات الناقصة فقط في معاملة واحدة؟')
    )
      return;
    wait(true);
    try {
      if (snapshot.version !== (await revision())) throw Error();
      const { rows } = snapshot;
      let res = await importPersons(rows);
      if (
        res.matches?.length &&
        confirmImportNames(rows, res.matches) &&
        snapshot.version === (await revision())
      )
        res = await importPersons(rows, true, res.matches);
      if (res.outcome !== 'ok') throw Error();
      notify('عدد السجلات المستعادة ' + res.inserted);
      refresh();
    } catch {
      notify(failure);
    } finally {
      wait(false);
      set(undefined);
    }
  }
  return (
    <section>
      <h3>نسخة شجرة الأنساب</h3>
      <p>
        ملف خاص غير مشفر يشمل بيانات الأفراد والعلاقات والإحداثيات والألوان. احفظه في مكان آمن. لا
        يشمل الصور والمحتوى والحسابات. تكشف البصمة التلف ولا تُثبت هوية المصدر.
      </p>
      <button className="primary" disabled={busy} onClick={() => processFile()}>
        تنزيل نسخة JSON
      </button>
      <h3>فحص واستعادة</h3>
      <p>لا يُستبدل أي سجل موجود. تمنع الاختلافات الاستيراد بالكامل.</p>
      <input
        type="file"
        accept=".json"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void processFile(file);
          e.target.value = '';
        }}
      />
      {snapshot && (
        <>
          <p>
            البصمة سليمة · {snapshot.rows.length} فردًا · {snapshot.conflicts} تعارض ·{' '}
            {snapshot.additions} سجل جديد
          </p>
          {mainBranches(snapshot.rows).map((p) => (
            <span key={p.id}>
              {p.name} · {p.id}　
            </span>
          ))}
          <button disabled={busy || !!snapshot.conflicts || !snapshot.additions} onClick={restore}>
            تأكيد الاستعادة
          </button>
        </>
      )}
    </section>
  );
}
