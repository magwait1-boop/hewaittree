const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const sharp = require('sharp');
const { PGlite } = require(process.env.FEEDBACK_PGLITE_PATH || '@electric-sql/pglite');

test('family card requests keep details private, accept the exact diff and prevent stale or repeated reviews', async () => {
  const db = new PGlite();
  const admin = '00000000-0000-4000-8000-000000000001';
  const editor = '00000000-0000-4000-8000-000000000002';
  const files = path.join(__dirname, '../supabase/migrations');
  const row = async (q, values) => (await db.query(q, values)).rows[0];
  const mode = async (role, id = '') => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
    await db.exec('set role ' + role);
  };
  const send = (patch, consent = true, photoConsent = true, id = 'p') =>
    db.query("select submit_family_card($1,'relative',$2,$3,$4)",[id,JSON.stringify(patch),consent,photoConsent]);
  const review = (id, decision, patch) => db.query('select review_family_card($1,$2,$3)',[id,decision,JSON.stringify(patch)]);
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema public,auth to anon,authenticated,service_role;
      alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
      create table supervisors(id bigint primary key,username text,password text);
    `);
    for (const name of fs.readdirSync(files).filter(name => name.endsWith('.sql') && name < '20270102').sort()) {
      await db.exec(fs.readFileSync(path.join(files,name),'utf8'));
    }
    await db.query('insert into auth.users values($1),($2)',[admin,editor]);
    await db.query("insert into tree_admins values($1,'A')",[admin]);
    await db.query('insert into feedback_admins(user_id) values($1)',[editor]);
    await db.exec(`insert into fam_nodes(id,name,father_id) values
      ('root','حويت',''),('a','أحمد','root'),('b','موسى','root'),('c','حسين','root'),('d','العزب','root'),
      ('p','عينة','a'),('hidden','خاصة','b');
      insert into tree_redactions(person_id) values('hidden');`);
    for (const name of fs.readdirSync(files).filter(name => name.startsWith('20270102')).sort()) {
      await db.exec(fs.readFileSync(path.join(files,name),'utf8'));
    }
    const original = await row("select id,father_id,manual_x,manual_y from fam_nodes where id='p'");
    const img = await sharp({ create:{ width:24,height:30,channels:3,background:'#333' } }).jpeg().toBuffer();
    const photo = 'data:image/jpeg;base64,' + img.toString('base64');
    const withExif = 'data:image/jpeg;base64,' + Buffer.concat([img.subarray(0,2),Buffer.from('ffe10008457869660000','hex'),img.subarray(2)]).toString('base64');
    await mode('anon');
    assert.equal((await row("select family_card_info('hidden') as value")).value,null);
    assert.match((await row("select family_card_info('p') as value")).value.number,/^HW-00000[67]$/);
    await assert.rejects(db.query('select list_family_card_requests()'),{code:'42501'});
    await assert.rejects(db.query('select * from family_card_private.requests'),{code:'42501'});
    await assert.rejects(send({occupation:'مهنة'},false),{code:'23514'});
    await assert.rejects(send({photo},true,false),{code:'23514'});
    await assert.rejects(send({photo:withExif}),{code:'23514'});
    await assert.rejects(send({name:'اسم جديد'}),{code:'23514'});
    await assert.rejects(send({occupation:'مهنة'},true,true,'hidden'),{code:'42501'});
    const patch = { birth_date:'2001-01-02', occupation:'عينة', contact:'خاص', photo };
    await send(patch);
    await send(patch);
    await mode('authenticated',editor);
    await assert.rejects(db.query('select list_family_card_requests()'),{code:'42501'});
    await mode('authenticated',admin);
    let queue = (await row('select list_family_card_requests() as queue')).queue;
    assert.equal(queue.length,1);
    assert.equal(queue[0].current.birth_date,undefined);
    const request = queue[0].id;
    await review(request,'approved',{birth_date:'2001-01-03',photo});
    await assert.rejects(review(request,'approved',{birth_date:'2001-01-03'}),/already_reviewed/);
    await mode('anon');
    assert.equal((await row("select birth_date from tree_directory where id='p'")).birth_date,null);
    await send({birth_date:'2001-01-03'}); // no diff
    await send({notes:'عينة لاحقة'});
    await db.exec('reset role');
    assert.deepEqual(await row("select id,father_id,manual_x,manual_y from fam_nodes where id='p'"),original);
    assert.deepEqual((await row("select details from family_card_private.profiles where person_id='p'")).details,{photo});
    assert.equal((await row("select birth_date from fam_nodes where id='p'")).birth_date,'2001-01-03');
    await db.exec("update fam_nodes set notes='تحديث أحدث' where id='p'");
    await mode('authenticated',admin);
    queue = (await row('select list_family_card_requests() as queue')).queue;
    assert.equal(queue.length,1);
    assert.equal(queue[0].stale,true);
    await assert.rejects(review(queue[0].id,'approved',{notes:'عينة لاحقة'}),/card_request_stale/);
    await review(queue[0].id,'rejected',{});
    assert.deepEqual((await row('select list_family_card_requests() as queue')).queue,[]);
    assert.equal(Number((await row("select count(*) n from office_log where entity='family_card_request'")).n),2);
  } finally {
    await db.close();
  }
});
