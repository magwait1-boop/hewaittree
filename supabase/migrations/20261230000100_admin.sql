begin;
-- A separate content capability never confers tree write privileges.
create function public.can_publish() returns boolean language sql stable security definer set search_path='' as $$
 select public.tree_can('admin') or exists(select from public.feedback_admins where user_id=auth.uid())
$$;
alter function public.tree_identity() rename to tree_identity_base;
revoke execute on function public.tree_identity_base() from public,anon,authenticated;
create function public.tree_identity() returns jsonb language sql stable security definer set search_path='' as $$
 select case when public.tree_identity_base() is not null or public.can_publish() then
 coalesce(public.tree_identity_base(),jsonb_build_object('username','مشرف المحتوى','role','supervisor','supervisorId',auth.uid()))
 || jsonb_build_object('content',public.can_publish()) end
$$;

create table public.office_log(
 seq bigint generated always as identity primary key, actor uuid not null,
 stamp timestamptz not null default clock_timestamp(),entity text not null,
 action text not null, target text not null, previous jsonb, current_value jsonb
);
create table public.site_profile(
 singleton boolean primary key default true check(singleton),
 heading text not null default '' check(length(heading)<=120),
 intro text not null default '' check(length(intro)<=350),
 contact text not null default '' check(length(contact)<=150),
 facebook text not null default '' check(facebook='' or facebook ~ '^https://(www\.)?facebook\.com/[a-zA-Z0-9._/-]{1,200}$'),
 whatsapp text not null default '' check(whatsapp='' or whatsapp ~ '^https://wa\.me/[0-9]{7,15}$'),
 logo text check(logo is null or (length(logo)<=320000 and logo like 'data:image/jpeg;base64,/9j%')),
 hidden text[] not null default '{}' check(hidden <@ array['history','figures','updates','thanks','memories','events'])
);
insert into public.site_profile default values;
create table public.site_counts(
 day date default (now() at time zone 'UTC')::date, metric text,
 amount bigint not null default 1,primary key(day,metric)
);
alter table public.office_log enable row level security;
alter table public.site_profile enable row level security;
alter table public.site_counts enable row level security;
revoke all on public.office_log,public.site_profile,public.site_counts from public,anon,authenticated;
grant select on public.office_log,public.site_counts to authenticated;
create policy private_log on public.office_log for select to authenticated using(public.tree_can('admin'));
create policy private_counts on public.site_counts for select to authenticated using(public.tree_can('admin'));
grant select on public.site_profile to authenticated,anon;
grant update(heading,intro,contact,facebook,whatsapp,logo,hidden) on public.site_profile to authenticated;
create policy profile_read on public.site_profile for select using(true);
create policy profile_write on public.site_profile for update to authenticated using(public.tree_can('admin')) with check(public.tree_can('admin'));

create function public.count_event(event_name text) returns void language plpgsql security definer set search_path='' as $$
begin
 if event_name is null or event_name not in ('visit','search','empty','share') then raise exception 'bad metric';end if;
 insert into public.site_counts(metric) values(event_name) on conflict(day,metric) do update set amount=public.site_counts.amount+1;
end $$;
revoke all on function public.count_event(text) from public;
grant execute on function public.count_event(text) to anon,authenticated;

alter table public.visitor_feedback
 add column decision text not null default 'pending' check(decision in ('pending','approved','rejected')),
 add column reason text check(length(reason) between 3 and 500),
 add column decided_by uuid,add column decided_at timestamptz,
 add column editorial boolean not null default false;
update public.visitor_feedback set decision='approved',reason='اعتماد سابق',decided_by=approved_by,decided_at=approved_at where approved_by is not null;
create index feedback_queue on public.visitor_feedback(editorial,decision,created_at desc);
drop trigger tree_feedback_rate on public.visitor_feedback;
create trigger tree_feedback_rate before insert on public.visitor_feedback for each row when (not new.editorial) execute function public.limit_tree_feedback();
create policy office_feedback on public.visitor_feedback for select to authenticated using(public.can_publish());

