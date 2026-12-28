const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

function loadTs(relativePath, dependencies = {}) {
  const file = path.join(__dirname, '..', relativePath);
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    (name) => dependencies[name] ?? require(name),
    module,
    module.exports
  );
  return module.exports;
}

const origin = 'https://tree.example';
const request = (headers = {}, body) =>
  new Request(origin + '/api/admin-login', {
    method: 'POST',
    headers: { origin, authorization: 'Bearer mock', ...headers },
    body,
  });
function route(user, role, error = null) {
  return loadTs('src/app/api/admin-login/route.ts', {
    '@supabase/supabase-js': {
      createClient(_url, _key, config) {
        assert.equal(config.global.headers.Authorization, 'Bearer mock');
        return {
          auth: { getUser: async (token) => ({ data: { user: token === 'mock' ? user : null } }) },
          rpc: async (fn) => {
            assert.equal(fn, 'tree_identity');
            return { data: role, error };
          },
        };
      },
    },
  });
}
test('server session requires both verified Auth identity and live membership', async () => {
  const admin = { role: 'admin', username: 'A' };
  const ok = await route({ id: '1' }, admin).POST(request());
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await ok.json(), { user: admin });
  assert.equal((await route(null, admin).POST(request())).status, 401);
  assert.equal((await route({ id: '1' }, null).POST(request())).status, 403);
  assert.equal((await route({ id: '1' }, admin, true).POST(request())).status, 503);
});
test('cross-origin, missing bearer, forged local role and oversized input fail closed', async () => {
  const api = route({ id: '1' }, { role: 'admin' });
  assert.equal((await api.POST(request({ origin: 'https://untrusted.example' }))).status, 403);
  assert.equal((await api.POST(request({ authorization: '' }))).status, 401);
  assert.equal(
    (await api.POST(request({ authorization: 'Bearer ' + 't'.repeat(9000) }))).status,
    401
  );
  assert.equal((await api.POST(request({}, '{"role":"admin"}'))).status, 400);
  assert.equal((await api.POST(request({}, 'x'.repeat(9999)))).status, 400);
});
