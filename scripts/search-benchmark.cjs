// Compile only the existing search module. No service, network or family records.
const ts = require('typescript');
const fs = require('node:fs');
const source = ts.transpileModule(
  fs.readFileSync(require.resolve('../src/lib/arabicSearch.ts'), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }
).outputText;
function benchmark(api, n) {
  const rows = ['حويت', 'أحمد', 'موسى', 'العزب', 'حسين'].map((name, i) => ({
    id: String(i),
    name,
    fatherId: i ? '0' : '',
  }));
  const names = [
    'محمد',
    'فاطمة',
    'عبد الرحمن',
    'يحيى',
    'مؤمن',
    'علي',
    'محمد',
    'عمر',
    'بنت',
    'حسن',
    'جمال',
  ];
  const expected = [];
  for (let i = 5; i < n; i++) {
    const fatherId = String(1 + Math.floor((i - 5) / 4));
    const name = names[i % names.length];
    rows.push({ id: String(i), name, fatherId });
    if (name === 'محمد' && rows[Number(fatherId)].name === 'علي') expected.push(String(i));
  }
  const start = performance.now();
  const index = api.buildNameIndex(rows);
  const build = performance.now() - start;
  const queries = [
    'محمد',
    'مُحَمَّد عَلى',
    'عبدالرحمن',
    'فاطمه',
    'يحيي',
    'محمد اسمغيرموجود',
    'بنت',
    'مومن',
    'محمد علي',
    'محمد علي حسن',
  ];
  const truth = queries.map((q) => api.searchPersons(q, [], index));
  const valid =
    truth[1].join() === expected.join() &&
    truth[8].join() === expected.join() &&
    truth[5].length === 0 &&
    truth[0].length === rows.filter((p) => p.name === 'محمد').length &&
    expected.length > 0;
  if (!valid) throw Error('unexpected matches');
  const times = [];
  for (let i = 0; i < 60; i++) {
    const start = performance.now();
    const matches = api.searchPersons(queries[i % 10], [], index);
    times.push(performance.now() - start);
    if (matches.length !== truth[i % 10].length) throw Error('unstable');
  }
  times.sort((a, b) => a - b);
  return { n, build, median: times[30], p95: times[56], hits: expected.length, index, rows };
}
if (process.argv.includes('--browser'))
  console.log(
    'window.measureSearch=(n)=>{const exports={};' +
      source +
      ';return (' +
      benchmark.toString() +
      ')(exports,n)}'
  );
else {
  const api = {};
  new Function('exports', source)(api);
  for (const n of [3000, 5000, 10000, 20000]) {
    global.gc?.();
    const initial = process.memoryUsage().heapUsed;
    const { rows, index, ...stats } = benchmark(api, n);
    global.gc?.();
    console.log({
      ...stats,
      heapDelta: process.memoryUsage().heapUsed - initial,
      size: index.size,
      rows: rows.length,
    });
  }
}
