-- Bring lists (family dinner ticket 04, docs/adr/0011-bring-list.md). Additive only.
--
-- - responsibilities.bring_list: the Job's "Bring list" switch (Edit job → More options). Off by
--   default. apply_group_command_result doesn't list this column, so engine writes leave it alone.
-- - bring_items: the items the hosts of one date (an Event, for one Job) hand out. Each goes to a
--   household (to_household_id), to one person on their own (to_member_id), or to Anyone (both
--   null). A household that is deleted turns its items into Anyone ones. Items belong to the date,
--   so they stay through a Cover or Swap; they go when the date itself is removed.
-- - bring_item_log: what happened to items (given, claimed, given back, taken away), for the
--   notifications of ticket 05. `notified_at` is for the notify function to mark what it sent.
-- - bring_list_rows(): the items, households and Bring list Jobs of some Groups, for the app (RLS)
--   and for group-command (service role).
-- - apply_bring_list_change(): group-command's one writer (service role only). Every changed item
--   carries the version it was read at; if any has moved on, nothing is written and it returns
--   false, so "I'll bring it" from two phones gives the item to the first.
--
-- Depends on 20261127000000_households.sql (family dinner ticket 02): public.households and
-- public.members.household_id.

alter table public.responsibilities add column bring_list boolean not null default false;

create table public.bring_items (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  event_id text not null,
  responsibility_id text not null,
  position integer not null,
  text text not null check (length(btrim(text)) between 1 and 80),
  to_household_id uuid,
  to_member_id text,
  version integer not null default 1,
  created_by text,
  created_at timestamptz not null default now(),
  updated_by text,
  updated_at timestamptz not null default now(),
  check (to_household_id is null or to_member_id is null),
  foreign key (group_id, event_id) references public.events (group_id, id) on delete cascade,
  foreign key (group_id, responsibility_id) references public.responsibilities (group_id, id) on delete cascade,
  foreign key (group_id, to_household_id) references public.households (group_id, id) on delete set null (to_household_id),
  foreign key (group_id, to_member_id) references public.members (group_id, id) on delete set null (to_member_id)
);
create index bring_items_group_event on public.bring_items (group_id, event_id, responsibility_id);
create index bring_items_to_household on public.bring_items (to_household_id) where to_household_id is not null;

alter table public.bring_items enable row level security;
create policy bring_items_select_member on public.bring_items for select to authenticated
  using (public.is_group_member(group_id));
revoke all on public.bring_items from anon, authenticated;
grant select on public.bring_items to authenticated;
grant all on public.bring_items to service_role;

create type public.bring_log_kind as enum ('given', 'claimed', 'givenBack', 'taken');

create table public.bring_item_log (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.groups (id) on delete cascade,
  -- No foreign keys below: the log outlives deleted items and dates.
  item_id uuid not null,
  event_id text not null,
  responsibility_id text not null,
  kind public.bring_log_kind not null,
  -- The item's text then, as typed.
  item_text text not null,
  -- given / claimed: who brings it now.
  to_household_id uuid,
  to_member_id text,
  -- givenBack / taken: who it was taken from.
  from_household_id uuid,
  from_member_id text,
  actor_id text,
  at timestamptz not null default now(),
  -- Set by the notify function once it has sent (or decided not to send) this entry.
  notified_at timestamptz
);
create index bring_item_log_unsent on public.bring_item_log (group_id, id) where notified_at is null;

alter table public.bring_item_log enable row level security;
create policy bring_item_log_select_member on public.bring_item_log for select to authenticated
  using (public.is_group_member(group_id));
revoke all on public.bring_item_log from anon, authenticated;
grant select on public.bring_item_log to authenticated;
grant all on public.bring_item_log to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.bring_items;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reading: items, households, who is in which household, and the Bring list Jobs.

