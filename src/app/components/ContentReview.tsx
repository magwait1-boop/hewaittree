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
  const [include, setInclude] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function review(withdraw: boolean) {
    if (busy) return;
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
        consent,
        withdraw,
      });
      if (result.error) throw result.error;
      setConsent(false);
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
        {kinds[message.kind]} · {message.approved_at ? 'منشور' : 'خاص'}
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
                setConsent(false);
              }}
            >
              {Object.entries(sections).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            العنوان العام
            <input
              className="custom-input"
              maxLength={110}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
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
                setConsent(false);
              }}
            />
          </label>
          {message.photo && (
            <label>
              <input
                type="checkbox"
                checked={include}
                onChange={(e) => {
                  setInclude(e.target.checked);
                  setConsent(false);
                }}
              />{' '}
              نشر الصورة بعد التحقق من حقوقها
            </label>
          )}
          <label>
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />{' '}
            راجعت النص والروابط والصورة وحذفت البيانات الحساسة وتحقّقت من موافقة المعنيين وأولياء
            أمور الأطفال.
          </label>
          <button
            className="btn-base btn-primary"
            disabled={busy || !consent || title.trim().length < 3 || body.trim().length < 5}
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
