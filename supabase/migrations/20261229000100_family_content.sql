-- Apply only after the private feedback and tree security migrations.
begin;
alter table public.visitor_feedback
  alter column phone drop not null,
  add column kind text not null default 'other'
    check (kind in ('birth','missing','correction','memory','event','thanks','other')),
  add column person_id text,
  add column branch_id text,
  add column photo text check (photo is null or (
    kind='memory' and length(photo) between 40 and 320000
    and left(photo,26)='data:image/jpeg;base64,/9j'
    and substring(photo from 24) !~ '[^A-Za-z0-9+/=]')),
  add column section text check(section in ('figures','history','memories','events','updates','thanks')),
  add column headline text check(char_length(btrim(headline)) between 3 and 110),
  add column story text check(char_length(btrim(story)) between 5 and 3000),
  add column approved_image text check (approved_image is null or (photo is not null
    and length(approved_image) between 40 and 320000 and left(approved_image,26)='data:image/jpeg;base64,/9j'
    and substring(approved_image from 24) !~ '[^A-Za-z0-9+/=]')),
  add column approved_at timestamptz,
  add column approved_by uuid,
  add constraint publication_complete check (approved_at is null or (
    approved_by is not null and section is not null and headline is not null and story is not null
    and (headline || ' ' || story) !~ '(@|([0-9٠-٩۰-۹][ .()+-]*){7})'
  ));
grant insert(kind,person_id,branch_id,photo) on public.visitor_feedback to anon,authenticated;
create index feedback_recent on public.visitor_feedback(created_at desc);
create index feedback_public on public.visitor_feedback(approved_at desc) where approved_at is not null;

-- Validate against the hierarchy, without constraints that would break a full tree import.
create function public.content_link_ok(pid text,bid text) returns boolean
language sql stable security definer set search_path='' as $$
  with recursive chain(id,father_id) as (
    select id,father_id from public.fam_nodes where id=coalesce(pid,bid)
    union
    select n.id,n.father_id from public.fam_nodes n join chain c on n.id=c.father_id
  )
  select (pid is null and bid is null) or (
    exists (select from chain where coalesce(father_id,'')='')
    and not exists (select from chain c join public.tree_redactions r on r.person_id=c.id)
    and (bid is null or exists (
      select from chain c join public.fam_nodes root on root.id=c.father_id
      where c.id=bid and coalesce(root.father_id,'')=''
    ))
  )
$$;
revoke all on function public.content_link_ok(text,text) from public,anon,authenticated;
grant execute on function public.content_link_ok(text,text) to anon,authenticated;

create or replace function public.limit_tree_feedback() returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.phone:=nullif(btrim(new.phone),'');
  perform pg_advisory_xact_lock(696946001::bigint);
  if (select count(*) from public.visitor_feedback where created_at>clock_timestamp()-interval '1 minute')>=60
    or (select count(*) from public.visitor_feedback where created_at>clock_timestamp()-interval '10 minutes'
      and (case when new.phone is null then phone is null and lower(name)=lower(new.name)
        else ltrim(phone,'+')=ltrim(new.phone,'+') end))>=5
    or exists(select from public.visitor_feedback where message=new.message and
      (lower(name)=lower(new.name) or ltrim(phone,'+')=ltrim(new.phone,'+'))
      and created_at>clock_timestamp()-interval '1 minute') then
    raise exception 'please retry later' using errcode='PT429';
  end if;
  if not public.content_link_ok(new.person_id,new.branch_id) then
    raise exception 'invalid link' using errcode='23514';
  end if;
  return new;
end $$;

-- Only the private inbox allowlist may publish an explicitly edited public version.
create function public.review_family_content(item uuid, category text, title_text text, body_text text,
  public_image text, consent boolean, withdraw boolean) returns void
language plpgsql security definer set search_path='' as $$
declare f public.visitor_feedback;
begin
  if not exists(select from public.feedback_admins where user_id=auth.uid()) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  select * into strict f from public.visitor_feedback where id=item for update;
  if withdraw is true then
    update public.visitor_feedback set approved_at=null,approved_image=null where id=item;
    return;
  end if;
  if consent is not true or not public.content_link_ok(f.person_id,f.branch_id) then
    raise exception 'privacy review required' using errcode='23514';
  end if;
  update public.visitor_feedback set section=category, headline=btrim(title_text), story=btrim(body_text),
    approved_image=public_image,approved_at=clock_timestamp(),approved_by=auth.uid(),status='reviewed'
    where id=item;
end $$;
revoke all on function public.review_family_content(uuid,text,text,text,text,boolean,boolean) from public,anon;
grant execute on function public.review_family_content(uuid,text,text,text,text,boolean,boolean) to authenticated;

create view public.family_content with (security_barrier=true) as
select id,section,headline,story,approved_at,person_id,branch_id,approved_image is not null as show_photo,
  approved_image as image
from public.visitor_feedback where approved_at is not null and public.content_link_ok(person_id,branch_id);
revoke all on public.family_content from public,anon,authenticated;
grant select on public.family_content to anon,authenticated;
notify pgrst,'reload schema';
commit;
