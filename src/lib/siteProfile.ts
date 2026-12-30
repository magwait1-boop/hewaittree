import { createClient } from './supabase/client';
export const defaults = {
  heading: '',
  intro: '',
  contact: '',
  facebook: '',
  whatsapp: '',
  logo: null as string | null,
  hidden: [] as string[],
};
export type Profile = typeof defaults;
export async function readProfile(admin = false): Promise<Profile> {
  const db = createClient();
  const { data, error } = admin
    ? await db.from('site_profile').select('heading,intro,contact,facebook,whatsapp,logo,hidden').single()
    : await db.from('public_profile').select('heading,intro,facebook,logo,hidden').single();
  if (error || !data) throw Error('تعذر تحميل إعدادات الموقع');
  return { ...defaults, ...data };
}
let searched = false;
let converted = false;
let visited = false;
export function measureDestination(destination: string, activity: 'view' | 'share') {
  if (!destination || navigator.doNotTrack === '1') return;
  void Promise.resolve(createClient().rpc('count_destination', { destination, activity })).catch(() => {});
}
export function measure(event_name: 'visit' | 'search' | 'empty' | 'share' | 'card_open' | 'submitted') {
  if (navigator.doNotTrack === '1') return;
  const count = (event_name: string) => {
    void Promise.resolve(createClient().rpc('count_event', { event_name })).catch(() => {});
  };
  if (event_name === 'visit') {
    if (visited) return;
    visited = true;
    // Count tagged group links only. Never send the referrer or the URL.
    if (new URLSearchParams(location.search).get('utm_source') === 'family_facebook_group')
      count('facebook_group');
  }
  if (event_name === 'search' && !searched) {
    searched = true;
    count('search_session');
  }
  if (searched && !converted && (event_name === 'share' || event_name === 'submitted')) {
    converted = true;
    count('converted');
  }
  if (event_name !== 'submitted') count(event_name);
}
