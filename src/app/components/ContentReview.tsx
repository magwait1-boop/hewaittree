import { useState } from 'react';
import { kinds, sections, portrait } from '@/lib/familyContent';
import { createClient } from '@/lib/supabase/client';
import type { VisitorFeedback } from '@/lib/visitorFeedbackService';

export default function ContentReview({
  scope="inbox",message,
  onChange,
}: {
  scope?:'tree'|'inbox';message: VisitorFeedback;
  onChange: () => void;
}) {
  const [title, setTitle] = useState(message.headline || '');
  const [body, setBody] = useState(message.story || '');
  const [section, setSection] = useState(
    message.section ||
      (
        { memory: 'memories', event: 'events', thanks: 'thanks', other: 'history' } as Record<
          string,
          string
        >
      )[message.kind] ||
      'updates'
  );
  const [consent, setConsent] = useState(false);
  const [protectedPeople, setProtectedPeople] = useState(false);
  const linkWarning =
    ['history','figures'].includes(section) && (!message.person_id || !message.branch_id)
      ? 'اربط الحكاية ببطاقة الشخص وفرعه الصحيح قبل نشرها.'
      : ['events','updates'].includes(section) && !message.person_id && !message.branch_id
        ? 'اربط الخبر بشخص أو فرع قبل نشره.' : '';
  const [include, setInclude] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function review(withdraw: boolean) {
    if (busy || (!withdraw && (linkWarning || !consent || !protectedPeople))) return;
    setBusy(true);
    setError('');
    try {
      let image = null;
      if (!withdraw && include && message.photo?.startsWith('data:image/jpeg;base64,')) {
        const raw = atob(message.photo.slice(23));
        image = await portrait(
          new Blob([Uint8Array.from(raw, (c) => c.charCodeAt(0))], { type: 'image/jpeg' })
        );
      }
      const result = await createClient(scope).rpc('review_family_content', {
        item: message.id,
        category: section,
        title_text: title,
        body_text: body,
        public_image: image,
        consent: consent && protectedPeople,
        withdraw,
      });
      if (result.error) throw result.error;
      setConsent(false);
      setProtectedPeople(false);
      onChange();
    } catch {
      setError('تعذّر حفظ القرار. تحقّق من صلاحيتك والروابط والنص العام وخلوّه من بيانات الاتصال.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="publication">
      <strong>
        {kinds[message.kind]} · {message.approved_at ? (message.privacy_checked_at ? 'منشور' : 'محجوب لحين السحب وإعادة المراجعة') : 'خاص'}
      </strong>
      {message.person_id && (
        <p>
          معرّف الشخص · <bdi>{message.person_id}</bdi>
        </p>
      )}
      {message.branch_id && (
        <p>
          معرّف الفرع · <bdi>{message.branch_id}</bdi>
        </p>
      )}
      {message.photo?.startsWith('data:image/jpeg;base64,') && (
        <img src={message.photo} loading="lazy" alt="مرفق خاص" />
      )}
      {message.approved_at ? (
        <button className="btn-base" disabled={busy} onClick={() => review(true)}>
          سحب من النشر
        </button>
      ) : (
        <details>
          <summary>إعداد نسخة للنشر</summary>
          <label>
            القسم
            <select
              className="custom-select"
              value={section}
              onChange={(e) => {
                setSection(e.target.value);
                setInclude(false);
                setProtectedPeople(false);
                setConsent(false);
              }}
            >
              {Object.entries(sections).filter(([k])=>message.kind!=='thanks'||k==='thanks').map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {linkWarning && <p role="alert">{linkWarning} عدّل الارتباط من لوحة الإدارة.</p>}
          {section==='thanks' && <p>{message.credit_allowed && message.credit_branch===message.branch_id
            ? 'الإسناد المأذون به تلقائيًا · '+message.credit_name+' والفرع المحدد'
            : 'يُنشر دون اسم أو رابط. لا تكتب هوية المرسل في النص.'}</p>}
          <label>
            العنوان العام
            <input
              className="custom-input"
              maxLength={110}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setProtectedPeople(false);
                setConsent(false);
              }}
            />
          </label>
          <label>
            النص العام
            <textarea
              className="custom-input"
              maxLength={3000}
              rows={4}
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                setProtectedPeople(false);
                setConsent(false);
              }}
            />
          </label>
          {message.photo && section!=='thanks' && (
            <label>
              <input
                type="checkbox"
                checked={include}
                onChange={(e) => {
                  setInclude(e.target.checked);
                  setProtectedPeople(false);
                  setConsent(false);
                }}
              />{' '}
              نشر الصورة بعد التحقق من حقوقها
            </label>
          )}
          <label>
            <input type="checkbox" checked={protectedPeople} onChange={e=>setProtectedPeople(e.target.checked)} />
            حذفت العناوين والتواريخ الدقيقة وبيانات الاتصال وتحققت من إذن الأحياء وأولياء أمور الأطفال عند انطباقه.
          </label>
          <label>
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />{' '}
            راجعت النص والروابط وحقوق الصورة، وأوافق على نشر هذه النسخة فقط دون إضافة هوية المعلّق يدويًا.
          </label>
          <button
            className="btn-base btn-primary"
            disabled={busy || !!linkWarning || !consent || !protectedPeople || title.trim().length < 3 || body.trim().length < 5}
            onClick={() => review(false)}
          >
            اعتماد ونشر النسخة العامة
          </button>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
