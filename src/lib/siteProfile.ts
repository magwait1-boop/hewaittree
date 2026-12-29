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
export async function readProfile(): Promise<Profile> {
  const { data, error } = await createClient()
    .from('site_profile')
    .select('heading,intro,contact,facebook,whatsapp,logo,hidden')
    .single();
  if (error || !data) throw Error('تعذر تحميل إعدادات الموقع');
  return data;
}
export function measure(event_name: 'visit' | 'search' | 'empty' | 'share') {
  if (navigator.doNotTrack === '1') return;
  void Promise.resolve(createClient().rpc('count_event', { event_name })).catch(() => {});
}