create function public.decide_feedback(item uuid, verdict text, explanation text, pid text, bid text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.can_publish() then raise insufficient_privilege;end if;
 if verdict is null or verdict not in ('approved','rejected') or coalesce(length(btrim(explanation)),0)<3 then raise exception 'decision required';end if;
 if verdict='approved' and not public.content_link_ok(pid,bid) then raise exception 'invalid link';end if;
 update public.visitor_feedback set decision=verdict,reason=btrim(explanation),decided_by=auth.uid(),decided_at=clock_timestamp(),
 status='reviewed',person_id=case when verdict='approved' then pid else person_id end,
 branch_id=case when verdict='approved' then bid else branch_id end
 where id=item and decision='pending' and not editorial;
 if not found then raise exception 'already decided';end if;
end $$;

-- Drafts are private until the same explicit consent gate used by the inbox.
create function public.save_article(item uuid, category text, title_text text, body_text text, pid text,bid text, image_data text)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 if not public.can_publish() then raise insufficient_privilege;end if;
 if not public.content_link_ok(pid,bid) or category is null or title_text is null or body_text is null then raise exception 'invalid article';end if;
 if item is null then
   insert into public.visitor_feedback(name,message,kind,person_id,branch_id,photo,section,headline,story,editorial,status,decision)
    values('تحرير الإدارة','مسودة تحريرية','memory',pid,bid,image_data,category,btrim(title_text),btrim(body_text),true,'reviewed','approved') returning id into result;
 else
   update public.visitor_feedback set section=category,headline=btrim(title_text),story=btrim(body_text),
     person_id=pid,branch_id=bid,photo=image_data
     where id=item and editorial and approved_at is null returning id into strict result;
 end if;
 return result;
end $$;
create or replace function public.review_family_content(item uuid,category text,title_text text,body_text text,
 public_image text,consent boolean,withdraw boolean) returns void language plpgsql security definer set search_path='' as $$
declare f public.visitor_feedback;
begin
 if not public.can_publish() then raise insufficient_privilege;end if;
 select * into strict f from public.visitor_feedback where id=item for update;
 if withdraw is true then
  update public.visitor_feedback set approved_at=null,approved_image=null where id=item;
  return;
 end if;
 if consent is not true or f.decision='rejected' or not public.content_link_ok(f.person_id,f.branch_id)
   then raise exception 'privacy review required' using errcode='23514';end if;
 update public.visitor_feedback set section=category,headline=btrim(title_text),story=btrim(body_text),approved_image=public_image,
   approved_at=clock_timestamp(),approved_by=auth.uid(),status='reviewed',decision='approved',
   decided_at=coalesce(decided_at,clock_timestamp()),decided_by=coalesce(decided_by,auth.uid()),
   reason=coalesce(reason,'اعتماد النسخة العامة بعد مراجعة الخصوصية') where id=item;
end $$;

create or replace view public.family_content with (security_barrier=true) as
select f.id,f.section,f.headline,f.story,f.approved_at,f.person_id,f.branch_id,f.approved_image is not null as show_photo,
 f.approved_image as image from public.visitor_feedback f
 where f.approved_at is not null and f.decision='approved' and not (f.section=any((select hidden from public.site_profile)::text[]))
 and public.content_link_ok(f.person_id,f.branch_id);

create function public.office_stats() returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if public.tree_identity() is null then raise insufficient_privilege;end if;
 return jsonb_build_object(
   'decisions',(select jsonb_object_agg(decision,n) from (select decision,count(*) n from public.visitor_feedback where not editorial group by decision)t),
   'sections',(select jsonb_object_agg(section,n) from (select section,count(*) n from public.family_content group by section)t),
   'drafts',(select count(*) from public.visitor_feedback where editorial and approved_at is null),
   'requests',(select count(*) from public.fam_requests where status='pending'),
   'metrics',case when public.tree_can('admin') then jsonb_build_object('contributions',(select count(*) from public.visitor_feedback where not editorial and created_at>=((now() at time zone 'UTC')::date-29) at time zone 'UTC')) || coalesce((select jsonb_object_agg(metric,n) from
     (select metric,sum(amount) n from public.site_counts where day>=(now() at time zone 'UTC')::date-29 group by metric)t), '{}'::jsonb) end);
end $$;

-- Only an administrator can grant/revoke publication privileges to existing Auth IDs.
create function public.content_access(member uuid,allow_access boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.tree_can('admin') or member=auth.uid() then raise insufficient_privilege;end if;
 if allow_access then insert into public.feedback_admins(user_id) values(member) on conflict do nothing;
 else delete from public.feedback_admins where user_id=member;end if;
end $$;
create policy list_content_roles on public.feedback_admins for select to authenticated using(public.tree_can('admin'));

-- No message, photo, credentials, free-text notes, names or contact details in the audit.
create function public.office_audit() returns trigger language plpgsql security definer set search_path='' as $$
declare before_row jsonb:=to_jsonb(old); after_row jsonb:=to_jsonb(new); row_data jsonb:=coalesce(after_row,before_row);
 fields text[]:=array['father_id','decision','approved_at','section','status','can_edit','can_delete','can_moderate','can_style','hidden','outcome','inserted'];
begin
 if auth.uid() is null or (tg_table_name='visitor_feedback' and tg_op='INSERT' and row_data->>'editorial'='false') then return null;end if;
 insert into public.office_log(actor,entity,action,target,previous,current_value)
 values(auth.uid(),tg_table_name,tg_op,coalesce(row_data->>'id',row_data->>'req_id',row_data->>'person_id',row_data->>'user_id',row_data->>'key','site'),
 (select jsonb_object_agg(key,value) from jsonb_each(before_row) where key=any(fields)),
 (select jsonb_object_agg(key,value) from jsonb_each(after_row) where key=any(fields)));
 return null;
end $$;
do $$
declare tab text;
begin
 foreach tab in array array['fam_nodes','fam_requests','visitor_feedback','tree_admins','tree_supervisors','feedback_admins','tree_import_log','site_profile','app_settings','tree_redactions']
 loop execute format('create trigger office_audit after insert or update or delete on public.%I for each row execute function public.office_audit()',tab);end loop;
end $$;
revoke all on function public.office_audit() from public,anon,authenticated;
revoke all on function public.tree_identity(),public.can_publish(),public.office_stats(),public.decide_feedback(uuid,text,text,text,text),
public.save_article(uuid,text,text,text,text,text,text),public.content_access(uuid,boolean) from public,anon;
grant execute on function public.tree_identity(),public.can_publish(),public.office_stats(),public.decide_feedback(uuid,text,text,text,text),
public.save_article(uuid,text,text,text,text,text,text),public.content_access(uuid,boolean) to authenticated;
-- Protect the founding generation even when mutations come from older clients.
create function public.protect_founders() returns trigger language plpgsql security definer set search_path='' as $$
declare root text;
begin
 select id into root from public.fam_nodes where father_id='' and btrim(name)='حويت';
 if tg_op<>'INSERT' then if old.father_id='' and btrim(old.name)='حويت' and (tg_op='DELETE' or (new.name,new.father_id) is distinct from (old.name,old.father_id)) then raise exception 'protected root';end if;end if;
 if root is null then return null;end if;
 if tg_op='INSERT' then
   if (select count(*) from public.fam_nodes where father_id=root)<>4 or
    (select count(distinct replace(btrim(name),'أ','ا')) from public.fam_nodes where father_id=root
     and replace(btrim(name),'أ','ا') in ('احمد','موسى','العزب','حسين'))<>4 then raise exception 'founders';end if;
 elsif (old.id=root or old.father_id=root or new.father_id=root) and
    (tg_op='DELETE' or (old.name,old.father_id) is distinct from (new.name,new.father_id))
    then raise exception 'protected founder';
 end if;
 return null;
end $$;
revoke all on function public.protect_founders() from public,anon,authenticated;
create trigger protect_new_founders after insert on public.fam_nodes for each statement execute function public.protect_founders();
create trigger protect_existing_founders after update of name,father_id or delete on public.fam_nodes for each row execute function public.protect_founders();
notify pgrst,'reload schema';
commit;
