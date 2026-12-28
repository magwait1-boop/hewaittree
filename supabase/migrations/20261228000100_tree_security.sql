-- Apply ONLY after reviewing the target project's grants, Auth IDs and backup.
-- Existing supervisor credentials are quarantined, never copied into Auth.
begin;
create table public.tree_admins (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (btrim(username) <> '')
);
create table public.tree_supervisors (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (btrim(username) <> ''),
  can_edit boolean not null default false, can_delete boolean not null default false,
  can_moderate boolean not null default false, can_style boolean not null default false
);
create table public.tree_redactions (
  person_id text primary key references public.fam_nodes(id) on delete restrict
);
create table public.tree_import_log (
  id uuid primary key default gen_random_uuid(), actor uuid not null,
  occurred_at timestamptz not null default now(), submitted integer not null,
  inserted integer not null, outcome text not null
);
alter table public.fam_requests add column submitted_by uuid,
  add column reviewed_by uuid, add column target_version timestamptz;

-- Reset broad historical policies, including column privileges. Fail on an
-- unexpected schema rather than leaving a partially configured environment.
do $$
declare t text; p record; cols text;
begin
  foreach t in array array['fam_nodes','fam_requests','app_settings','supervisors',
    'tree_admins','tree_supervisors','tree_redactions','tree_import_log'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    select string_agg(quote_ident(column_name),',') into cols from information_schema.columns
      where table_schema='public' and table_name=t;
    execute format('revoke all (%s) on public.%I from public,anon,authenticated',cols,t);
    for p in select policyname from pg_policies where schemaname='public' and tablename=t loop
      execute format('drop policy %I on public.%I',p.policyname,t);
    end loop;
  end loop;
end $$;

create function public.tree_can(cap text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.tree_admins where id=auth.uid())
    or exists(select 1 from public.tree_supervisors where id=auth.uid() and
      case cap when 'style' then can_style when 'edit' then can_edit
        when 'delete' then can_delete when 'moderate' then can_moderate else false end)
$$;
create function public.tree_identity() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('username',username,'role','admin') from public.tree_admins where id=auth.uid()),
    (select jsonb_build_object('username',username,'role','supervisor','supervisorId',id,
      'can_edit',can_edit,'can_delete',can_delete,'can_style',can_style,'can_moderate',can_moderate)
     from public.tree_supervisors where id=auth.uid()))
$$;
revoke execute on function public.tree_can(text), public.tree_identity() from public,anon;
grant execute on function public.tree_can(text) to anon,authenticated;
grant execute on function public.tree_identity() to authenticated;
grant select,insert,delete on public.tree_supervisors to authenticated;
grant update(can_edit,can_delete,can_style,can_moderate) on public.tree_supervisors to authenticated;
create policy manage_supervisors on public.tree_supervisors for all to authenticated
  using (public.tree_can('admin')) with check(public.tree_can('admin'));
grant select on public.tree_import_log to authenticated;
create policy read_log on public.tree_import_log for select to authenticated using(public.tree_can('admin'));
grant select on public.app_settings to anon,authenticated;
grant insert,update on public.app_settings to authenticated;
create policy read_settings on public.app_settings for select using(key='fam_tree_settings');
create policy style_settings on public.app_settings for all to authenticated
 using(key='fam_tree_settings' and public.tree_can('style'))
 with check(key='fam_tree_settings' and public.tree_can('style') and jsonb_typeof(value)='object');
grant select on public.fam_nodes to authenticated;
create policy admin_read on public.fam_nodes for select to authenticated using(public.tree_can('admin'));

