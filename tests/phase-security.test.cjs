const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.FEEDBACK_PGLITE_PATH || '@electric-sql/pglite');
const roles = ['admin', 'editor', 'reviewer', 'other', 'designer'];
const uid = (role) => '00000000-0000-4000-8000-00000000000' + (roles.indexOf(role) + 1);
const node = (id, father_id = '') => ({
  id,
  name: 'T' + id,
  father_id,
  branch: 'T',
  gender: '',
  manual_x: 0,
  manual_y: 0,
  updated_at: '2026-01-01',
});
test('isolated PostgreSQL security and data integrity', async (t) => {
  const db = new PGlite();
  const sql = (q, args = []) => db.query(q, args).then((r) => r.rows);
  const one = async (q, args) => (await sql(q, args))[0];
  async function as(role) {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
      roles.includes(role) ? uid(role) : '',
    ]);
    if (role !== 'owner')
      await db.exec('set role ' + (role === 'guest' ? 'anon' : 'authenticated'));
  }
  const load = async (rows, full = true, confirmed = []) =>
    (
      await one('select public.tree_import($1,$2,$3) result', [
        JSON.stringify(rows),
        full,
        confirmed,
      ])
    ).result;
  const dump = () => sql('select * from fam_nodes order by id');
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema public,auth to anon,authenticated,service_role;
      alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
      create table public.supervisors(id bigint primary key,username text,password text);
    `);
    for (const role of roles) await sql('insert into auth.users values($1)', [uid(role)]);
    const dir = path.join(__dirname, '../supabase/migrations');
    for (const file of fs
      .readdirSync(dir)
      .filter((x) => x.endsWith('.sql') && x < '20270102')
      .sort())
      await db.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
    await sql("insert into tree_admins values ($1,'A')", [uid('admin')]);
    for (const role of ['editor', 'reviewer', 'designer'])
      await sql('insert into tree_supervisors values($1,$2,$3,$4,$5,$6)', [
        uid(role),
        role,
        role === 'editor',
        role === 'editor',
        role !== 'designer',
        role === 'designer',
      ]);
    await as('admin');
    await t.test('restore founding snapshot and reject changes to founders', async () => {
      await db.exec('begin');
      try {
        const snapshot = ['حويت', 'أحمد', 'موسى', 'العزب', 'حسين'].map((name, i) => ({
          ...node('x' + i, i ? 'x0' : ''),
          name,
          manual_x: i + 17,
          card_bg_color: '#336699',
        }));
        assert.equal((await load(snapshot)).outcome, 'ok');
        const before = await dump();
        assert.equal(before.length, 5);
        assert.equal(Number(before[2].manual_x), 19);
        assert.equal(before[2].card_bg_color, '#336699');
        await db.exec('savepoint before_change');
        await assert.rejects(
          sql("select tree_write('edit',$1,'x1',true)", [
            JSON.stringify({ id: 'x1', name: 'أحمد', fatherId: 'x2' }),
          ])
        );
        await db.exec('rollback to before_change');
        assert.deepEqual(await dump(), before);
      } finally {
        await db.exec('rollback');
      }
    });
    const root = { ...node('r'), notes: 'private', birth_date: 'private', mother_name: 'private' };
    const child = node('c', 'r');
    assert.deepEqual(await load([root, child]), { outcome: 'ok', inserted: 2 });
    await as('owner');
    await sql("insert into tree_redactions values('c')");
    await t.test('guest sees the projection only and cannot change records', async () => {
      await as('guest');
      const people = await sql('select * from tree_directory order by id');
      assert.equal(people.length, 2);
      assert.equal(people[0].name, 'خاص');
      assert.equal(people[1].name, 'Tr');
      for (const field of ['notes', 'birth_date', 'mother_name'])
        assert.equal(people[1][field], null);
      for (const table of [
        'fam_nodes',
        'tree_admins',
        'tree_supervisors',
        'supervisors',
        'fam_requests',
        'tree_import_log',
        'visitor_feedback',
      ])
        await assert.rejects(sql('select * from ' + table), { code: '42501' });
      await assert.rejects(sql("update fam_nodes set name='x'"), { code: '42501' });
      await assert.rejects(
        sql("insert into app_settings(key,value) values ('fam_tree_settings','{}')"),
        { code: '42501' }
      );
      await assert.rejects(load([root]), { code: '42501' });
    });
    await t.test('ordinary authenticated user cannot assume tree privileges', async () => {
      await as('other');
      assert.equal((await one('select tree_identity() u')).u, null);
      assert.deepEqual(await dump(), []);
      assert.deepEqual(await sql('select * from fam_requests'), []);
      await assert.rejects(sql("select tree_write('delete',null,'c')"), { code: '42501' });
      await assert.rejects(sql("select tree_change('delete',null,'c')"), { code: '42501' });
      await assert.rejects(sql("select tree_style('c','{}')"), { code: '42501' });
      await assert.rejects(
        sql("insert into tree_supervisors(id,username) values($1,'x')", [uid('other')]),
        { code: '42501' }
      );
      await assert.rejects(load([root]), { code: '42501' });
    });
    await t.test('style privilege never changes ancestry', async () => {
      await as('designer');
      await sql(`select tree_style('r','{"manualX":5,"name":"Y","fatherId":"c"}')`);
      assert.deepEqual(
        await one("select name,father_id,manual_x::int x from tree_directory where id='r'"),
        { name: 'Tr', father_id: '', x: 5 }
      );
      await assert.rejects(sql("select tree_submit('delete',null,'r')"), { code: '42501' });
    });
    await t.test(
      'failed inserts and invalid hierarchies roll back including the revision',
      async () => {
        await as('admin');
        const before = await dump();
        const revision = await one('select * from tree_revision');
        for (const [rows, outcome] of [
          [[], 'size'],
          [[root], 'incomplete'],
          [[root, child, child], 'duplicate'],
          [[root, { ...child, father_id: '' }], 'conflict'],
          [[root, child, { ...child, id: 'd', father_id: 'd' }], 'lineage'],
          [[root, child, node('new', 'r'), node('b', 'missing')], 'lineage'],
          [[root, child, node('a', 'b'), node('b', 'a')], 'lineage'],
          [[root, child, node('other')], 'lineage'],
          [[root, child, { ...child, id: '' }], 'format'],
        ]) {
          assert.deepEqual(await load(rows), { outcome, inserted: 0 });
          assert.deepEqual(await dump(), before);
          assert.deepEqual(await one('select * from tree_revision'), revision);
        }
        assert.equal((await sql("select * from tree_import_log where outcome<>'ok'")).length, 9);
      }
    );
    await t.test('repeated import is idempotent and cannot overwrite private fields', async () => {
      await as('admin');
      const rows = [{ ...root, notes: null }, child, node('d', 'r')];
      assert.equal((await load(rows)).inserted, 1);
      assert.equal((await load(rows)).inserted, 0);
      assert.equal((await one("select notes from fam_nodes where id='r'")).notes, 'private');
      await assert.rejects(sql("select tree_write('delete',null,'r')"));
    });
    await t.test(
      'moderation is bound to one current request and forbids self approval',
      async () => {
        await as('editor');
        await sql("select tree_submit('add',$1,'e')", [
          JSON.stringify({ id: 'e', name: 'Te', fatherId: 'r', branch: 'T', manualX: 5 }),
        ]);
        const { req_id } = await one("select req_id from fam_requests where status='pending'");
        const approve = () => sql("select tree_review($1,'approved')", [req_id]);
        await assert.rejects(approve(), { code: '42501' });
        await as('reviewer');
        await approve();
        await assert.rejects(approve());
        assert.equal(
          (await one("select father_id from tree_directory where id='e'")).father_id,
          'r'
        );
      }
    );
    await t.test('a failed review changes neither status nor family', async () => {
      await as('editor');
      await sql("select tree_submit('edit',$1,'e')", [
        JSON.stringify({ id: 'e', name: 'Te', fatherId: 'e' }),
      ]);
      await as('reviewer');
      await assert.rejects(
        sql(
          "select tree_review((select req_id from fam_requests where status='pending'),'approved')"
        )
      );
      assert.equal((await sql("select req_id from fam_requests where status='pending'")).length, 1);
      assert.equal((await one("select father_id from tree_directory where id='e'")).father_id, 'r');
    });
    await t.test('revoked staff permissions stop a new request in the same session', async () => {
      await as('admin');
      await sql("update tree_supervisors set can_edit=false where username='editor'");
      await as('editor');
      await assert.rejects(sql("select tree_submit('add','{}','f')"), { code: '42501' });
    });
    await t.test(
      'updates preserve hidden fields and prevent reparenting a root under a descendant',
      async () => {
        await as('admin');
        const edit = (id, fatherId) =>
          sql("select tree_write('edit',$1,$2)", [
            JSON.stringify({ id, name: 'T' + id, fatherId }),
            id,
          ]);
        await assert.rejects(edit('r', 'e'), /cycle/);
        await edit('r', '');
        assert.equal((await one("select notes from fam_nodes where id='r'")).notes, 'private');
      }
    );
    const write = (kind, id, name, fatherId, confirmed = false) =>
      sql('select tree_write($1,$2,$3,$4)', [
        kind,
        JSON.stringify({ id, name, fatherId }),
        id,
        confirmed,
      ]);
    await t.test(
      'بنت siblings have separate IDs and rename preserves parent and children',
      async () => {
        await as('admin');
        await write('add', 'girl1', 'بنت', 'r');
        await write('add', 'girl2', 'بنت', 'r');
        await write('add', 'next', 'Tnext', 'girl1');
        await assert.rejects(write('add', 'girl1', 'بنت', 'r', true));
        await write('edit', 'girl1', 'Treal', 'r');
        const rows = await sql(
          "select id,name,father_id from fam_nodes where id in ('girl1','girl2','next') order by id"
        );
        assert.deepEqual(rows, [
          { id: 'girl1', name: 'Treal', father_id: 'r' },
          { id: 'girl2', name: 'بنت', father_id: 'r' },
          { id: 'next', name: 'Tnext', father_id: 'girl1' },
        ]);
      }
    );
    await t.test(
      'name and father match irrespective of branch: stop, confirm, retain both',
      async () => {
        const before = await dump();
        await assert.rejects(write('add', 'same', 'Td', 'r'), { code: 'PT409' });
        assert.deepEqual(await dump(), before);
        await write('add', 'same', 'Td', 'r', true);
        await write('add', 'different', 'Td', 'd');
        await write('edit', 'same', 'Td', 'r');
        await assert.rejects(write('edit', 'girl2', 'Td', 'r'), { code: 'PT409' });
        await write('edit', 'girl2', 'Td', 'r', true);
        assert.equal(
          (await sql("select id from fam_nodes where name='Td' and father_id='r'")).length,
          3
        );
        assert.equal((await dump()).length, before.length + 2);
      }
    );
    await t.test(
      'import exempts بنت, warns on same-file and existing matches and still rejects duplicate IDs',
      async () => {
        const girls = ['g3', 'g4'].map((id) => ({ ...node(id, 'r'), name: 'بنت' }));
        assert.deepEqual(await load(girls, false), { outcome: 'ok', inserted: 2 });
        assert.equal((await load([girls[0], girls[0]], false, ['g3'])).outcome, 'duplicate');
        const rows = [
          { ...node('x1', 'r'), name: 'Twin' },
          { ...node('x2', 'r'), name: 'Twin', branch: 'other' },
          { ...node('x3', 'r'), name: 'Td', branch: 'other' },
        ];
        const before = await dump();
        const expected = { outcome: 'confirm_names', matches: ['x1', 'x2', 'x3'], inserted: 0 };
        assert.deepEqual(await load(rows, false), expected);
        assert.deepEqual(await load(rows, false, ['x1']), expected);
        assert.deepEqual(await dump(), before);
        assert.deepEqual(await load(rows, false, expected.matches), { outcome: 'ok', inserted: 3 });
        assert.deepEqual(await load(rows, false), { outcome: 'ok', inserted: 0 });
      }
    );
    await t.test(
      'moderation keeps name matches pending for admin and allows بنت without confirmation',
      async () => {
        await as('admin');
        await sql("update tree_supervisors set can_edit=true where username='editor'");
        for (const [id, name] of [
          ['newTwin', 'Twin'],
          ['g5', 'بنت'],
        ]) {
          await as('editor');
          await sql("select tree_submit('add',$1,$2)", [
            JSON.stringify({ id, name, fatherId: 'r' }),
            id,
          ]);
          await as('reviewer');
          const { req_id } = await one('select req_id from fam_requests where target_id=$1', [id]);
          const approve = (confirmed = false) =>
            sql("select tree_review($1,'approved',$2)", [req_id, confirmed]);
          if (name === 'Twin') {
            await assert.rejects(approve(true), { code: 'PT403' });
            await as('admin');
            await assert.rejects(approve(), { code: 'PT409' });
            assert.equal(
              (await one('select status from fam_requests where req_id=$1', [req_id])).status,
              'pending'
            );
            await approve(true);
          } else await approve();
          assert.equal(
            (await one('select status from fam_requests where req_id=$1', [req_id])).status,
            'approved'
          );
        }
      }
    );
    await t.test('large import rolls back after staging and inserting over 1000 rows', async () => {
      await as('admin');
      const before = await dump();
      const batch = Array.from({ length: 1200 }, (_, i) => node('batch' + i, 'r'));
      batch[1199].father_id = 'absent';
      assert.deepEqual(await load(batch, false), { outcome: 'lineage', inserted: 0 });
      assert.deepEqual(await dump(), before);
      batch[1199].father_id = 'r';
      assert.deepEqual(await load(batch, false), { outcome: 'ok', inserted: 1200 });
      assert.equal((await dump()).length, 1200 + before.length);
    });
    await t.test('preflight rejection logs only fixed reason codes for admins', async () => {
      await as('admin');
      await sql("select tree_file_rejected('file_format')");
      await assert.rejects(sql("select tree_file_rejected('arbitrary input')"));
      assert.equal(
        (await sql("select * from tree_import_log where outcome='file_format'")).length,
        1
      );
      await as('other');
      await assert.rejects(sql("select tree_file_rejected('file_format')"), { code: '42501' });
    });
    await t.test('feedback duplicate and burst limits apply at database boundary', async () => {
      await as('guest');
      const submit = (i) =>
        sql("insert into visitor_feedback(name,phone,message) values('QA','0000000000',$1)", [
          'check ' + i,
        ]);
      await submit(0);
      await assert.rejects(submit(0), { code: 'PT429' });
      for (let i = 1; i < 5; i++) await submit(i);
      await assert.rejects(submit(5), { code: 'PT429' });
    });
    await t.test(
      'family submissions without phone stay private and retain throttling',
      async () => {
        await as('owner');
        await sql('insert into feedback_admins(user_id) values($1)', [uid('admin')]);
        await as('admin');
        assert.equal(
          (await load([node('sa', 'r'), node('sb', 'r'), node('sd', 'sa')], false)).inserted,
          3
        );
        await as('guest');
        const send = (person, branch) =>
          sql(
            "insert into visitor_feedback(name,message,kind,person_id,branch_id) values('QA name','private body','correction',$1,$2)",
            [person, branch]
          );
        for (const pair of [
          ['missing', 'sa'],
          ['sd', 'sb'],
          ['sd', 'sd'],
        ])
          await assert.rejects(send(...pair), { code: '23514' });
        await assert.rejects(
          sql(
            "insert into visitor_feedback(name,message,kind,photo) values('QA','test image','memory','javascript:bad')"
          ),
          { code: '23514' }
        );
        await send('sd', 'sa');
        await assert.rejects(send('sd', 'sa'), { code: 'PT429' });
        await assert.rejects(
          sql("insert into visitor_feedback(name,message,approved_at) values('QA','bypass',now())"),
          { code: '42501' }
        );
        assert.deepEqual(await sql('select * from family_content'), []);
      }
    );
    await t.test(
      'only allowlisted editors publish reviewed copy, withdraw or hide when redacted',
      async () => {
        await as('owner');
        const { id, phone } = await one(
          "select id,phone from visitor_feedback where person_id='sd'"
        );
        assert.equal(phone, null);
        const review = (allow, remove = false, title = 'Public title') =>
          sql("select review_family_content($1,'history',$2,'Public text',null,$3,$4)", [
            id,
            title,
            allow,
            remove,
          ]);
        await as('other');
        await assert.rejects(review(true), { code: '42501' });
        await as('admin');
        await assert.rejects(review(false), { code: '23514' });
        await assert.rejects(review(true, false, '00000000'), { code: '23514' });
        await review(true);
        await as('guest');
        const post = await one('select * from family_content');
        assert.equal(post.story, 'Public text');
        assert.equal(post.branch_id, 'sa');
        for (const k of ['name', 'phone', 'message', 'photo', 'approved_by'])
          assert.ok(!(k in post));
        await as('owner');
        await sql("insert into tree_redactions values('sd')");
        assert.deepEqual(await sql('select * from family_content'), []);
        await sql("delete from tree_redactions where person_id='sd'");
        await as('admin');
        await review(false, true);
        assert.deepEqual(await sql('select * from family_content'), []);
      }
    );
    await t.test(
      'only the approved image derivative is visible, never the private attachment',
      async () => {
        const raw = 'data:image/jpeg;base64,/9j' + 'A'.repeat(32);
        const clean = 'data:image/jpeg;base64,/9j' + 'B'.repeat(32);
        await as('guest');
        await sql(
          "insert into visitor_feedback(name,message,kind,photo) values('QA','private image','memory',$1)",
          [raw]
        );
        assert.deepEqual(await sql('select * from family_content'), []);
        await as('admin');
        const { id } = await one("select id from visitor_feedback where message='private image'");
        const review = (image) =>
          sql("select review_family_content($1,'memories','Image','Test title',$2,true,false)", [
            id,
            image,
          ]);
        await review(null);
        assert.equal((await one('select image from family_content')).image, null);
        await assert.rejects(review('https://invalid.test'), { code: '23514' });
        await review(clean);
        await as('guest');
        const post = await one('select * from family_content');
        assert.equal(post.image, clean);
        assert.equal(post.show_photo, true);
        assert.ok(!JSON.stringify(post).includes(raw));
        await assert.rejects(sql("update family_content set story='updated'"), { code: '42501' });
      }
    );
    await t.test('office roles, audit and counters reject unauthorized writes', async () => {
      await as('guest');
      await sql("select count_event('visit')");
      await assert.rejects(sql("select count_event('sensitive')"));
      await assert.rejects(sql('select office_stats()'), { code: '42501' });
      await assert.rejects(sql('select * from office_log'), { code: '42501' });
      await as('other');
      await assert.rejects(sql('select office_stats()'), { code: '42501' });
      await assert.rejects(sql('select content_access($1,true)', [uid('other')]), {
        code: '42501',
      });
      await as('admin');
      await sql('select content_access($1,true)', [uid('other')]);
      await sql("update site_profile set heading='QA'");
      await assert.rejects(sql("update site_profile set facebook='javascript:bad'"));
      assert.equal((await one('select office_stats() s')).s.metrics.visit, 1);
      await assert.rejects(sql('delete from office_log'), { code: '42501' });
      await as('other');
      assert.equal((await one('select tree_identity() u')).u.content, true);
      assert.deepEqual(await sql("update site_profile set heading='bad' returning *"), []);
      assert.deepEqual(await sql('select * from office_log'), []);
      await assert.rejects(sql("select tree_write('edit','{}','r',false)"), { code: '42501' });
    });
    await t.test('draft, edit, publish, hide, withdraw and revoke', async () => {
      const save = (id, title) =>
        one("select save_article($1,'history',$2,'QA body','sd','sa',null) id", [id, title]);
      const id = (await save(null, 'Draft')).id;
      await save(id, 'Edited');
      assert.equal((await sql('select * from family_content where id=$1', [id])).length, 0);
      await sql("select review_family_content($1,'history','Edited','QA body',null,true,false)", [
        id,
      ]);
      await assert.rejects(save(id, 'Overwrite'));
      await as('guest');
      assert.equal(
        (await one('select headline from family_content where id=$1', [id])).headline,
        'Edited'
      );
      await as('admin');
      await sql("update site_profile set hidden='{history}'");
      assert.equal((await sql('select * from family_content where id=$1', [id])).length, 0);
      await sql('select review_family_content($1,null,null,null,null,false,true)', [id]);
      await sql('select content_access($1,false)', [uid('other')]);
      const entries = await sql('select * from office_log where target=$1', [id]);
      assert.ok(entries.length >= 4 && !JSON.stringify(entries).includes('QA body'));
      await as('other');
      await assert.rejects(save(null, 'denied'), { code: '42501' });
    });
    await t.test('one recorded decision per submission and no mutation of genealogy', async () => {
      await as('guest');
      await sql("insert into visitor_feedback(name,message) values('QA','office test')");
      await as('admin');
      const id = (await one("select id from visitor_feedback where message='office test'")).id;
      const decide = (state, why) =>
        sql("select decide_feedback($1,$2,$3,'sd','sa')", [id, state, why]);
      assert.ok((await one('select office_stats() s')).s.metrics.contributions>=1);
      const prior = await dump();
      await assert.rejects(decide('approved', ''));
      await decide('approved', 'checked');
      await assert.rejects(decide('rejected', 'repeat'));
      assert.equal(
        (await one('select person_id from visitor_feedback where id=$1', [id])).person_id,
        'sd'
      );
      assert.deepEqual(await dump(), prior);
    });
  } finally {
    await db.close();
  }
});
