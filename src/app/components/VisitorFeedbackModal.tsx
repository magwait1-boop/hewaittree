'use client';

import { useMemo, useRef, useState, type FormEvent } from 'react';
import FeedbackDialog from './FeedbackDialog';
import { measure } from '@/lib/siteProfile';
import { submitVisitorFeedback } from '@/lib/visitorFeedbackService';
import {
  FEEDBACK_LIMITS,
  validateVisitorFeedback,
  type VisitorFeedbackErrors,
  type VisitorFeedbackInput,
} from '@/lib/visitorFeedbackValidation';

import { searchPersons, type NameSearchIndex } from '@/lib/arabicSearch';
import { kinds, portrait, type Kind } from '@/lib/familyContent';
import {
  UserRoundPlus,
  Baby,
  PenLine,
  ImagePlus,
  CalendarDays,
  Heart,
  MessageCircle,
  ShieldCheck,
} from 'lucide-react';
const icons = {
  birth: Baby,
  missing: UserRoundPlus,
  correction: PenLine,
  memory: ImagePlus,
  event: CalendarDays,
  thanks: Heart,
  other: MessageCircle,
};
const prompts: Record<Kind, string> = {
  birth: 'اسم المولود واسم الأب. لا تكتب تاريخ الميلاد الكامل أو عنوان الأسرة.',
  missing: 'اكتب اسم الشخص واسم والده وأي تفاصيل تساعد في تحديد موضعه.',
  correction: 'ما المعلومة المطلوب تصحيحها؟ وما الصواب؟',
  memory: 'صف الذكرى ومن يظهر بالصورة والسنة التقريبية إن عُرفت.',
  event: 'صف المناسبة وما تسمح الأسرة بنشره.',
  thanks: 'اكتب تعليقك أو رسالة شكرك.',
  other: 'كيف يمكننا تحسين الشجرة أو توثيق تاريخ العائلة؟',
};
export default function VisitorFeedbackModal({
  onClose,
  suggestedName,
  index,
  initial,
}: {
  onClose: () => void;
  suggestedName?: string;
  index: NameSearchIndex;
  initial: { kind: Kind; id?: string; branchId?: string };
}) {
  const [kind, setKind] = useState(initial.kind);
  const [person, setPerson] = useState(initial.id || '');
  const [branch, setBranch] = useState(initial.branchId || '');
  const [query, setQuery] = useState('');
  const [credit, setCredit] = useState('');
  const [creditBranch, setCreditBranch] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const selected = index.get(person);
  const branchId = selected?.branchId || branch;
  const creditAllowed = kind === 'thanks' && !!branchId && creditBranch === branchId;
  const branches = useMemo(
    () => [...index].filter(([, entry]) => entry.generation === 2 && entry.original !== 'خاص'),
    [index]
  );
  const matches = useMemo(
    () =>
      searchPersons(query, [], index, branch)
        .filter((id) => index.get(id)?.original !== 'خاص')
        .slice(0, 12),
    [index, query, branch]
  );
  const context = selected
    ? [
        kinds[kind],
        selected.lineage,
        'الفرع · ' + (index.get(branchId)?.original || 'الجد الأكبر'),
        'المعرّف · ' + person,
      ].join('\n')
    : '';
  const [form, setForm] = useState<VisitorFeedbackInput>({
    name: '',
    phone: '',
    message: suggestedName ? 'أقترح إضافة شخص باسم ' + suggestedName : '',
  });
  const [errors, setErrors] = useState<VisitorFeedbackErrors>({});
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const submittingRef = useRef(false);

  const update = (field: keyof VisitorFeedbackInput, value: string) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: undefined }));
    setError('');
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || processing) return;
    if (creditAllowed && !/^[ء-غف-يA-Za-z]{1,32}$/.test(credit.trim())) {
      setError('اكتب اسمك الأول فقط دون مسافات أو أرقام، أو ألغِ إظهار الاسم.');
      return;
    }
    if ((query.trim() && !selected) || (person && !selected)) {
      setError('اختر الشخص من نتائج البحث أو امسح البحث.');
      return;
    }
    const result = validateVisitorFeedback(form);
    setErrors(result.errors);
    setError('');
    if (!result.valid) {
      const field = Object.keys(result.errors)[0];
      formRef.current
        ?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${field}"]`)
        ?.focus();
      return;
    }
    submittingRef.current = true;
    setSending(true);
    try {
      await submitVisitorFeedback(result.value, {
        kind,
        person_id: person || null,
        branch_id: branchId || null,
        credit_allowed: creditAllowed,
        credit_name: creditAllowed ? credit.trim() : null,
        photo,
      });
      setForm({ name: '', phone: '', message: '' });
      setSent(true);
      measure('submitted');
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : 'تعذر إرسال الرسالة. حاول مرة أخرى.'
      );
    } finally {
      submittingRef.current = false;
      setSending(false);
    }
  };

  return (
    <FeedbackDialog title="ساهم في توثيق العائلة" onClose={onClose} busy={sending}>
      {sent ? (
        <div className="space-y-5">
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-primary bg-primary/10 p-5 text-foreground"
          >
            <p className="font-bold text-lg mb-2">شكرًا لك، وصلنا طلبك وسنراجعه.</p>
            <p className="text-sm leading-7">
              مشاركتك تساعد في حفظ تاريخ العائلة.
            </p>
          </div>
          <button
            type="button"
            className="btn-base btn-primary min-h-11 w-full justify-center"
            onClick={onClose}
          >
            تم
          </button>
        </div>
      ) : (
        <form ref={formRef} onSubmit={submit} noValidate className="space-y-4" aria-busy={sending}>
          <fieldset disabled={sending || processing} className="contribution">
            <legend>ما الذي تودّ مشاركته؟</legend>
            <div className="kinds">
              {(Object.keys(kinds) as Kind[]).map((key) => {
                const Icon = icons[key];
                return (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={kind === key}
                    onClick={() => {
                      setKind(key);
                      setCreditBranch('');
                      if (key !== 'memory') setPhoto(null);
                      setError('');
                    }}
                  >
                    <Icon size={18} />
                    {kinds[key]}
                  </button>
                );
              })}
            </div>
            <p id="feedback-privacy">
              <ShieldCheck size={21} />
              لن يظهر رقمك للزوار. نستخدمه للتواصل عند الحاجة فقط. لا تُنشر إلا صياغة تراجعها الإدارة بإذن أصحاب الشأن.
            </p>
            {kind === 'correction' && <p>يمكنك طلب تصحيح معلومة أو حذفها. حدّد المعلومة في نص الرسالة دون كتابة تفاصيل حساسة.</p>}
            {kind === 'thanks' && <p>يظهر التعليق المعتمد دون اسم أو فرع تلقائيًا. لا تكتب بيانات التواصل داخل التعليق.</p>}
            {context ? (
              <div className="correction-info">
                {context}
                <button
                  type="button"
                  onClick={() => {
                    setPerson('');
                    setQuery('');
                    setBranch('');
                    setCreditBranch('');
                  }}
                >
                  تغيير الشخص
                </button>
              </div>
            ) : (
              <>
                <label>
                  الفرع الرئيسي (اختياري)
                  <select
                    className="custom-select"
                    value={branch}
                    onChange={(e) => {setBranch(e.target.value); setCreditBranch('');}}
                  >
                    <option value="">كل الفروع</option>
                    {branches.map(([id, p]) => (
                      <option key={id} value={id}>
                        {p.original} حويت
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {kind === 'birth' || kind === 'missing' ? 'الأب في الشجرة' : 'الشخص المقصود'}{' '}
                  (اختياري)
                  <input
                    type="search"
                    className="custom-input"
                    maxLength={180}
                    placeholder="اكتب الاسم ثم اختر البطاقة"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                {query.trim() && (
                  <div className="match-options">
                    {matches.length
                      ? matches.map((id) => (
                          <button
                            type="button"
                            key={id}
                            onClick={() => {
                              setPerson(id);
                              setCreditBranch('');
                              setQuery('');
                              setError('');
                            }}
                          >
                            {index.get(id)?.lineage} · <bdi>{id}</bdi>
                          </button>
                        ))
                      : 'لم نجد اسمًا مطابقًا. يمكنك مسح البحث للإرسال دون ربط.'}
                  </div>
                )}
              </>
            )}
            {kind === 'thanks' && (
              <fieldset>
                <label>
                  <input type="checkbox" disabled={!branchId} checked={creditAllowed}
                    onChange={e=>setCreditBranch(e.target.checked ? branchId : '')} />
                  أوافق على إظهار اسمي الأول والفرع المحدد مع التعليق بعد المراجعة
                </label>
                {!branchId && <small>اختر فرعك أولًا إذا أردت إظهار اسمك.</small>}
                {creditAllowed && <label>الاسم الأول للنشر
                  <input className="custom-input" required maxLength={32} value={credit}
                    onChange={e=>setCredit(e.target.value)} />
                </label>}
              </fieldset>
            )}
            {kind === 'memory' && (
              <label>
                صورة اختيارية · حتى 5 ميجابايت
                <small>أرفق فقط صورة تملك إذن مشاركتها، مع إذن ولي الأمر للأطفال.</small>
                <span className="photo-picker">
                  {photo ? 'استبدال الصورة' : 'اختر صورة من جهازك'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setProcessing(true);
                      setPhoto(null);
                      setError('');
                      try {
                        setPhoto(await portrait(file));
                      } catch {
                        setError(
                          'تعذّرت قراءة الصورة. اختر JPEG أو PNG أو WebP أصغر من 5 ميجابايت.'
                        );
                      } finally {
                        setProcessing(false);
                      }
                    }}
                  />
                </span>
                {processing
                  ? 'جارٍ تجهيز الصورة…'
                  : photo && <img src={photo} alt="معاينة المرفق" />}
              </label>
            )}
            {photo && (
              <button type="button" onClick={() => setPhoto(null)}>
                إزالة المرفق
              </button>
            )}
          </fieldset>
          <div>
            <label htmlFor="feedback-name" className="settings-label">
              اسم الزائر *
            </label>
            <input
              id="feedback-name"
              name="name"

              autoComplete="name"
              required
              maxLength={FEEDBACK_LIMITS.name}
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
              disabled={sending}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'feedback-name-error' : undefined}
              className="custom-input min-h-11"
            />
            {errors.name && (
              <p id="feedback-name-error" role="alert" className="text-danger text-sm mt-1">
                {errors.name}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="feedback-phone" className="settings-label">
              رقم الهاتف (اختياري)
            </label>
            <input
              id="feedback-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              dir="ltr"
              maxLength={FEEDBACK_LIMITS.phone}
              value={form.phone}
              onChange={(event) => update('phone', event.target.value)}
              disabled={sending}
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={errors.phone ? 'feedback-phone-error' : undefined}
              className="custom-input min-h-11 text-right"
            />
            {errors.phone && (
              <p id="feedback-phone-error" role="alert" className="text-danger text-sm mt-1">
                {errors.phone}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="feedback-message" className="settings-label">
              نص المقترح أو التعليق *
            </label>
            <textarea
              id="feedback-message"
              name="message"
              required
              rows={5}
              maxLength={FEEDBACK_LIMITS.message}
              placeholder={prompts[kind]}
              value={form.message}
              onChange={(event) => update('message', event.target.value)}
              disabled={sending}
              aria-invalid={Boolean(errors.message)}
              aria-describedby={`feedback-privacy${errors.message ? ' feedback-message-error' : ''}`}
              className="custom-input resize-y min-h-32"
            />
            {errors.message && (
              <p id="feedback-message-error" role="alert" className="text-danger text-sm mt-1">
                {errors.message}
              </p>
            )}
          </div>
          {error && (
            <p
              role="alert"
              className="text-danger rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm"
            >
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={sending || processing}
            className="btn-base btn-primary min-h-11 w-full justify-center disabled:opacity-60"
          >
            {sending ? 'جارٍ الإرسال…' : 'إرسال للمراجعة'}
          </button>
        </form>
      )}
    </FeedbackDialog>
  );
}
