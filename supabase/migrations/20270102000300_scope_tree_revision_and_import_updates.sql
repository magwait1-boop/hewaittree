begin;
set local lock_timeout = '5s';

-- The revision table has exactly one permitted key. Keep safeupdate enabled
-- and scope the refresh triggered by changes to the tree and its redactions.
create or replace function public.bump_tree_revision()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.tree_revision set version=version+1 where singleton=true;
  return null;
end $$;

-- The batch primary key guarantees non-null IDs. Restrict the timestamp
-- update explicitly while keeping the rest of the import validation intact.

create or replace function public.tree_import(payload jsonb, full_snapshot boolean, confirmed_ids text[] default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n integer:=0; added integer:=0; result text:='ok'; matches text[];
begin
  if not public.tree_can('admin') then raise insufficient_privilege; end if;
  begin
    if jsonb_typeof(payload) is distinct from 'array' or full_snapshot is null then raise exception 'format'; end if;
    n:=jsonb_array_length(payload);
    if n not between 1 and 25000 or octet_length(payload::text)>33554432 then raise exception 'size'; end if;
    lock table public.fam_nodes in share row exclusive mode;
    if exists(select from jsonb_array_elements(payload) x where
      jsonb_typeof(x->'id') is distinct from 'string' or jsonb_typeof(x->'name') is distinct from 'string'
      or jsonb_typeof(x->'father_id') is distinct from 'string' or jsonb_typeof(x->'branch') is distinct from 'string'
      or char_length(x->>'id')>256 or char_length(x->>'name')>500
      or x->>'father_id'<>btrim(x->>'father_id')
      or x->>'id'<>btrim(x->>'id') or btrim(x->>'id')='' or btrim(x->>'name')='')
      then raise exception 'format'; end if;
    create temporary table tree_batch on commit drop as
      select * from jsonb_populate_recordset(null::public.fam_nodes,payload);
    alter table pg_temp.tree_batch add primary key(id);
    create index on pg_temp.tree_batch(father_id);
    create index on pg_temp.tree_batch(father_id,btrim(name));
    analyze pg_temp.tree_batch;
    update pg_temp.tree_batch set updated_at=clock_timestamp() where id is not null;
    if full_snapshot and exists(select from public.fam_nodes f where not exists(select from pg_temp.tree_batch b where b.id=f.id))
      then raise exception 'incomplete'; end if;
    if exists(select from pg_temp.tree_batch b join public.fam_nodes f using(id)
       where (f.name,f.father_id,f.branch) is distinct from (b.name,b.father_id,b.branch))
      then raise exception 'conflict'; end if;
    -- Compare new people with both the current tree and the rest of this file.
    -- The primary key check above always runs, including for placeholder names.
    select array_agg(b.id order by b.id) into matches
    from pg_temp.tree_batch b left join public.fam_nodes f on f.id=b.id
    where f.id is null and btrim(b.name)<>'بنت' and (
      exists(select from public.fam_nodes a where a.father_id=b.father_id and btrim(a.name)=btrim(b.name))
      or exists(select from pg_temp.tree_batch a where a.id<>b.id
        and a.father_id=b.father_id and btrim(a.name)=btrim(b.name)));
    if matches is not null and (matches <@ confirmed_ids) is not true then
      raise exception 'confirm_names';
    end if;
    -- Insert only missing IDs. Existing people are never replaced by a CSV.
    insert into public.fam_nodes select b.* from pg_temp.tree_batch b
      where not exists(select from public.fam_nodes f where f.id=b.id);
    get diagnostics added=row_count;
    if (select count(*) from public.fam_nodes where father_id='')<>1 or
      (with recursive reachable(id) as (
        select id from public.fam_nodes where father_id=''
        union select f.id from public.fam_nodes f join reachable r on f.father_id=r.id
      ) select count(*) from reachable)<>(select count(*) from public.fam_nodes)
      then raise exception 'lineage'; end if;
    drop table pg_temp.tree_batch;
  exception when others then
    added:=0;
    result:=case when sqlstate='23505' then 'duplicate'
      when sqlstate='P0001' and sqlerrm in ('format','size','incomplete','conflict','duplicate','lineage','confirm_names')
      then sqlerrm else 'invalid' end;
  end;
  insert into public.tree_import_log(actor,submitted,inserted,outcome) values(auth.uid(),n,added,result);
  if result='confirm_names' then
    return jsonb_build_object('outcome',result,'inserted',0,'matches',matches);
  end if;
  return jsonb_build_object('outcome',result,'inserted',added);
end $$;

commit;
