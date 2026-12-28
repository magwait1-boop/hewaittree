import { createClient } from '@supabase/supabase-js';

// Authenticate the bearer with GoTrue and resolve permissions in Postgres.
// No service key: all subsequent writes must pass the same database policies.
export async function POST(request: Request) {
  const reply = (status: number, user: unknown = null) =>
    Response.json({ user }, { status, headers: { 'Cache-Control': 'no-store' } });
  // Next may rewrite request.url to localhost behind its internal proxy.
  // Only accept the actual browser origin, never arbitrary forwarded headers.
  const url = new URL(request.url);
  const host = request.headers.get('host') ?? url.host;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const expected = process.env.TREE_APP_ORIGIN ?? (local ? url.protocol : 'https:') + '//' + host;
  const site = request.headers.get('sec-fetch-site');
  if (request.headers.get('origin') !== expected || (site && site !== 'same-origin'))
    return reply(403);
  if (Number(request.headers.get('content-length')) > 0 || request.headers.has('transfer-encoding'))
    return reply(400);
  // NextRequest can expose a readable stream even for a zero-byte POST.
  if (request.body) {
    const reader = request.body.getReader();
    try {
      if (!(await reader.read()).done) return reply(400);
    } catch {
      return reply(400);
    } finally {
      reader.releaseLock();
    }
  }
  const auth = request.headers.get('authorization') || '';
  if (auth.length > 8192 || !/^Bearer [\w.-]+$/.test(auth)) return reply(401);
  try {
    const db = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { headers: { Authorization: auth } },
      }
    );
    const identity = await db.auth.getUser(auth.slice(7));
    if (identity.error || !identity.data.user) return reply(401);
    const { data, error } = await db.rpc('tree_identity');
    if (error) return reply(503);
    if (!data || !['admin', 'supervisor'].includes(data.role)) return reply(403);
    return reply(200, data);
  } catch {
    return reply(503);
  }
}
