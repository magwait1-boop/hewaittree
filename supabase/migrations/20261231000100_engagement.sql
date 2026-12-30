-- Pending owner approval. Requires 20261230000100_admin.sql.
begin;
create or replace function public.count_event(event_name text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if event_name is null or event_name not in
    ('visit','search','empty','share','card_open','facebook_group','search_session','converted')
    then raise exception 'bad metric'; end if;
  insert into public.site_counts(metric) values(event_name)
    on conflict(day,metric) do update set amount=public.site_counts.amount+1;
end $$;

-- Aggregate by destination, never visitor. No contact, search, IP or session data.
create table public.destination_counts (
  day date default (now() at time zone 'UTC')::date,
  target text references public.fam_nodes(id) on delete cascade,
  action text check (action in ('view','share')),
  amount bigint not null default 1,
  primary key (day,target,action)
);
alter table public.destination_counts enable row level security;
revoke all on public.destination_counts from public,anon,authenticated;
create function public.count_destination(destination text, activity text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if activity in ('view','share') and destination is not null and
    public.content_link_ok(destination,null) then
    insert into public.destination_counts(target,action) values(destination,activity)
      on conflict(day,target,action) do update set amount=public.destination_counts.amount+1;
  end if;
end $$;
revoke all on function public.count_destination(text,text) from public;
grant execute on function public.count_destination(text,text) to anon,authenticated;

alter function public.office_stats() rename to office_stats_base;
revoke all on function public.office_stats_base() from public,anon,authenticated;
create function public.office_stats() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb := public.office_stats_base();
begin
  if public.tree_can('admin') then
    -- A branch destination is the direct child's card. Never group by branch labels.
    with totals as (
      select target,action,sum(amount) n from public.destination_counts
      where day>=(now() at time zone 'UTC')::date-29 group by target,action
    ), ranked as (
      select t.*, coalesce(p.father_id='',false) as founder,
        row_number() over(partition by action,coalesce(p.father_id='',false) order by n desc,target) as pos
      from totals t join public.fam_nodes f on f.id=t.target
      left join public.fam_nodes p on f.father_id=p.id
      where public.content_link_ok(t.target,null)
    )
    select result || jsonb_build_object('popular',coalesce(jsonb_agg(
      jsonb_build_object('id',target,'branch',founder,'action',action,'amount',n)
      order by founder,action,pos),'[]'::jsonb)) into result from ranked where pos<=3;
    result := result || jsonb_build_object('kinds',coalesce((
      select jsonb_object_agg(kind,n) from (
        select kind,count(*) n from public.visitor_feedback
        where not editorial and created_at>=((now() at time zone 'UTC')::date-29) at time zone 'UTC'
        group by kind
      ) t
    ),'{}'::jsonb));
  end if;
  return result;
end $$;
revoke all on function public.office_stats() from public,anon;
grant execute on function public.office_stats() to authenticated;
notify pgrst,'reload schema';
commit;