create or replace function public.bring_list_rows(p_group_ids uuid[]) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(to_jsonb(i) order by i.group_id, i.event_id, i.position)
      from public.bring_items i where i.group_id = any (p_group_ids)
    ), '[]'),
    'households', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'group_id', h.group_id, 'name', h.name))
      from public.households h where h.group_id = any (p_group_ids)
    ), '[]'),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('group_id', m.group_id, 'id', m.id, 'household_id', m.household_id))
      from public.members m where m.group_id = any (p_group_ids) and m.household_id is not null and m.left_at is null
    ), '[]'),
    'jobs', coalesce((
      select jsonb_agg(jsonb_build_object('group_id', r.group_id, 'id', r.id))
      from public.responsibilities r where r.group_id = any (p_group_ids) and r.bring_list
    ), '[]')
  )
$$;

-- ---------------------------------------------------------------------------
-- Writing (group-command only).
--
-- p_change: {
--   upserts: [bring_items row + expected_version (0 inserts)],
--   deletes: [{ id, expected_version }],
--   log: [bring_item_log row without id],
--   job: { responsibility_id, bring_list } | null
-- }

create or replace function public.apply_bring_list_change(p_group_id uuid, p_change jsonb) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  r jsonb;
begin
  begin
    for r in select * from jsonb_array_elements(coalesce(p_change -> 'deletes', '[]')) loop
      delete from public.bring_items
      where id = (r ->> 'id')::uuid and group_id = p_group_id and version = (r ->> 'expected_version')::integer;
      if not found then
        raise exception 'bring item changed' using errcode = 'RL409';
      end if;
    end loop;

    for r in select * from jsonb_array_elements(coalesce(p_change -> 'upserts', '[]')) loop
      if (r ->> 'expected_version')::integer = 0 then
        insert into public.bring_items as t
          (id, group_id, event_id, responsibility_id, position, text, to_household_id, to_member_id, version,
           created_by, created_at, updated_by, updated_at)
        values ((r ->> 'id')::uuid, p_group_id, r ->> 'event_id', r ->> 'responsibility_id', (r ->> 'position')::integer,
          r ->> 'text', (r ->> 'to_household_id')::uuid, r ->> 'to_member_id', (r ->> 'version')::integer,
          r ->> 'created_by', (r ->> 'created_at')::timestamptz, r ->> 'updated_by', (r ->> 'updated_at')::timestamptz)
        on conflict (id) do nothing;
      else
        update public.bring_items set
          position = (r ->> 'position')::integer,
          text = r ->> 'text',
          to_household_id = (r ->> 'to_household_id')::uuid,
          to_member_id = r ->> 'to_member_id',
          version = (r ->> 'version')::integer,
          updated_by = r ->> 'updated_by',
          updated_at = (r ->> 'updated_at')::timestamptz
        where id = (r ->> 'id')::uuid and group_id = p_group_id and version = (r ->> 'expected_version')::integer;
      end if;
      if not found then
        raise exception 'bring item changed' using errcode = 'RL409';
      end if;
    end loop;
  exception when sqlstate 'RL409' then
    return false;
  end;

  if jsonb_typeof(p_change -> 'job') = 'object' then
    update public.responsibilities set bring_list = (p_change -> 'job' ->> 'bring_list')::boolean
    where group_id = p_group_id and id = p_change -> 'job' ->> 'responsibility_id';
  end if;

  insert into public.bring_item_log
    (group_id, item_id, event_id, responsibility_id, kind, item_text, to_household_id, to_member_id,
     from_household_id, from_member_id, actor_id, at)
  select p_group_id, (l ->> 'item_id')::uuid, l ->> 'event_id', l ->> 'responsibility_id',
    (l ->> 'kind')::public.bring_log_kind, l ->> 'item_text', (l ->> 'to_household_id')::uuid, l ->> 'to_member_id',
    (l ->> 'from_household_id')::uuid, l ->> 'from_member_id', l ->> 'actor_id', (l ->> 'at')::timestamptz
  from jsonb_array_elements(coalesce(p_change -> 'log', '[]')) with ordinality as e(l, n)
  order by n;

  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges (Supabase grants EXECUTE on new functions to anon and authenticated by default).

revoke execute on function public.bring_list_rows(uuid[]), public.apply_bring_list_change(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.bring_list_rows(uuid[]) to authenticated, service_role;
grant execute on function public.apply_bring_list_change(uuid, jsonb) to service_role;
