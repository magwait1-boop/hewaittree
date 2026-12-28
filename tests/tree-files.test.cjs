const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const mod = { exports: {} };
new Function(
  'module',
  'exports',
  'require',
  ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/treeFiles.ts'), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
)(mod, mod.exports, require);
const { parseTreeFile, exportTreeCSV } = mod.exports;
const base = {
  id: 'r',
  fatherId: '',
  branch: '',
  name: 'T',
  notes: 'line1, "field"\nline2',
  manualX: -12,
  manualY: 0,
  gender: '',
};
test('import rejects null IDs, duplicates, cycles, missing parents, invalid types and extra roots', () => {
  for (const rows of [
    [],
    [{}],
    [{ ...base, id: null }],
    [base, base],
    [base, { ...base, id: 'x' }],
    [{ ...base, fatherId: 'x' }],
    [base, { ...base, id: 'x', fatherId: 'y' }, { ...base, id: 'y', fatherId: 'x' }],
    [{ ...base, manualX: 'NaN' }],
    [{ ...base, branch: 2 }],
    [{ ...base, role: 'admin' }],
  ])
    assert.throws(() => parseTreeFile(JSON.stringify(rows), true));
});
test('quoted UTF-8 data survives CSV round trip and invalid rows cannot disappear', () => {
  const csv = exportTreeCSV([base]);
  const [person] = parseTreeFile(csv, false);
  for (const [key, value] of Object.entries(base)) assert.equal(person[key], value);
  assert.throws(() => parseTreeFile(csv + '\r\nmissing,row', false));
  assert.throws(() => parseTreeFile('id,name,branch,fatherId\nr,"unterminated,,', false));
});
test('spreadsheet formula characters are escaped in exported CSV', () => {
  assert.match(exportTreeCSV([{ ...base, notes: '=1+1' }]), /'=1\+1/);
});
