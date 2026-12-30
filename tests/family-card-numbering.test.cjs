const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { PGlite } = require(process.env.FEEDBACK_PGLITE_PATH || '@electric-sql/pglite');

const draft = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20270102000100_family_card_numbers.sql'), 'utf8');
const fixture = `
  create role anon;
  create role authenticated;
  create role service_role;
  create table public.fam_nodes (id text primary key, name text not null, father_id text not null);
  insert into public.fam_nodes values
    ('d','فرع تجريبي','root'),('a2','بنت','a'),('root','حويت',''),
    ('c','فرع تجريبي','root'),('b','فرع تجريبي','root'),
    ('a1','بنت','a'),('a','فرع تجريبي','root');
`;

test('card numbers follow generation then ID and survive corrections, deletes and reruns', async () => {
  const db = new PGlite();
  const registry = () => db.query(
    'select person_id,ordinal from family_card_private.registry order by ordinal'
  ).then(({ rows }) => rows.map(row => [row.person_id, row.ordinal]));
  try {
    await db.exec(fixture);
    await db.exec(draft);
    const initial = [['root', 1], ['a', 2], ['b', 3], ['c', 4], ['d', 5], ['a1', 6], ['a2', 7]];
    assert.deepEqual(await registry(), initial);

    await db.exec("update fam_nodes set name='اسم مصحح', father_id='b' where id='a2'");
    await assert.rejects(db.exec("update fam_nodes set id='different' where id='a2'"), /original person ID/);
    await db.exec("delete from fam_nodes where id='a1'");
    await assert.rejects(db.exec("insert into fam_nodes values('a1','عينة','a')"), { code: '23505' });
    await db.exec(draft);
    assert.deepEqual(await registry(), initial);

    await db.exec("insert into fam_nodes values('0-new','فرد تجريبي','a'),('1-new','فرد تجريبي','b')");
    const afterInsert = await registry();
    assert.deepEqual(afterInsert.slice(0, initial.length), initial);
    assert(afterInsert[7][1] > initial.at(-1)[1]);
    assert.equal(afterInsert[8][1], afterInsert[7][1] + 1);
    await db.exec(draft);
    assert.deepEqual(await registry(), afterInsert);

    await db.exec('set role anon');
    await assert.rejects(db.query('select * from family_card_private.registry'), { code: '42501' });
  } finally {
    await db.close();
  }
});

test('initial numbering rolls back if a person cannot reach the root', async () => {
  const db = new PGlite();
  try {
    await db.exec(fixture);
    await db.exec("insert into fam_nodes values('unlinked','عينة','unknown')");
    await assert.rejects(db.exec(draft), /Family ancestry needs review/);
    await db.exec('rollback');
    assert.equal((await db.query("select to_regclass('family_card_private.registry') as registry")).rows[0].registry, null);
  } finally {
    await db.close();
  }
});
