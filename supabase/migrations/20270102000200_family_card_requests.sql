begin;

create table family_card_private.profiles (
  person_id text primary key references public.fam_nodes(id) on delete cascade,
  details jsonb not null
);
create table family_card_private.requests (
  id uuid primary key default gen_random_uuid(),
  person_id text not null,
  submitted_at timestamptz not null default clock_timestamp(),
  relationship text not null,
  patch jsonb not null,
  fingerprint bytea not null,
  baseline bytea not null,
  decision text not null default 'pending' check(decision in ('pending','approved','rejected')),
  unique (person_id, fingerprint)
);
create index card_requests_recent on family_card_private.requests(submitted_at desc);
create index card_requests_person_recent on family_card_private.requests(person_id,submitted_at desc);
alter table family_card_private.profiles enable row level security;
alter table family_card_private.requests enable row level security;
revoke all on family_card_private.profiles,family_card_private.requests from public,anon,authenticated,service_role;

-- Accept the baseline JPEG emitted by the canvas, with no metadata blocks.
create function family_card_private.clean_jpeg(value text) returns boolean
language plpgsql immutable set search_path='' as $$
declare bytes bytea; length_bytes integer; cursor_pos integer:=2; marker integer;
 segment integer; width_px integer; height_px integer; framed boolean:=false;
begin
 if length(value) not between 40 and 320000 or value !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then return false;end if;
 bytes:=decode(substr(value,24),'base64');length_bytes:=length(bytes);
 if substring(bytes from 1 for 2)<>decode('ffd8','hex') then return false;end if;
 while cursor_pos+4<length_bytes loop
   if get_byte(bytes,cursor_pos)<>255 then return false;end if;
   marker:=get_byte(bytes,cursor_pos+1);
   segment:=get_byte(bytes,cursor_pos+2)*256+get_byte(bytes,cursor_pos+3);
   if segment<2 or cursor_pos+2+segment>=length_bytes then return false;end if;
   if marker=224 then
     if cursor_pos<>2 or segment<>16 or substring(bytes from cursor_pos+5 for 5)<>decode('4a46494600','hex')
       or get_byte(bytes,cursor_pos+16)<>0 or get_byte(bytes,cursor_pos+17)<>0 then return false;end if;
   elsif marker=192 then
     if framed or segment<11 or get_byte(bytes,cursor_pos+4)<>8 then return false;end if;
     height_px:=get_byte(bytes,cursor_pos+5)*256+get_byte(bytes,cursor_pos+6);
     width_px:=get_byte(bytes,cursor_pos+7)*256+get_byte(bytes,cursor_pos+8);
     if width_px not between 1 and 1280 or height_px not between 1 and 1280 then return false;end if;
     framed:=true;
   elsif marker=218 then
     if not framed or segment<6 then return false;end if;
     cursor_pos:=cursor_pos+2+segment;
     while cursor_pos+1<length_bytes loop
       if get_byte(bytes,cursor_pos)=255 then
         marker:=get_byte(bytes,cursor_pos+1);
         if marker=217 then return cursor_pos+2=length_bytes;end if;
         if marker not in (0,208,209,210,211,212,213,214,215) then return false;end if;
         cursor_pos:=cursor_pos+1;
       end if;
       cursor_pos:=cursor_pos+1;
     end loop;
     return false;
   elsif marker not in (196,219,221) then return false;
   end if;
   cursor_pos:=cursor_pos+2+segment;
 end loop;
 return false;
exception when data_exception then return false;
end $$;

