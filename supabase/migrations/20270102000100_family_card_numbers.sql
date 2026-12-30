-- Local approval draft. Keep outside the deployable migrations.
begin;
set local lock_timeout = '5s';
lock table public.fam_nodes in share row exclusive mode;

create schema if not exists family_card_private;
revoke all on schema family_card_private from public, anon, authenticated, service_role;

create sequence if not exists family_card_private.family_number
  as integer minvalue 1 maxvalue 999999 start with 1 no cycle;
revoke all on sequence family_card_private.family_number from public, anon, authenticated, service_role;

-- Retain an entry even when its person row is removed.
create table if not exists family_card_private.registry (
  person_id text primary key,
  ordinal integer not null unique check (ordinal between 1 and 999999)
);
alter table family_card_private.registry enable row level security;
revoke all on family_card_private.registry from public, anon, authenticated, service_role;

do $backfill$
declare
  root_id text;
  person_count bigint;
  numbered_count bigint;
  registry_highest integer;
begin
  -- The existing tree protects this sole founding record. The label is a safety check.
  select id into strict root_id from public.fam_nodes where father_id = '';
  if not exists (select 1 from public.fam_nodes where id = root_id and btrim(name) = 'حويت')
    or (select count(*) from public.fam_nodes where father_id = root_id) <> 4 then
    raise exception 'Unexpected founding record or branch count';
  end if;

  select max(ordinal) into registry_highest from family_card_private.registry;
  if registry_highest is null then
    select count(*) into person_count from public.fam_nodes;
    if person_count > 999999 then raise exception 'Family number range is exhausted'; end if;

    with recursive generations as (
      select root_id as id, 0 as generation
      union all
      select child.id, parent.generation + 1
      from generations parent join public.fam_nodes child on child.father_id = parent.id
    )
    insert into family_card_private.registry(person_id, ordinal)
    select id, row_number() over (order by generation, id collate "C")::integer
    from generations;
    get diagnostics numbered_count = row_count;
    if numbered_count <> person_count then raise exception 'Family ancestry needs review'; end if;

    perform setval('family_card_private.family_number', numbered_count, true);
  elsif not exists (
      select 1 from family_card_private.registry where person_id = root_id and ordinal = 1
    ) or exists (
      select 1 from public.fam_nodes p
      where not exists (select 1 from family_card_private.registry r where r.person_id = p.id)
    ) or (select last_value from family_card_private.family_number) < registry_highest
    or not (select is_called from family_card_private.family_number) then
    raise exception 'Existing family numbers need review';
  end if;
end
$backfill$;

create or replace function family_card_private.allocate_number() returns trigger
language plpgsql security definer set search_path = '' as $allocate$
begin
  insert into family_card_private.registry(person_id, ordinal)
  values (new.id, nextval('family_card_private.family_number'));
  return new;
end
$allocate$;
revoke execute on function family_card_private.allocate_number() from public, anon, authenticated, service_role;

drop trigger if exists allocate_family_card_number on public.fam_nodes;
create trigger allocate_family_card_number
  after insert on public.fam_nodes
  for each row execute function family_card_private.allocate_number();

create or replace function family_card_private.keep_person_id() returns trigger
language plpgsql set search_path = '' as $keep$
begin
  raise exception 'The original person ID cannot be changed';
end
$keep$;
revoke execute on function family_card_private.keep_person_id() from public, anon, authenticated, service_role;

drop trigger if exists keep_family_card_person_id on public.fam_nodes;
create trigger keep_family_card_person_id
  before update of id on public.fam_nodes
  for each row when (old.id is distinct from new.id)
  execute function family_card_private.keep_person_id();
commit;
