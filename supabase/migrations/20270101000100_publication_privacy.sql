-- Review only. Requires the admin/content schema. No change to family records.
begin;
create function public.public_copy_safe(body text) returns boolean
language sql immutable strict set search_path='' as $$
  select body !~* '(@|＠|https?://|www[.]|wa[.]me|tel:|mailto:|[[:alnum:]_-]+[.](com|net|org|eg)(/|[[:space:]]|$)|([0-9٠-٩۰-۹][[:space:].()+/-]*){7}|(شارع|شقة|عمارة|منزل رقم|العنوان)[[:space:]:]|[0-9٠-٩۰-۹]{1,4}[./-][0-9٠-٩۰-۹]{1,2}[./-][0-9٠-٩۰-۹]{1,4})'
$$;
revoke all on function public.public_copy_safe(text) from public;
grant execute on function public.public_copy_safe(text) to anon,authenticated;

-- The visitor supplies a separate single word. Never derive it from the private sender name.
alter table public.visitor_feedback
  add column credit_name text,
  add column credit_branch text,
  add column credit_allowed boolean not null default false,
  add column credit_at timestamptz,
  add column privacy_checked_at timestamptz,
  add constraint credit_opt_in check (
    (not credit_allowed and credit_name is null and credit_branch is null and credit_at is null)
    or (credit_allowed and kind='thanks' and credit_name is not null
        and credit_name ~ '^[ء-غف-يA-Za-z]{1,32}$' and credit_branch is not null and credit_at is not null)
  );
grant insert(credit_name,credit_allowed) on public.visitor_feedback to anon,authenticated;

create function public.guard_publication() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' and new.credit_allowed then
    new.credit_at := clock_timestamp();
    new.credit_branch := new.branch_id;
  end if;
  if new.approved_at is null then
    new.privacy_checked_at := null;
    return new;
  end if;
  if (new.section in ('events','updates') and new.person_id is null and new.branch_id is null)
    or (new.section in ('history','figures') and (new.person_id is null or new.branch_id is null))
    or (new.kind='thanks' and new.section<>'thanks')
    or (new.section='thanks' and new.approved_image is not null)
    or not public.public_copy_safe(new.headline || ' ' || new.story)
    or not public.content_link_ok(new.person_id,new.branch_id)
  then raise exception 'publication requires valid links and private details removed' using errcode='23514';
  end if;
  -- Only the existing consent-checked RPC may set approved_at for client roles.
  new.privacy_checked_at := new.approved_at;
  return new;
end $$;
revoke all on function public.guard_publication() from public,anon,authenticated;
create trigger guard_publication before insert or update of approved_at on public.visitor_feedback
for each row execute function public.guard_publication();

