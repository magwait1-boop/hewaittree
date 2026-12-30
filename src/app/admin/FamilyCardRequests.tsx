'use client';

import { useEffect, useState } from 'react';
import { cardFields, cardRelationships, type CardField, type CardPatch } from '@/lib/familyCard';
import { createClient } from '@/lib/supabase/client';

type Request = {
  id: string; name: string | null; relationship: keyof typeof cardRelationships;
  patch: CardPatch; current: CardPatch | null; stale: boolean;
};

function Photo({ value }: { value?: string }) {
  return value?.startsWith('data:image/jpeg;base64,')
    ? <img className="max-h-40" src={value} alt="صورة خاصة للمراجعة" />
    : <p>غير مسجلة</p>;
}

function Review({ item, done }: { item: Request; done: () => void }) {
  const [selected, choose] = useState<CardPatch>({ ...item.patch });
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState('');
  const [stale, setStale] = useState(item.stale);
  async function save(decision: 'approved' | 'rejected') {
    setWorking(true);
    try {
      const { error } = await createClient().rpc('review_family_card', {
        item: item.id, decision, selected: decision === 'approved' ? selected : {},
      });
      if (!error || error.message.includes('card_request_already_reviewed')) { done(); return; }
      if (error.message.includes('card_request_stale')) setStale(true);
      else setStatus('تعذّر حفظ القرار. راجع القيم المحددة وحاول مجددًا.');
    } catch { setStatus('تعذّر الاتصال. حاول مجددًا.'); }
    finally { setWorking(false); }
  }
  return <article className="my-4 border rounded-lg p-3">
    <h4>{item.name || 'السجل غير متاح'} · {cardRelationships[item.relationship]}</h4>
    {stale && <p role="alert">تغيّر السجل بعد تقديم الطلب. راجع التحديث الأحدث قبل الاعتماد.</p>}
    {(Object.keys(cardFields) as CardField[]).filter(field => item.patch[field]).map(field =>
      <div key={field} className="grid gap-2 sm:grid-cols-2 my-3">
        <div>الحالي · {cardFields[field]} {field === 'photo' ? <Photo value={item.current?.photo} /> : <p>{item.current?.[field] || 'غير مسجل'}</p>}</div>
        <div><label><input type="checkbox" checked={Object.hasOwn(selected,field)} onChange={e => {
          if (e.target.checked) choose({ ...selected,[field]:item.patch[field] });
          else { const rest = { ...selected }; delete rest[field]; choose(rest); }
        }} /> اعتماد {cardFields[field]}</label>
        {field === 'photo' ? <Photo value={item.patch.photo} /> : <input
          aria-label={'المقترح · ' + cardFields[field]} className="custom-input" type={field === 'birth_date' ? 'date' : 'text'}
          disabled={!Object.hasOwn(selected,field)} value={selected[field] ?? item.patch[field] ?? ''}
          onChange={e => choose({ ...selected,[field]:e.target.value })} />}</div>
      </div>)}
    <p role="status">{status}</p>
    <button type="button" disabled={working || stale || !Object.values(selected).some(Boolean)} onClick={() => void save('approved')}>اعتماد الحقول المحددة</button>{' '}
    <button type="button" disabled={working} onClick={() => void save('rejected')}>رفض الطلب</button>
  </article>;
}

export default function FamilyCardRequests() {
  const [opened, open] = useState(false);
  const [rows, setRows] = useState<Request[]>([]);
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!opened) return;
    let live = true;
    setStatus('جارٍ تحميل الطلبات…');
    setRows([]);
    void createClient().rpc('list_family_card_requests', { request_offset: offset }).then(({ data,error }) => {
      if (!live) return;
      if (error) setStatus('تعذر تحميل طلبات البطاقات.');
      else { setRows(data || []); setStatus(data?.length ? '' : 'لا توجد طلبات معلّقة في هذه الصفحة.'); }
    });
    return () => { live = false; };
  }, [opened,offset,revision]);
  return <section>
    <details onToggle={e => open(e.currentTarget.open)}>
      <summary>طلبات تحديث بطاقات الانتماء</summary>
      {opened && <>
        <p>قبول الصورة يحفظها للمراجعة والاستخدام الخاص.</p>
        <p role="status">{status}</p>
        {rows.map(item => <Review key={item.id} item={item} done={() => refresh(n => n+1)} />)}
        <button type="button" disabled={!offset} onClick={() => setOffset(offset-10)}>السابق</button>{' '}
        <button type="button" disabled={rows.length<10} onClick={() => setOffset(offset+10)}>التالي</button>
      </>}
    </details>
  </section>;
}
