const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const React = require('react');
const ts = require('typescript');

function loadTs(relativePath, dependencies = {}) {
  const file = path.join(__dirname, '..', relativePath);
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    (name) => dependencies[name] ?? require(name),
    module,
    module.exports
  );
  return module.exports;
}

const { buildNameIndex } = loadTs('src/lib/arabicSearch.ts');
const heritage = loadTs('src/lib/heritage.ts');
const { familyCardQrUrl } = loadTs('src/lib/familyCardLink.ts', { './heritage': heritage });
const { stripCanvasJpegMetadata } = loadTs('src/lib/familyCard.ts', { './familyData': {} });

test('card photo removes the canvas ICC profile and preserves the scan', () => {
  const header = Buffer.from('ffd8ffe000104a46494600010100000100010000','hex');
  const icc = Buffer.from('ffe200104943435f50524f46494c45000101','hex');
  const scan = Buffer.from('ffda0008010100003f0012ff00ffd9','hex');
  const image = Buffer.concat([header,icc,scan]);
  assert.deepEqual(Buffer.from(stripCanvasJpegMetadata(image)),Buffer.concat([header,scan]));
  assert.throws(() => stripCanvasJpegMetadata(Buffer.concat([header,icc])),/Missing JPEG scan/);
});

test('family card QR targets only a published person ID, with no private fields or query', () => {
  const person = { id: 'fixture / 12', name: 'مثال', birthDate: '2000-01-01', phone: 'test' };
  const url = new URL(familyCardQrUrl(person, 'https://example.test/old?token=fixture#previous'));
  assert.equal(url.pathname, '/tree');
  assert.equal(url.search, '');
  assert.equal(heritage.readPersonHash(url.hash), person.id);
  assert.doesNotMatch(url.href, /2000|token|previous|مثال/);
  assert.equal(familyCardQrUrl({ id: 'fixture-12', name: 'خاص' }, url.origin), null);
  assert.equal(familyCardQrUrl(person, 'http://example.test/'), null);
});
const { directoryStats, personHash, readPersonHash, correctionContext } = heritage;
const rows = [
  { id: '0', name: 'حويت' },
  ...['أحمد', 'موسى', 'العزب', 'حسين'].map((name, i) => ({
    name,
    id: String(i + 1),
    fatherId: '0',
  })),
  { id: '5', fatherId: '1', name: 'بنت', branch: 'حسين' },
  { id: '6', fatherId: '1', name: 'بنت' },
  { id: '7', fatherId: '6', name: 'اختبار' },
];
const index = buildNameIndex(rows);
test('branch tiles include each founder and both temporary names, excluding the root', () => {
  const stats = directoryStats(index);
  assert.deepEqual([...stats.counts.values()], [4, 1, 1, 1]);
  assert.equal(stats.root, '0');
  assert.equal(stats.generations, 4);
});
test('lost links never create a new branch', () => {
  const stats = directoryStats(
    buildNameIndex([...rows, { id: '8', fatherId: 'x', name: 'اختبار' }])
  );
  assert.equal(stats.counts.size, 4);
  assert.equal(stats.counts.has('8'), false);
});
test('person links round-trip only the encoded ID', () => {
  for (const id of ['5', '6', 'أ /?#%= +']) assert.equal(readPersonHash(personHash(id)), id);
  assert.equal(readPersonHash('#person=%G'), '');
  assert.equal(readPersonHash('#branches'), '');
});
test('corrections distinguish identical names and derive branch and full lineage', () => {
  assert.notEqual(correctionContext('5', index), correctionContext('6', index));
  assert.match(correctionContext('5', index), /الفرع — أحمد/);
  assert.match(correctionContext('7', index), /اختبار بنت أحمد حويت/);
  assert.match(correctionContext('0', index), /الجد الأكبر/);
  assert.equal(correctionContext('missing', index), '');
});
const render = require('react-dom/server').renderToStaticMarkup;
const Welcome = loadTs('src/app/components/Welcome.tsx', {
  '@/lib/heritage': heritage,
  '@/lib/familyData': { mainBranches: (people) => people.filter((p) => p.fatherId === '0') },
}).default;
test('home renders a search field, four linked branch controls and no canvas', () => {
  const html = render(React.createElement(Welcome, { index, people: rows, query: '' }));
  assert.match(html, /type="search"/);
  assert.equal(html.split('استكشف الفرع').length, 5);
  assert.ok(!html.includes('tree-svg'));
});
test('loading and error present different recovery states without invented totals', () => {
  const page = (failed) =>
    render(React.createElement(Welcome, { index: new Map(), people: [], query: '', failed }));
  assert.match(page(false), /جارٍ تجهيز/);
  assert.doesNotMatch(page(false), /<strong>/);
  assert.match(page(true), /إعادة المحاولة/);
});

const office = loadTs('src/lib/office.ts', { './arabicSearch': { buildNameIndex } });
const founders = ['حويت', 'أحمد', 'موسى', 'العزب', 'حسين', 'QA', 'بنت'].map((name, i) => ({
  name,
  id: String(i),
  fatherId: ['', '0', '0', '0', '0', '1', '5'][i],
}));
test('office previews descendants without altering records', () => {
  const change = office.previewChange(founders, { ...founders[5], fatherId: '2' }, true);
  assert.equal(change.moved, 2);
  assert.equal(change.descendants, 1);
  assert.equal(founders[5].fatherId, '1');
  assert.equal(office.previewChange(founders, { ...founders[6], id: '7' }, false).duplicate, false);
  assert.equal(office.previewChange(founders, { ...founders[5], id: '7' }, false).duplicate, true);
});
test('office rejects invalid parent, cycles, extra founders and ID reuse', () => {
  for (const fatherId of ['0', '6', 'missing', ''])
    assert.throws(() => office.previewChange(founders, { ...founders[5], fatherId }, true));
  assert.throws(() => office.previewChange(founders, founders[5], false));
});
test('snapshot digest checks count and coordinates', async () => {
  const rows = [{ ...founders[0], manualX: 123 }];
  const pack = { format: 'hewait-tree-v1', count: 1, rows, sha256: await office.digest(rows) };
  assert.deepEqual(await office.verifyFile(JSON.stringify(pack)), rows);
  await assert.rejects(office.verifyFile(JSON.stringify({ ...pack, count: 2 })));
  rows[0].manualX = 10;
  await assert.rejects(office.verifyFile(JSON.stringify(pack)));
});
