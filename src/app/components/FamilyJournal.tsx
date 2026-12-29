'use client';
import { useEffect, useState } from 'react';
import {
  BookOpen,
  Images,
  Landmark,
  CalendarDays,
  GitBranch,
  MessagesSquare,
  ArrowLeft,
  PenLine,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { branchHash, sections, type Kind, type Section, type Post } from '@/lib/familyContent';
import { personHash } from '@/lib/heritage';

const icons = {
  figures: Landmark,
  history: BookOpen,
  memories: Images,
  events: CalendarDays,
  updates: GitBranch,
  thanks: MessagesSquare,
};
const invite: Record<Section, [Kind, string]> = {
  figures: ['other', 'اقترح سيرة شخصية'],
  history: ['memory', 'شارك حكاية موثّقة'],
  memories: ['memory', 'أضف صورة أو ذكرى'],
  events: ['event', 'أرسل مناسبة'],
  updates: ['missing', 'اقترح إضافة'],
  thanks: ['thanks', 'اكتب كلمة شكر'],
};

function Entry({ post }: { post: Post }) {
  const [image, setImage] = useState('');
  const [error, setError] = useState(false);
  async function reveal() {
    const { data } = await createClient()
      .from('family_content')
      .select('image')
      .eq('id', post.id)
      .maybeSingle();
    if (data?.image?.startsWith('data:image/jpeg;base64,')) setImage(data.image);
    else setError(true);
  }
  return (
    <article>
      <time dateTime={post.approved_at}>
        {new Date(post.approved_at).toLocaleDateString('ar-EG')}
      </time>
      <h3>{post.headline}</h3>
      <p>{post.story}</p>
      {post.show_photo &&
        (image ? (
          <img src={image} alt={post.headline} />
        ) : (
          <button onClick={reveal}>{error ? 'تعذّر العرض، حاول مجددًا' : 'عرض الصورة'}</button>
        ))}
      {post.person_id && (
        <a href={personHash(post.person_id)}>
          بطاقة الشخص <ArrowLeft size={16} />
        </a>
      )}
      {post.branch_id && (
        <a href={branchHash(post.branch_id)}>
          استكشف الفرع <ArrowLeft size={16} />
        </a>
      )}
    </article>
  );
}

export default function FamilyJournal({ onAdd,hidden }: { hidden:string[];onAdd: (kind: Kind) => void }) {
  const visible=(Object.keys(sections) as Section[]).filter(key=>!hidden.includes(key));
  const [section, setSection] = useState<Section>(visible.includes('history')?'history':visible[0]||'history');
  const [posts, setPosts] = useState<Post[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'failed' | 'ready'>('idle');
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (location.hash === '#journal') document.getElementById('journal')?.scrollIntoView();
  }, []);
  useEffect(() => {
    let active = true;
    async function read() {
      setState('loading');
      try {
        const { data, error } = await createClient()
          .from('family_content')
          .select('id,section,headline,story,approved_at,person_id,branch_id,show_photo')
          .eq('section', section)
          .order('approved_at', { ascending: false })
          .order('id')
          .range(page * 6, page * 6 + 6);
        if (error) throw error;
        if (active) {
          setPosts(data || []);
          setState('ready');
        }
      } catch {
        if (active) setState('failed');
      }
    }
    const element = document.getElementById('journal');
    const observer =
      element && typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              if (entries[0].isIntersecting) {
                observer?.disconnect();
                void read();
              }
            },
            { rootMargin: '150px' }
          )
        : null;
    if (observer && element) observer.observe(element);
    else void read();
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [section, page, refresh]);
  if(!visible.length)return null;
  const [kind, action] = invite[section];
  return (
    <section id="journal" className="welcome-block journal">
      <h2>ذاكرة العائلة</h2>
      <div className="journal-nav" aria-label="أقسام ذاكرة العائلة">
        {visible.map((key) => {
          const Icon = icons[key];
          return (
            <button
              key={key}
              aria-pressed={section === key}
              onClick={() => {
                setPosts([]);
                setState('loading');
                setSection(key);
                setPage(0);
                setRefresh((v) => v + 1);
              }}
            >
              <Icon />
              {sections[key]}
            </button>
          );
        })}
      </div>
      <div className="journal-body">
        <div className="journal-top">
          <h3>{sections[section]}</h3>
          <button onClick={() => onAdd(kind)}>
            <PenLine size={17} />
            {action}
          </button>
        </div>
        {section === 'history' && (
          <a href="/about">
            <BookOpen size={18} />
            اقرأ وثيقة العائلة
          </a>
        )}
        {state === 'ready' ? (
          posts.length ? (
            <div className="stories">
              {posts.slice(0, 6).map((post) => (
                <Entry key={post.id} post={post} />
              ))}
            </div>
          ) : (
            <p>لا توجد مشاركات معتمدة في هذا القسم حتى الآن.</p>
          )
        ) : state === 'failed' ? (
          <button onClick={() => setRefresh((v) => v + 1)}>
            تعذّر تحميل المشاركات. إعادة المحاولة
          </button>
        ) : (
          <p role="status">جارٍ تحميل المشاركات…</p>
        )}
        {page > 0 && <button onClick={() => setPage(page - 1)}>الأحدث</button>}
        {posts.length > 6 && state === 'ready' && (
          <button onClick={() => setPage(page + 1)}>الأقدم</button>
        )}
      </div>
    </section>
  );
}