create function family_card_private.validate_patch(changes jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare field text; proposed jsonb; value text; max_chars integer; result jsonb:='{}';
begin
 if changes is null or jsonb_typeof(changes)<>'object' or pg_column_size(changes)>330000 then raise check_violation;end if;
 for field,proposed in select * from jsonb_each(changes) loop
   if jsonb_typeof(proposed)<>'string' then raise check_violation;end if;
   value:=btrim(proposed #>> '{}');
   max_chars:=case field when 'birth_date' then 10 when 'photo' then 320000 when 'occupation' then 100 when 'residence' then 140
     when 'contact' then 150 when 'notes' then 500 else 0 end;
   if max_chars=0 or length(value)>max_chars or value ~ '[[:cntrl:]]' then raise check_violation;end if;
   if value='' then continue;end if;
   if field='birth_date' and (value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or value::date>current_date) then raise check_violation;end if;
   if field='photo' and not family_card_private.clean_jpeg(value) then raise check_violation;end if;
   result:=result || jsonb_build_object(field,value);
 end loop;
 return result;
end $$;

create function family_card_private.current_details(pid text) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(p.details,'{}') || jsonb_strip_nulls(jsonb_build_object('birth_date',n.birth_date))
 from public.fam_nodes n left join family_card_private.profiles p on p.person_id=n.id where n.id=pid
$$;
create function family_card_private.baseline(pid text) returns bytea
language sql stable set search_path='' as $$
 select sha256(convert_to((to_jsonb(n) || jsonb_build_object('card_profile',p.details))::text,'UTF8'))
 from public.fam_nodes n left join family_card_private.profiles p on p.person_id=n.id where n.id=pid
$$;

create function public.family_card_info(pid text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('number','HW-'||lpad(r.ordinal::text,6,'0'),
   'deceased',nullif(btrim(n.death_date),'') is not null)
 from family_card_private.registry r join public.fam_nodes n on n.id=r.person_id
 where n.id=pid and public.content_link_ok(pid,null)
$$;

create function public.submit_family_card(pid text, relationship text, changes jsonb, consent boolean, photo_consent boolean)
returns void language plpgsql security definer set search_path='' as $$
declare cleaned jsonb; current_value jsonb; digest bytea; field text; proposed jsonb;
begin
 if consent is distinct from true or pid is null or relationship is null
   or relationship not in ('self','parent','relative','other') then raise check_violation;end if;
 cleaned:=family_card_private.validate_patch(changes);
 if cleaned?'photo' and photo_consent is distinct from true then raise check_violation;end if;
 if cleaned='{}' then return;end if;
 perform pg_advisory_xact_lock(42822,1);
 perform 1 from public.fam_nodes where id=pid for share;
 if not found or not public.content_link_ok(pid,null) then raise insufficient_privilege;end if;
 current_value:=family_card_private.current_details(pid);
 for field,proposed in select * from jsonb_each(cleaned) loop
   if current_value->field=proposed then cleaned:=cleaned-field;end if;
 end loop;
 if cleaned='{}' then return;end if;
 digest:=sha256(convert_to(cleaned::text,'UTF8'));
 if exists(select 1 from family_card_private.requests r where r.person_id=pid and r.fingerprint=digest) then return;end if;
 if (select count(*) from family_card_private.requests r where r.person_id=pid and r.submitted_at>now()-interval '1 day')>=5
   or (select count(*) from family_card_private.requests r where r.submitted_at>now()-interval '1 hour')>=100 then
   raise exception 'card_request_rate_limit';
 end if;
 insert into family_card_private.requests(person_id,relationship,patch,fingerprint,baseline)
 values(pid,relationship,cleaned,digest,family_card_private.baseline(pid));
end $$;

create function public.list_family_card_requests(request_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.tree_can('admin') then raise insufficient_privilege;end if;
 return (select coalesce(jsonb_agg(to_jsonb(queue) order by queue.submitted_at,queue.id),'[]')
   from (select r.id,r.person_id,r.relationship,r.patch,r.submitted_at,n.name,
     family_card_private.current_details(r.person_id) as current,
     r.baseline is distinct from family_card_private.baseline(r.person_id) as stale
     from family_card_private.requests r left join public.fam_nodes n on n.id=r.person_id
     where r.decision='pending' order by r.submitted_at,r.id offset greatest(0,request_offset) limit 10) queue);
end $$;

create function public.review_family_card(item uuid, decision text, selected jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare request family_card_private.requests%rowtype; approved jsonb; updated jsonb; field text;
begin
 if not public.tree_can('admin') then raise insufficient_privilege;end if;
 if decision is null or decision not in ('approved','rejected') then raise check_violation;end if;
 select * into request from family_card_private.requests where id=item for update;
 if not found or request.decision<>'pending' then raise exception 'card_request_already_reviewed';end if;
 if decision='approved' then
   perform 1 from public.fam_nodes where id=request.person_id for update;
   if not found or request.baseline is distinct from family_card_private.baseline(request.person_id) then raise exception 'card_request_stale';end if;
   approved:=family_card_private.validate_patch(selected);
   if approved='{}' then raise check_violation;end if;
   for field in select jsonb_object_keys(approved) loop
     if not request.patch?field or (field='photo' and approved->field is distinct from request.patch->field) then raise check_violation;end if;
   end loop;
   if approved?'birth_date' then
     update public.fam_nodes set birth_date=approved->>'birth_date',updated_at=now() where id=request.person_id;
   end if;
   updated:=approved-'birth_date';
   if updated<>'{}' then
     insert into family_card_private.profiles as p(person_id,details) values(request.person_id,updated)
     on conflict(person_id) do update set details=p.details || excluded.details;
   end if;
 end if;
 update family_card_private.requests set decision=review_family_card.decision,patch='{}' where id=item;
 insert into public.office_log(actor,entity,action,target,current_value)
 values(auth.uid(),'family_card_request',decision,request.person_id,
  jsonb_build_object('request',item,'fields',array(select jsonb_object_keys(approved))));
end $$;

revoke execute on all functions in schema family_card_private from public,anon,authenticated,service_role;
revoke execute on function public.family_card_info(text), public.submit_family_card(text,text,jsonb,boolean,boolean),
 public.list_family_card_requests(integer), public.review_family_card(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.family_card_info(text), public.submit_family_card(text,text,jsonb,boolean,boolean) to anon,authenticated;
grant execute on function public.list_family_card_requests(integer), public.review_family_card(uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
