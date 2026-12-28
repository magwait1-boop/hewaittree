const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const mod = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(
    fs.readFileSync(path.join(__dirname, '../src/lib/nameConfirmation.ts'), 'utf8'),
    {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }
  ).outputText
)(mod, mod.exports);
const { withNameConfirmation, confirmImportNames } = mod.exports;
const match = { error: { code: 'PT409', message: 'tree_name_match' } };
test('a successful write never asks for confirmation', async () => {
  assert.equal(
    await withNameConfirmation(
      async (confirmed) => {
        assert.equal(confirmed, false);
        return { error: null };
      },
      () => assert.fail()
    ),
    true
  );
});
test('cancel stops saving, explicit admin consent retries once', async () => {
  for (const consent of [true, false]) {
    const calls = [];
    const result = await withNameConfirmation(
      async (confirm) => {
        calls.push(confirm);
        return confirm ? { error: null } : match;
      },
      () => consent
    );
    assert.deepEqual(calls, consent ? [false, true] : [false]);
    assert.equal(result, consent ? true : 'cancelled');
  }
});
test('ID conflicts and permission errors cannot be overridden by confirmation', async () => {
  for (const [code, message, expected] of [
    ['23505', 'unique', false],
    ['PT403', 'tree_admin_required', 'admin_required'],
    ['PT409', 'other', false],
  ]) {
    assert.equal(
      await withNameConfirmation(
        async () => ({ error: { code, message } }),
        () => assert.fail()
      ),
      expected
    );
  }
});
test('batch confirmation shows every flagged ID, cancellation aborts the entire import', () => {
  const people = Array.from({ length: 9 }, (_, i) => ({ id: 'id-' + i, name: 'T', fatherId: 'r' }));
  const ids = people.slice(1).map((x) => x.id);
  const shown = [];
  assert.equal(
    confirmImportNames(people, ids, (s) => {
      shown.push(s);
      return true;
    }),
    true
  );
  assert.equal(shown.length, 2);
  for (const id of ids) assert.ok(shown.join(' ').includes(id));
  assert.ok(!shown.join(' ').includes('id-0'));
  assert.equal(
    confirmImportNames(people, ids, (s) => !s.includes('id-8')),
    false
  );
  assert.equal(
    confirmImportNames(people, ['absent'], () => assert.fail()),
    false
  );
});