create function public.link_contribution(item uuid,pid text,bid text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.can_publish() then raise insufficient_privilege; end if;
  if not public.content_link_ok(pid,bid) then raise check_violation; end if;
  update public.visitor_feedback set person_id=pid,branch_id=bid
    where id=item and decision='approved' and approved_at is null and not editorial and kind<>'thanks';
  if not found then raise exception 'unavailable'; end if;
end $$;
revoke all on function public.link_contribution(uuid,text,text) from public,anon;
grant execute on function public.link_contribution(uuid,text,text) to authenticated;

-- Previously published material must pass a fresh privacy review before reappearing.
create or replace view public.family_content with (security_barrier=true) as
select f.id,f.section,f.headline,f.story,f.approved_at,
  case when f.section<>'thanks' then f.person_id end as person_id,
  case when f.section<>'thanks' or (f.credit_allowed and f.credit_branch=f.branch_id) then f.branch_id end as branch_id,
  f.approved_image is not null as show_photo, f.approved_image as image,
  case when f.section='thanks' and f.credit_allowed and f.credit_branch=f.branch_id then f.credit_name end as credit_name
from public.visitor_feedback f
where f.approved_at is not null and f.privacy_checked_at=f.approved_at
  and f.decision='approved' and not (f.section=any((select hidden from public.site_profile)::text[]))
  and public.content_link_ok(f.person_id,f.branch_id);

-- Keep existing private settings intact. Expose only the screened presentation fields.
drop policy profile_read on public.site_profile;
create policy profile_read on public.site_profile for select to authenticated using(public.tree_can('admin'));
revoke select on public.site_profile from anon;
create view public.public_profile with (security_barrier=true) as
select case when public.public_copy_safe(heading) then heading else '' end as heading,
  case when public.public_copy_safe(intro) then intro else '' end as intro,
  facebook,logo,hidden from public.site_profile;
revoke all on public.public_profile from public,anon,authenticated;
grant select on public.public_profile to anon,authenticated;

-- This registry starts empty. Only the owner may register a separately cleared public asset.
-- No mapping from a visitor attachment, a filename, or a name to a family member.
create table public.approved_portraits(
  person_id text primary key references public.fam_nodes(id) on delete restrict,
  asset_path text not null check(asset_path ~* '^/approved-portraits/[a-z0-9_-]+[.](webp|png|jpe?g)$'),
  approved_by uuid not null references auth.users(id),
  consent_verified_at timestamptz not null,
  withdrawn_at timestamptz
);
alter table public.approved_portraits enable row level security;
revoke all on public.approved_portraits from public,anon,authenticated;
alter view public.tree_directory rename to tree_directory_base;
revoke all on public.tree_directory_base from public,anon,authenticated;
create view public.tree_directory with (security_barrier=true) as
select d.*,p.asset_path as approved_photo_path
from public.tree_directory_base d
left join public.approved_portraits p on p.person_id=d.id and p.withdrawn_at is null
  and p.consent_verified_at<=now() and public.content_link_ok(p.person_id,null);
revoke all on public.tree_directory from public,anon,authenticated;
grant select on public.tree_directory to anon,authenticated;

-- Preserve the private JSON document and send only the rendering options to readers.
drop policy read_settings on public.app_settings;
revoke select on public.app_settings from anon;
create view public.tree_display_settings with (security_barrier=true) as
select key,jsonb_strip_nulls(jsonb_build_object(
 'lineStyle',case when value->>'lineStyle' in ('curve','straight','step') then value->'lineStyle' end,
 'bgStyle',case when value->>'bgStyle' in ('bg-default','bg-grid','bg-dots') then value->'bgStyle' end,
 'maleShape',case when value->>'maleShape' in ('rect','pill','ellipse') then value->'maleShape' end,
 'femaleShape',case when value->>'femaleShape' in ('rect','pill','ellipse') then value->'femaleShape' end,
 'baseFontSize',case when jsonb_typeof(value->'baseFontSize')='number' then value->'baseFontSize' end,
 'generationOverrides',(select jsonb_object_agg(g.key,jsonb_build_object(
   'color',case when g.value->>'color' ~ '^#[A-Fa-f0-9]{3,8}$' then g.value->'color' end,
   'scale',case when jsonb_typeof(g.value->'scale')='number' then g.value->'scale' end,
   'fontSize',case when jsonb_typeof(g.value->'fontSize')='number' then g.value->'fontSize' end
 )) from jsonb_each(case when jsonb_typeof(value->'generationOverrides')='object'
   then value->'generationOverrides' else '{}'::jsonb end) g where g.key ~ '^[0-9]{1,5}$')
)) as value from public.app_settings where key='fam_tree_settings';
revoke all on public.tree_display_settings from public,anon,authenticated;
grant select on public.tree_display_settings to anon,authenticated;
create function public.keep_private_settings() returns trigger language plpgsql set search_path='' as $$
begin
  if old.key='fam_tree_settings' then
    new.value := (old.value - array['lineStyle','bgStyle','maleShape','femaleShape','baseFontSize','generationOverrides'])
                 || new.value;
  end if;
  return new;
end $$;
revoke all on function public.keep_private_settings() from public,anon,authenticated;
create trigger keep_private_settings before update of value on public.app_settings
for each row execute function public.keep_private_settings();
notify pgrst,'reload schema';
commit;
