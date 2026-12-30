'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createClient } from '@/lib/supabase/client';
import { cardFacts, cardFields, cardRelationships, requestedCardChanges, stripCanvasJpegMetadata, type CardField, type CardPatch } from '@/lib/familyCard';
import { familyCardQrUrl } from '@/lib/familyCardLink';
import { portrait } from '@/lib/familyContent';
import FeedbackDialog from './FeedbackDialog';
import '@/styles/family-id-card.css';

type Facts = NonNullable<ReturnType<typeof cardFacts>>;
type Info = { number: string; deceased: boolean };
const digits = new Intl.NumberFormat('ar-EG', { useGrouping: false });
const dates = new Intl.DateTimeFormat('ar-EG', { dateStyle: 'long', timeZone: 'UTC' });
const extraFields = { occupation: 100, residence: 140, contact: 150, notes: 500 } as const;
const logo = '/assets/images/family-id-logo.webp';

function asImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img);
}

export default function FamilyIdCard({ facts, onClose }: { facts: Facts; onClose: () => void }) {
  const [info, setInfo] = useState<Info>();
  const [qr, setQr] = useState('');
  const [loadingError, setLoadingError] = useState(false);
  const [values, setValues] = useState<CardPatch>({});
  const [relationship, setRelationship] = useState<keyof typeof cardRelationships | ''>('');
  const [consent, setConsent] = useState(false);
  const [photoConsent, setPhotoConsent] = useState(false);
  const [showPhoto, setShowPhoto] = useState(true);
  const [showBirth, setShowBirth] = useState(false);
  const [showChildren, setShowChildren] = useState(true);
  const [showDescendants, setShowDescendants] = useState(true);
  const [crop, setCrop] = useState({ x: 50, y: 50, zoom: 100 });
  const [preview, setPreview] = useState(false);
  const [preparedPhoto, setPreparedPhoto] = useState<string>();
  const [brokenStoredPhoto, setBrokenStoredPhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [failedSend, setFailedSend] = useState(false);
  const [png, setPng] = useState<File>();
  const [issued] = useState(() => dates.format(new Date()));
  const card = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const person = facts.person;
  const original: CardPatch = { birth_date: person.birthDate };
  const changes = requestedCardChanges(values, original, photoConsent);
  const storedPhoto = person.approvedPhotoPath?.match(/^\/approved-portraits\/[a-z0-9_-]+\.(webp|png|jpe?g)$/i)?.[0];
  const photo = showPhoto && (preparedPhoto || (!brokenStoredPhoto && storedPhoto));
  const inputDate = values.birth_date || original.birth_date;
  const birthDate = inputDate && /^\d{4}-\d{2}-\d{2}$/.test(inputDate)
    ? new Date(inputDate + 'T00:00:00Z') : null;
  const birth = showBirth && birthDate && Number.isFinite(birthDate.getTime()) ? birthDate : null;
  const children = showChildren && facts.children > 0;
  const descendants = showDescendants && facts.descendants > 0;
  const pending = Boolean((photo && photo === preparedPhoto) || (birth && values.birth_date && inputDate !== original.birth_date));

  useEffect(() => {
    let live = true;
    const id = person.id;
    const url = familyCardQrUrl(person, location.origin);
    if (!url) { setLoadingError(true); return; }
    Promise.all([
      createClient().rpc('family_card_info', { pid: id }),
      import('qrcode').then(({ toDataURL }) => toDataURL(url, { width: 220, margin: 4, errorCorrectionLevel: 'M' })),
    ]).then(([result, code]) => {
      if (result.error || !/^HW-\d{6}$/.test(result.data?.number ?? '')) throw Error();
      if (live) { setInfo(result.data); setQr(code); }
    }).catch(() => { if (live) setLoadingError(true); });
    return () => { live = false; };
  }, [person]);

  useLayoutEffect(() => {
    if (!preview || !viewport.current || !card.current) return;
    const frame = viewport.current;
    const node = card.current;
    const resizer = new ResizeObserver(() => setScale(Math.min(1, frame.clientWidth / 1080)));
    resizer.observe(frame);
    let active = true;
    void document.fonts.ready.then(() => {
      if (!active) return;
      const name = node.querySelector<HTMLElement>('.full-name')!;
      const body = node.querySelector<HTMLElement>('.body')!;
      const style = getComputedStyle(body);
      const available = body.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) -
        parseFloat(style.rowGap) - node.querySelector<HTMLElement>('.support')!.offsetHeight -
        node.querySelector<HTMLElement>('.flourish')!.offsetHeight - 10 -
        ((node.querySelector<HTMLElement>('.prayer')?.offsetHeight ?? 0) + (info?.deceased ? 4 : 0));
      for (let size = 88; size >= 24; size -= 2) {
        name.style.fontSize = size + 'px';
        if (name.scrollHeight <= available) break;
      }
    });
    return () => { active = false; resizer.disconnect(); };
  }, [preview, children, descendants, photo, info?.deceased, pending]);

  useEffect(() => {
    if (!preview || !info || !qr || !card.current) return;
    let active = true;
    const node = card.current;
    Promise.all([document.fonts.ready, ...Array.from(node.querySelectorAll('img'), img => img.decode())])
      .then(() => import('html-to-image'))
      .then(({ toBlob }) => toBlob(node, {
        width: 1080, height: 1350, pixelRatio: 1, style: { transform: 'none' },
      }))
      .then(blob => {
        if (active && blob) setPng(new File([blob], `${info.number}.png`, { type: 'image/png' }));
      })
      .catch(() => { if (active) setMessage('تعذر تجهيز الصورة. أعد فتح المعاينة وحاول مجددًا.'); });
    return () => { active = false; };
  }, [preview, info, qr, photo, inputDate, showBirth, pending, children, descendants]);

  async function cropPhoto() {
    if (!values.photo) return undefined;
    const img = await asImage(values.photo);
    const out = document.createElement('canvas');
    out.width = 380; out.height = 470;
    const factor = Math.max(out.width / img.width, out.height / img.height) * crop.zoom / 100;
    const width = img.width * factor, height = img.height * factor;
    const ctx = out.getContext('2d')!;
    ctx.drawImage(img, (out.width - width) * crop.x / 100, (out.height - height) * crop.y / 100, width, height);
    const encoded = out.toDataURL('image/jpeg', 0.82);
    const input = Uint8Array.from(atob(encoded.slice(encoded.indexOf(',') + 1)), char => char.charCodeAt(0));
    const clean = stripCanvasJpegMetadata(input);
    let binary = '';
    for (let i = 0; i < clean.length; i += 8192) binary += String.fromCharCode(...clean.subarray(i, i + 8192));
    return 'data:image/jpeg;base64,' + btoa(binary);
  }

  async function preparePreview() {
    setBusy(true);
    setMessage('');
    try {
      setPreparedPhoto(photoConsent ? await cropPhoto() : undefined);
      setPreview(true);
    } catch { setMessage('تعذر تجهيز الصورة. اختر صورة أخرى أو ألغِ استخدامها.'); }
    finally { setBusy(false); }
  }

  async function submit() {
    if (!consent || !Object.keys(changes).length || sending) return;
    if (!relationship) { setFailedSend(true); setMessage('حدد علاقتك بصاحب البطاقة لإرسال الطلب.'); return; }
    setSending(true);
    try {
      const updated = { ...changes };
      if (updated.photo) updated.photo = preparedPhoto;
      const { error } = await createClient().rpc('submit_family_card', {
        pid: person.id, relationship, changes: updated, consent, photo_consent: photoConsent,
      });
      if (error) throw error;
      setFailedSend(false);
      setMessage('سُجّل طلب التحديث للمراجعة.');
    } catch {
      setFailedSend(true);
      setMessage('البطاقة جاهزة. تعذر إرسال طلب التحديث ويمكنك إعادة المحاولة.');
    } finally { setSending(false); }
  }

  async function deliver(share: boolean) {
    if (!png || busy) return;
    setBusy(true);
    const data = { files: [png], title: 'بطاقة الانتماء العائلي' };
    try {
      let download = !share || !navigator.canShare?.(data);
      if (!download) {
        try { await navigator.share(data); }
        catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          download = true;
        }
      }
      if (download) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(png);
        link.download = png.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      }
      await submit();
    } finally { setBusy(false); }
  }

  function resetPreview() { setPreview(false); setPng(undefined); }

  return <FeedbackDialog title="تنزيل بطاقتي" onClose={onClose} wide busy={busy}>
    {loadingError && <p role="alert">البطاقة غير متاحة لهذا الفرد حاليًا.</p>}
    {!loadingError && !info && <p role="status">جارٍ تحميل الرقم العائلي…</p>}
    <div className="family-id" style={{ '--preview-scale': scale } as CSSProperties}>
      <div className="card-editor">
        <p><strong>{facts.name}</strong> · {facts.branch} · الجيل {digits.format(facts.generation)}</p>
        {!preview && <div className="grid gap-3">
          <label>صورة محلية اختيارية<input type="file" accept="image/jpeg,image/png,image/webp"
            onChange={async event => {
              const file = event.currentTarget.files?.[0];
              if (!file) return;
              try {
                setValues(previous => ({ ...previous, photo: undefined }));
                setPhotoConsent(false);
                const encoded = await portrait(file);
                setValues(previous => ({ ...previous, photo: encoded }));
                setCrop({ x: 50, y: 50, zoom: 100 }); setMessage('');
              } catch (error) { setMessage((error as Error).message || 'تعذرت قراءة الصورة.'); }
            }} /></label>
          {values.photo && <>
            <label><input type="checkbox" checked={photoConsent} onChange={e => setPhotoConsent(e.target.checked)} /> أوافق على استخدام الصورة لهذه البطاقة</label>
            <div className="card-crop"><img src={values.photo} alt="معاينة قص الصورة" style={{ objectPosition: `${crop.x}% ${crop.y}%`, transform: `scale(${crop.zoom / 100})` }} /></div>
            {(['x','y','zoom'] as const).map((key,i) => <label key={key}>{['القص أفقيًا','القص رأسيًا','تكبير الصورة'][i]} <input type="range" min={key==='zoom'?100:0} max={key==='zoom'?200:100} value={crop[key]} onChange={e => setCrop({ ...crop,[key]:Number(e.target.value) })} /></label>)}
          </>}
          <label>تاريخ الميلاد الاختياري<input type="date" className="custom-input" max={new Date().toISOString().slice(0,10)}
            value={values.birth_date ?? original.birth_date ?? ''} onChange={e => setValues({ ...values,birth_date:e.target.value })} /></label>
          <details>
            <summary>بيانات إضافية للإدارة</summary>
            {(Object.keys(extraFields) as (keyof typeof extraFields)[]).map(key => <label key={key} className="block">{cardFields[key]}
              <input className="custom-input" maxLength={extraFields[key]} value={values[key] || ''} onChange={e => setValues({ ...values,[key]:e.target.value })} />
            </label>)}
          </details>
          <label>العلاقة بصاحب البطاقة<select className="custom-input" value={relationship} onChange={e => setRelationship(e.target.value as typeof relationship)}>
            <option value="">اختياري للتنزيل</option>
            {Object.entries(cardRelationships).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <div className="flex flex-wrap gap-3">
            <label><input type="checkbox" checked={showPhoto} onChange={e => setShowPhoto(e.target.checked)} /> الصورة</label>
            <label><input type="checkbox" checked={showBirth} onChange={e => setShowBirth(e.target.checked)} /> الميلاد</label>
            <label><input type="checkbox" checked={showChildren} onChange={e => setShowChildren(e.target.checked)} /> الأبناء</label>
            <label><input type="checkbox" checked={showDescendants} onChange={e => setShowDescendants(e.target.checked)} /> الذرية</label>
          </div>
          <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> أوافق على إرسال التغييرات للإدارة عند التنزيل أو المشاركة</label>
          <p>يمكنك التنزيل مباشرة. البيانات المحلية لا تثبت الهوية، والمعلومات الإضافية لا تظهر في الصورة.</p>
          <button type="button" className="btn-base btn-primary" disabled={!info || !qr || busy} onClick={() => void preparePreview()}>معاينة بطاقتي</button>
        </div>}
        {preview && <div className="flex flex-wrap gap-2 my-3">
          <button type="button" className="btn-base" disabled={busy} onClick={resetPreview}>تعديل التجهيز</button>
          <button type="button" className="btn-base btn-primary" disabled={!png || busy} onClick={() => void deliver(false)}>تنزيل PNG</button>
          <button type="button" className="btn-base" disabled={!png || busy} onClick={() => void deliver(true)}>مشاركة البطاقة</button>
          {failedSend && <button type="button" className="btn-base" disabled={sending} onClick={() => void submit()}>إعادة إرسال الطلب</button>}
        </div>}
        <p role="status">{message}</p>
      </div>
      {preview && info && <div ref={viewport} className="card-viewport">
        <article ref={card} aria-label="بطاقة الانتماء العائلي"
          className={['card',facts.root&&'root',!photo&&'no-photo',!children&&!descendants&&'no-stats'].filter(Boolean).join(' ')}
          style={{ '--forest': facts.color } as CSSProperties}>
          <div className="corners" aria-hidden="true"><span>❧</span><span>❧</span><span>❧</span><span>❧</span></div>
          <header className="heading"><img className="seal" src={logo} alt="شعار العائلة" />
            <div className="brand">عائلة حويت</div><div className="village">بكفر هلال</div>
            <div className="motto">اعرف أصلك وصِل رحمك.</div><div className="band">بطاقة الانتماء العائلي</div>
          </header>
          <div className="body"><div className="identity">
            <div className="names"><h3 className="full-name">{facts.name}</h3>
              {info.deceased && <p className="prayer">{person.gender === 'أنثى' ? 'رحمها الله' : 'رحمه الله'}</p>}
              <div className="flourish" aria-hidden="true">❧</div>
            </div>
            {photo && <div className="portrait"><img src={photo} alt="الصورة الشخصية" onError={() => {
              if (photo === storedPhoto) { setPng(undefined); setBrokenStoredPhoto(true); }
            }} /></div>}
          </div>
          <div className="support"><div className="generation"><span>الجيل</span><strong>{digits.format(facts.generation)}</strong></div>
            <div><div className="branch"><small>الفرع</small><span>{facts.branch}</span></div>
              {(children || descendants) && <div className="stats">
                {children && <div>الأبناء المباشرون <strong>{digits.format(facts.children)}</strong></div>}
                {descendants && <div>إجمالي الذرية <strong>{digits.format(facts.descendants)}</strong></div>}
              </div>}
              {pending && <p className="pending">تتضمن بيانات بانتظار الاعتماد</p>}
            </div></div>
          </div>
          <div className="meta"><div className="date">
            {birth && <div>تاريخ الميلاد<strong>{dates.format(birth)}</strong></div>}
            <div>تاريخ الإصدار<strong>{issued}</strong></div>
          </div><div className="number">الرقم العائلي الدائم<strong dir="ltr">{info.number}</strong></div>
            <img className="qr" src={qr} alt="رمز QR إلى صفحة الفرد" />
          </div>
          <footer className="footer"><div>تاريخ نحفظه • رحم نصله • إرث نورثه<small dir="ltr">{location.hostname}</small></div></footer>
        </article>
      </div>}
    </div>
  </FeedbackDialog>;
}
