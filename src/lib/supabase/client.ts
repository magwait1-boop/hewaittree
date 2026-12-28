import { createBrowserClient } from '@supabase/ssr';

function makeClient(scope: 'tree' | 'inbox') {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      isSingleton: false,
      cookieOptions: { name: 'hewait-' + scope },
      auth: { detectSessionInUrl: false },
    }
  );
}
const clients: Partial<Record<'tree' | 'inbox', ReturnType<typeof makeClient>>> = {};
export function createClient(scope: 'tree' | 'inbox' = 'tree') {
  if (typeof window === 'undefined') return makeClient(scope);
  return (clients[scope] ??= makeClient(scope));
}