-- Intentional owner-rights projection. No SELECT on private rows for visitors.
create view public.tree_directory with (security_barrier=true) as
select n.id, case when access.full_access or r.person_id is null then n.name else 'خاص' end as name,
  case when access.full_access or r.person_id is null then n.gender else '' end as gender,
  n.father_id, case when access.full_access or r.person_id is null then n.branch else '' end as branch,
  case when access.full_access then n.birth_date end as birth_date,
  case when access.full_access then n.death_date end as death_date,
  case when access.full_access then n.notes end as notes,
  case when access.full_access then n.mother_name end as mother_name,
  case when access.full_access then n.father_name end as father_name,
  n.leaf_color,n.edge_color,n.edge_width,n.node_scale,n.manual_x,n.manual_y,n.card_bg_color,
  n.card_text_color,n.card_width,n.card_height,n.card_font_size,n.card_border_color,n.card_border_width,n.card_border_radius
from public.fam_nodes n left join public.tree_redactions r on r.person_id=n.id
cross join (select public.tree_can('admin') as full_access) access;
revoke all on public.tree_directory from public,anon,authenticated;
grant select on public.tree_directory to anon,authenticated;

-- Serialize all genealogy mutations. No administrator writes through table grants.
create function public.tree_change(kind text, person jsonb, target text, confirm_name boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  item public.fam_nodes; old_node public.fam_nodes; parent text; seen text[] := array[target];
begin
  lock table public.fam_nodes in share row exclusive mode;
  select * into old_node from public.fam_nodes where id=target;
  if kind='delete' then
    if old_node.id is null or old_node.father_id='' or exists(select 1 from public.fam_nodes where father_id=target)
      then raise exception 'protected or missing node'; end if;
    delete from public.fam_nodes where id=target;
    return;
  end if;
  if kind not in ('add','edit') or kind is null or target is null or btrim(target)=''
     or person->>'id' is distinct from target or (kind='add')<>(old_node.id is null)
     or jsonb_typeof(person->'name') is distinct from 'string'
     or btrim(person->>'name')='' or jsonb_typeof(person->'fatherId') is distinct from 'string'
     then raise exception 'invalid change'; end if;
  parent:=person->>'fatherId';
  if parent='' and old_node.father_id is distinct from '' and exists(select from public.fam_nodes)
     then raise exception 'additional root'; end if;
  while parent<>'' loop
    if parent=any(seen) then raise exception 'cycle'; end if;
    seen:=array_append(seen,parent);
    select father_id into strict parent from public.fam_nodes where id=parent;
  end loop;
  -- Only map approved application fields. Omitted private fields survive edits.
  select * into item from jsonb_populate_record(old_node, (
    select jsonb_object_agg(lower(regexp_replace(key,'([A-Z])','_\1','g')),value)
    from jsonb_each(person) where key in ('id','name','gender','motherName','fatherId','fatherName',
      'branch','birthDate','deathDate','notes','leafColor','edgeColor','edgeWidth','nodeScale',
      'manualX','manualY','cardBgColor','cardTextColor','cardWidth','cardHeight','cardFontSize',
      'cardBorderColor','cardBorderWidth','cardBorderRadius')
  ));
  item.gender:=coalesce(item.gender,'');
  item.branch:=coalesce(item.branch,'');
  item.manual_x:=coalesce(item.manual_x,0);
  item.manual_y:=coalesce(item.manual_y,0);
  item.updated_at:=clock_timestamp();
  -- A name is never an identity key. Recheck under the write lock on retry.
  if btrim(item.name)<>'بنت'
    and (kind='add' or (btrim(old_node.name),old_node.father_id)
      is distinct from (btrim(item.name),item.father_id))
    and exists(select from public.fam_nodes f where f.id<>target
      and f.father_id=item.father_id and btrim(f.name)=btrim(item.name)) then
    if not public.tree_can('admin') then
      raise exception 'tree_admin_required' using errcode='PT403';
    end if;
    if confirm_name is not true then
      raise exception 'tree_name_match' using errcode='PT409';
    end if;
  end if;
  if kind='add' then
    insert into public.fam_nodes select item.*;
  else
    update public.fam_nodes set
      (name,gender,mother_name,father_id,father_name,branch,birth_date,death_date,notes,
       leaf_color,edge_color,edge_width,node_scale,manual_x,manual_y,card_bg_color,card_text_color,
       card_width,card_height,card_font_size,card_border_color,card_border_width,card_border_radius,updated_at)=
      (item.name,item.gender,item.mother_name,item.father_id,item.father_name,item.branch,item.birth_date,item.death_date,item.notes,
       item.leaf_color,item.edge_color,item.edge_width,item.node_scale,item.manual_x,item.manual_y,item.card_bg_color,item.card_text_color,
       item.card_width,item.card_height,item.card_font_size,item.card_border_color,item.card_border_width,item.card_border_radius,item.updated_at)
      where id=target;
  end if;
end $$;
revoke execute on function public.tree_change(text,jsonb,text,boolean) from public,anon,authenticated;

create function public.tree_write(kind text, person jsonb, target text, confirm_name boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.tree_can('admin') then raise insufficient_privilege; end if;
  perform public.tree_change(kind,person,target,confirm_name);
end $$;

create function public.tree_style(target text, style jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.tree_can('style') then raise insufficient_privilege; end if;
  if jsonb_typeof(style) is distinct from 'object' or length(style::text)>1024
    or (style ? 'manualX' and jsonb_typeof(style->'manualX')<>'number')
    or (style ? 'manualY' and jsonb_typeof(style->'manualY')<>'number')
    or (style ? 'edgeWidth' and jsonb_typeof(style->'edgeWidth')<>'number')
    then raise exception 'invalid style'; end if;
  update public.fam_nodes set
    manual_x=coalesce((style->>'manualX')::numeric,manual_x),
    manual_y=coalesce((style->>'manualY')::numeric,manual_y),
    edge_color=case when style ? 'edgeColor' then style->>'edgeColor' else edge_color end,
    edge_width=case when style ? 'edgeWidth' then (style->>'edgeWidth')::numeric else edge_width end,
    updated_at=clock_timestamp() where id=target;
  if not found then raise exception 'missing node'; end if;
end $$;

grant select on public.fam_requests to authenticated;
create policy review_request on public.fam_requests for select to authenticated using(public.tree_can('moderate'));
create function public.tree_submit(kind text, person jsonb, target text)
returns void language plpgsql security definer set search_path = '' as $$
declare v timestamptz;
begin
  if not public.tree_can(case when kind='delete' then 'delete' else 'edit' end)
    or kind not in ('add','edit','delete') or length(person::text)>32768
    or (kind in ('add','edit') and (person->>'id' is distinct from target or jsonb_typeof(person->'name') is distinct from 'string'))
    or exists(select from public.tree_redactions where person_id=target)
    then raise insufficient_privilege; end if;
  select updated_at into v from public.fam_nodes where id=target;
  if target is null or (kind='add')=found then raise exception 'invalid target'; end if;
  insert into public.fam_requests(req_id,type,data,target_id,by_user,created_at,submitted_by,target_version)
  values(gen_random_uuid()::text,kind,person,target,public.tree_identity()->>'username',now()::text,auth.uid(),v);
end $$;
create function public.tree_review(request_id text, decision text, confirm_name boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare req public.fam_requests;
begin
  if not public.tree_can('moderate') or decision not in ('approved','rejected') or decision is null
    then raise insufficient_privilege; end if;
  select * into strict req from public.fam_requests where req_id=request_id and status='pending' for update;
  if req.submitted_by=auth.uid() or (req.submitted_by is null and not public.tree_can('admin'))
    then raise insufficient_privilege; end if;
  if decision='approved' then
    lock table public.fam_nodes in share row exclusive mode;
    if req.submitted_by is null or not exists (
      select 1 from public.tree_supervisors where id=req.submitted_by and
        case when req.type='delete' then can_delete else can_edit end)
      or exists(select from public.tree_redactions where person_id=req.target_id)
      or req.target_version is distinct from (select updated_at from public.fam_nodes where id=req.target_id)
      then raise exception 'request requires revalidation'; end if;
    -- An editor cannot see protected fields. Empty form defaults must never
    -- erase those values on an approved edit.
    if req.type='edit' then
      if coalesce(req.data->>'birthDate','')='' then req.data:=req.data-'birthDate'; end if;
      if coalesce(req.data->>'deathDate','')='' then req.data:=req.data-'deathDate'; end if;
      if coalesce(req.data->>'notes','')='' then req.data:=req.data-'notes'; end if;
      req.data:=req.data-'motherName'-'fatherName';
    end if;
    perform public.tree_change(req.type,req.data,req.target_id,confirm_name);
  end if;
  update public.fam_requests set status=decision,reviewed_by=auth.uid(),updated_at=now() where req_id=request_id;
end $$;

-- A failed statement rolls back the entire inner block. Audit only counts and
-- stable outcome codes outside that block, never names or payloads.
create function public.tree_file_rejected(reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.tree_can('admin') or reason not in ('file_format','file_size') or reason is null
     then raise insufficient_privilege; end if;
  insert into public.tree_import_log(actor,submitted,inserted,outcome) values(auth.uid(),0,0,reason);
end $$;
revoke execute on function public.tree_file_rejected(text) from public,anon;
grant execute on function public.tree_file_rejected(text) to authenticated;

create function public.tree_import(payload jsonb, full_snapshot boolean, confirmed_ids text[] default '{}')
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
    update pg_temp.tree_batch set updated_at=clock_timestamp();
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

revoke execute on function public.tree_import(jsonb,boolean,text[]),public.tree_write(text,jsonb,text,boolean),
 public.tree_style(text,jsonb),public.tree_submit(text,jsonb,text),public.tree_review(text,text,boolean) from public,anon;
grant execute on function public.tree_import(jsonb,boolean,text[]),public.tree_write(text,jsonb,text,boolean),
 public.tree_style(text,jsonb),public.tree_submit(text,jsonb,text),public.tree_review(text,text,boolean) to authenticated;

create index feedback_rate_window on public.visitor_feedback (ltrim(phone,'+'),created_at);
create function public.limit_tree_feedback() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(ltrim(new.phone,'+'),0));
  if (select count(*) from public.visitor_feedback where ltrim(phone,'+')=ltrim(new.phone,'+') and created_at>clock_timestamp()-interval '10 minutes')>=5
    or exists(select from public.visitor_feedback where ltrim(phone,'+')=ltrim(new.phone,'+') and message=new.message
      and created_at>clock_timestamp()-interval '1 minute') then
    raise exception 'please retry later' using errcode='PT429';
  end if;
  return new;
end $$;
revoke execute on function public.limit_tree_feedback() from public,anon,authenticated;
create trigger tree_feedback_rate before insert on public.visitor_feedback
  for each row execute function public.limit_tree_feedback();
-- Single public invalidation signal instead of broadcasting raw rows.
create table public.tree_revision (singleton boolean primary key check(singleton), version bigint not null);
insert into public.tree_revision values(true,0);
alter table public.tree_revision enable row level security;
revoke all on public.tree_revision from public,anon,authenticated;
grant select on public.tree_revision to anon,authenticated;
create policy revision_read on public.tree_revision for select using(true);
create function public.bump_tree_revision() returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.tree_revision set version=version+1;
  return null;
end $$;
revoke execute on function public.bump_tree_revision() from public,anon,authenticated;
create trigger node_revision after insert or update or delete on public.fam_nodes
 for each statement execute function public.bump_tree_revision();
create trigger privacy_revision after insert or update or delete on public.tree_redactions
 for each statement execute function public.bump_tree_revision();
do $$
begin
  if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables) then
    if exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='fam_nodes') then
      alter publication supabase_realtime drop table public.fam_nodes;
    end if;
    alter publication supabase_realtime add table public.tree_revision;
  end if;
end $$;
notify pgrst, 'reload schema';
commit;
