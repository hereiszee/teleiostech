-- Teleios Tech CRM: the whole database, in one file.
--
-- Paste all of it into the Supabase SQL editor and press Run. It is safe to run again:
-- it only adds what is missing, never removes data and never gives anyone a role.
-- The first owners are made by owners.sql, once.
--
-- How access works
--   Every table has row level security on and starts with no permissions at all.
--   GRANT says which columns a signed-in person may send. POLICY says which rows.
--   Triggers stamp who and when, and write the history. The app cannot override them.

begin;

-- The private schema is not reachable through the API.
create schema if not exists private;

-- 1. TYPES ------------------------------------------------------------------------------------

do $$
declare t record;
begin
  for t in select * from (values
    ('app_role',     array['pending','sales','tech','owner']),
    ('client_stage', array['new_lead','contacted','quoted','paid','continued_payment','declined']),
    ('tech_state',   array['not_started','in_progress','waiting_on_client','done']),
    ('service_kind', array['it_support','cloud_email','website','app','automation'])
  ) as v(name, labels)
  loop
    if not exists (select 1 from pg_type where typname = t.name and typnamespace = 'public'::regnamespace) then
      execute format('create type public.%I as enum (%s)', t.name,
        (select string_agg(quote_literal(l), ',') from unnest(t.labels) l));
    end if;
  end loop;
end $$;

-- 2. TABLES -----------------------------------------------------------------------------------

-- One row per login. A login nobody has given a role to stays 'pending' and sees nothing.
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  email      text not null default '',
  full_name  text not null check (char_length(btrim(full_name)) between 1 and 80),
  role       public.app_role not null default 'pending',
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.clients (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  business    text not null default '' check (char_length(business) <= 160),
  phone       text not null default '' check (char_length(phone) <= 40),
  email       text not null default '' check (email = '' or (char_length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+$')),
  services    public.service_kind[] not null default '{}',
  stage       public.client_stage not null default 'new_lead',
  assigned_to uuid not null references public.profiles (id),
  created_by  uuid not null references public.profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- The general notes sit apart from the client because the tech role can read but not change them.
create table if not exists public.client_notes (
  client_id  uuid primary key references public.clients (id) on delete cascade,
  body       text not null default '' check (char_length(body) <= 5000),
  updated_at timestamptz not null default now()
);

create table if not exists public.client_tech (
  client_id  uuid primary key references public.clients (id) on delete cascade,
  status     public.tech_state not null default 'not_started',
  updated_at timestamptz not null default now()
);

create table if not exists public.tech_notes (
  id         uuid primary key default gen_random_uuid(),
  client_id  uuid not null references public.clients (id) on delete cascade,
  body       text not null check (char_length(btrim(body)) between 1 and 5000),
  author_id  uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Money has its own tables, and they are out of the API's reach. The app sees them through the views
-- of the same names in section 4, which shut before a single row is looked at. Section 4 says why.
-- They used to be in the public schema, so move them if they still are. Everything in them comes along.
do $$
declare t text;
begin
  foreach t in array array['client_money','payments'] loop
    if exists (select 1 from pg_class where oid = to_regclass('public.' || t) and relkind = 'r') then
      execute format('alter table public.%I set schema private', t);
    end if;
  end loop;
end $$;
create table if not exists private.client_money (
  client_id      uuid primary key references public.clients (id) on delete cascade,
  quoted         numeric(12,2),
  monthly        numeric(12,2),
  commission_pct numeric(5,2)  check (commission_pct between 0 and 100),
  updated_at     timestamptz not null default now()
);

create table if not exists private.payments (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.clients (id) on delete cascade,
  amount      numeric(12,2) not null,
  paid_on     date not null default current_date,
  note        text not null default '' check (char_length(note) <= 500),
  recorded_by uuid not null references public.profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- The history. Written only by the triggers below. actor_id is empty only when a change was
-- made from the Supabase dashboard rather than by a signed-in person.
-- Lines about money are in a table of their own, private.money_activity, for the same reason.
create table if not exists public.activity (
  id        uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  actor_id  uuid references public.profiles (id),
  area      text not null check (area in ('client','notes','tech','money')),
  kind      text not null,
  detail    jsonb not null default '{}',
  at        timestamptz not null default clock_timestamp()
);
-- Ids are random and the order comes from the clock. A running number would show tech how many
-- lines are hidden from them. The first version had one, so change it if it is there.
do $$
begin
  if (select atttypid from pg_attribute where attrelid = 'public.activity'::regclass and attname = 'id') = 'bigint'::regtype then
    drop index if exists public.activity_client;
    alter table public.activity alter column id drop identity;
    alter table public.activity alter column id type uuid using gen_random_uuid(),
      alter column id set default gen_random_uuid(), alter column at set default clock_timestamp();
  end if;
end $$;

create table if not exists private.money_activity (
  id        uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  actor_id  uuid references public.profiles (id),
  kind      text not null,
  detail    jsonb not null default '{}',
  at        timestamptz not null default clock_timestamp()
);
-- Money lines written before money_activity existed move across, ids and times and all.
insert into private.money_activity (id, client_id, actor_id, kind, detail, at)
  select id, client_id, actor_id, kind, detail, at from public.activity where area = 'money'
  on conflict (id) do nothing;
delete from public.activity where area = 'money';
alter table public.activity
  drop constraint if exists activity_area_check,
  add constraint activity_area_check check (area in ('client','notes','tech'));

-- 'NaN' counts as larger than every number and 'infinity' is a valid date, so both need an upper limit.
alter table private.client_money
  drop constraint if exists client_money_quoted_check,
  drop constraint if exists client_money_monthly_check,
  add constraint client_money_quoted_check  check (quoted  >= 0 and quoted  < 'Infinity'),
  add constraint client_money_monthly_check check (monthly >= 0 and monthly < 'Infinity');
alter table private.payments
  drop constraint if exists payments_amount_check,
  drop constraint if exists payments_paid_on_check,
  add constraint payments_amount_check  check (amount > 0 and amount < 'Infinity'),
  add constraint payments_paid_on_check check (paid_on between date '2000-01-01' and date '2100-01-01');

create index if not exists clients_updated     on public.clients (updated_at desc);
create index if not exists clients_created_by  on public.clients (created_by);
create index if not exists clients_assigned_to on public.clients (assigned_to);
create index if not exists tech_notes_client   on public.tech_notes (client_id, created_at desc);
create index if not exists tech_notes_author   on public.tech_notes (author_id);
create index if not exists payments_client     on private.payments (client_id, paid_on desc);
create index if not exists payments_recorder   on private.payments (recorded_by);
create index if not exists activity_client     on public.activity (client_id, at desc, id desc);
create index if not exists activity_actor      on public.activity (actor_id);
create index if not exists money_activity_client on private.money_activity (client_id, at desc, id desc);
create index if not exists money_activity_actor  on private.money_activity (actor_id);

-- A name is one line with something to see in it. Control characters, and the marks that make text
-- run backwards, are taken out. Null when nothing visible is left: spaces that take up no room
-- are not a name.
create or replace function private.tidy_name(t text) returns text
language sql immutable set search_path = '' as $$
  select btrim(line) from regexp_replace(t, '[\u0001-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]+', ' ', 'g') line
  where line ~ '[^\s\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u180e\u2000-\u200f\u202f\u205f-\u206f\u2800\u3000\u3164\ufeff\uffa0]'
$$;

-- Anything already saved that the rules below would refuse is put right first, or the person
-- editing it next would be stuck. The history keeps what it said before.
update public.clients set name = coalesce(private.tidy_name(name), 'No name')
  where name is distinct from private.tidy_name(name) and (private.tidy_name(name) is null or btrim(name) <> private.tidy_name(name));
update public.profiles set full_name = coalesce(private.tidy_name(full_name), 'New person')
  where full_name is distinct from private.tidy_name(full_name) and (private.tidy_name(full_name) is null or btrim(full_name) <> private.tidy_name(full_name));
update public.tech_notes set body = '(empty)' where private.tidy_name(body) is null;
update public.clients set services = array(select distinct s from unnest(services) s where s is not null order by s)
  where cardinality(services) > 5 or array_ndims(services) > 1 or array_position(services, null) is not null;

-- These spell the pattern out, because a check that calls a function needs everyone to be allowed to call it.
do $$
declare
  c record;
  unseen  constant text := '\s\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufeff\uffa0';
  control constant text := '\u0001-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069';
begin
  for c in select * from (values ('clients', 'name', true), ('profiles', 'full_name', true), ('tech_notes', 'body', false)) v(tab, col, one_line)
  loop
    execute format('alter table public.%1$I drop constraint if exists %2$I, add constraint %2$I check (%3$I ~ %4$L%5$s)',
      c.tab, c.tab || '_' || c.col || '_readable', c.col, '[^' || unseen || ']',
      case when c.one_line then format(' and %I !~ %L', c.col, '[' || control || ']') else '' end);
  end loop;
end $$;
-- A short, flat list: at most one of each of the five things in service_kind.
alter table public.clients
  drop constraint if exists clients_services_check,
  add constraint clients_services_check check (cardinality(services) <= 5 and coalesce(array_ndims(services), 1) = 1 and array_position(services, null) is null);

-- 3. WHO IS ASKING ----------------------------------------------------------------------------

revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated, service_role;

-- The caller's role. It takes no argument, so nobody can ask as someone else, and it reads the
-- profiles table, never anything in the login token that a person can edit. It runs as the
-- table's owner, so the policies that call it do not call themselves. Switched off means no role.
create or replace function private.my_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid()) and active
$$;

-- Is this client assigned to the caller? Access follows the current assignee and nothing else.
-- created_by is the permanent record of who added the client. It opens no doors.
create or replace function private.is_my_client(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.clients
    where id = cid and assigned_to = (select auth.uid())
  )
$$;

create or replace function private.people_on_my_clients() returns setof uuid
language sql stable security definer set search_path = '' as $$
  with mine as (select id, assigned_to, created_by from public.clients where assigned_to = (select auth.uid())),
  lines as (select a.actor_id, a.kind, a.detail from public.activity a join mine on a.client_id = mine.id
    union all select m.actor_id, m.kind, m.detail from private.money_activity m join mine on m.client_id = mine.id)
  select auth.uid()
  union select assigned_to from mine
  union select created_by from mine
  union select n.author_id from public.tech_notes n join mine on n.client_id = mine.id
  union select p.recorded_by from private.payments p join mine on p.client_id = mine.id
  union select actor_id from lines
  -- "passed them from one person to another", "added this client for"
  union select (detail ->> k)::uuid from lines, unnest(array['from','to','for']) k where kind in ('created','reassigned')
$$;

-- Names for "added by" and "note from". Names only: emails and roles stay with owners.
-- Sales get their own name and those that appear on their own clients, history included.
create or replace function public.people() returns table (id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name from public.profiles p
  where p.role <> 'pending' and (
    (select private.my_role()) in ('owner','tech')
    or (select private.my_role()) = 'sales' and p.id in (select private.people_on_my_clients()))
$$;

-- The API can be asked to guess a table's size ("Prefer: count=planned"), and the guess comes from
-- the planner, which knows about rows the caller may not see. The planner has to work out this
-- function's value to make that guess, and here it finds out that it may not. A pre-request function
-- cannot do this job: it is shown only the last Prefer header, and the API obeys them all.
create or replace function private.not_guessing() returns uuid
language plpgsql stable set search_path = '' as $$
begin
  if current_query() ~* '^\s*explain' then
    raise sqlstate 'PT400' using message = 'Only exact counts are available.';
  end if;
  return null;
end $$;

-- 4. MONEY, AS THE APP SEES IT ----------------------------------------------------------------

-- The rules in section 10 already hide these rows from tech. That is not enough: hiding them one by
-- one takes longer the more there are, and tech could tell from the wait whether a client has paid.
-- The condition here mentions no column, so Postgres settles it once, and when the answer is no it
-- never opens the table. (The same condition in a policy is tried on every row.) access.mjs checks
-- that the tables stay unopened. security_invoker: each person's own permissions and rules apply.
create or replace function private.sees_money() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('owner','sales'), false)
$$;

create or replace view public.client_money with (security_invoker = true) as
  select client_id, quoted, monthly, commission_pct, updated_at from private.client_money
  where current_user not in ('authenticated', 'anon') or (select private.sees_money());

create or replace view public.payments with (security_invoker = true) as
  select id, client_id, amount, paid_on, note, recorded_by, created_at, updated_at from private.payments
  where current_user not in ('authenticated', 'anon') or (select private.sees_money());

-- The whole history of a client, which is what the app reads.
create or replace view public.history with (security_invoker = true) as
  select id, client_id, actor_id, area, kind, detail, at from public.activity
  union all
  select id, client_id, actor_id, 'money', kind, detail, at from private.money_activity
  where current_user not in ('authenticated', 'anon') or (select private.sees_money());

-- 5. STAMPS AND GUARDS ------------------------------------------------------------------------

create or replace function private.on_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.profiles (id, email, full_name)
    values (new.id, coalesce(new.email, ''),
      coalesce(private.tidy_name(left(new.raw_user_meta_data ->> 'full_name', 80)),
               private.tidy_name(left(split_part(new.email, '@', 1), 80)), 'New person'))
    on conflict (id) do nothing;
  else
    update public.profiles set email = coalesce(new.email, '') where id = new.id;
  end if;
  return new;
end $$;

create or replace function private.touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Not security definer, on purpose: current_user has to be the caller's own database role here.
create or replace function private.guard_profile() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if (new.role, new.active) is distinct from (old.role, old.active) then
    if current_user in ('authenticated', 'anon') and private.my_role() is distinct from 'owner' then
      raise exception 'Only an owner can change access.' using errcode = '42501';
    end if;
    if old.role = 'owner' and old.active and not (new.role = 'owner' and new.active) then
      perform private.keep_one_owner(old.id);
    end if;
  end if;
  return new;
end $$;

-- The lock makes two owners removing each other at the same moment take turns.
create or replace function private.keep_one_owner(leaving uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('crm.keep_one_owner'));
  if not exists (select 1 from public.profiles where role = 'owner' and active and id <> leaving) then
    raise exception 'There has to be at least one owner.' using errcode = 'P0001';
  end if;
end $$;

create or replace function private.guard_profile_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and old.active then perform private.keep_one_owner(old.id); end if;
  return old;
end $$;

create or replace function private.guard_client() returns trigger
language plpgsql set search_path = '' as $$
declare
  by_person boolean := current_user in ('authenticated', 'anon');
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := coalesce(auth.uid(), new.created_by);
    -- Owners may add a client on someone's behalf. Everyone else's clients start as their own.
    if new.assigned_to is null or (by_person and private.my_role() is distinct from 'owner') then
      new.assigned_to := new.created_by;
    end if;
  else
    new.id := old.id;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    if new.assigned_to is distinct from old.assigned_to and by_person
       and private.my_role() is distinct from 'owner' then
      raise exception 'Only an owner can reassign a client.' using errcode = '42501';
    end if;
  end if;
  if new.assigned_to is distinct from (case tg_op when 'INSERT' then new.created_by else old.assigned_to end)
     and not private.can_hold_clients(new.assigned_to) then
    raise exception 'That person does not have access yet, so they cannot be given a client.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Sales set the quote and the monthly amount. What they earn from it is for an owner to set.
create or replace function private.guard_money() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.commission_pct is distinct from old.commission_pct and current_user in ('authenticated', 'anon')
     and private.my_role() is distinct from 'owner' then
    raise exception 'Only an owner can change the commission.' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function private.can_hold_clients(person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = person and active and role <> 'pending')
$$;

create or replace function private.stamp_tech_note() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.author_id := coalesce(auth.uid(), new.author_id);
  else
    new.id := old.id; new.client_id := old.client_id;
    new.created_at := old.created_at; new.author_id := old.author_id;
  end if;
  return new;
end $$;

create or replace function private.stamp_payment() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.recorded_by := coalesce(auth.uid(), new.recorded_by);
  else
    new.id := old.id; new.client_id := old.client_id;
    new.created_at := old.created_at; new.recorded_by := old.recorded_by;
  end if;
  return new;
end $$;

-- 6. HISTORY ----------------------------------------------------------------------------------

create or replace function private.log(cid uuid, in_area text, what text, info jsonb) returns void
language sql security definer set search_path = '' as $$
  -- When a client is deleted its rows go with it, and there is nothing left to log against.
  insert into public.activity (client_id, actor_id, area, kind, detail)
  select cid, auth.uid(), in_area, what, info
  where in_area <> 'money' and exists (select 1 from public.clients where id = cid);
  insert into private.money_activity (client_id, actor_id, kind, detail)
  select cid, auth.uid(), what, info
  where in_area = 'money' and exists (select 1 from public.clients where id = cid);
$$;

-- {"phone": ["old", "new"]} for each listed field that changed.
create or replace function private.changed(o jsonb, n jsonb, fields text[]) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(f, jsonb_build_array(o -> f, n -> f)), '{}')
  from unnest(fields) f where o -> f is distinct from n -> f
$$;

create or replace function private.log_client() returns trigger
language plpgsql security definer set search_path = '' as $$
declare diff jsonb;
begin
  if tg_op = 'INSERT' then
    insert into public.client_tech (client_id) values (new.id);
    insert into private.client_money (client_id) values (new.id);
    perform private.log(new.id, 'client', 'created',
      case when new.assigned_to <> new.created_by then jsonb_build_object('for', new.assigned_to) else '{}' end);
    return null;
  end if;
  diff := private.changed(to_jsonb(old), to_jsonb(new), array['name','business','phone','email','services']);
  if diff <> '{}' then perform private.log(new.id, 'client', 'edited', diff); end if;
  if new.stage <> old.stage then
    perform private.log(new.id, 'client', 'stage', jsonb_build_object('from', old.stage, 'to', new.stage));
  end if;
  if new.assigned_to <> old.assigned_to then
    perform private.log(new.id, 'client', 'reassigned', jsonb_build_object('from', old.assigned_to, 'to', new.assigned_to));
  end if;
  return null;
end $$;

-- Everything hanging off a client: write the history line and move the client up the list.
-- Money does not move it: tech can see when a client last changed, and could tell a payment came in.
create or replace function private.log_child() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  cid uuid := (r ->> 'client_id')::uuid;
  area text; kind text; info jsonb := '{}';
begin
  case tg_table_name
  when 'client_notes' then
    if coalesce(o ->> 'body', '') = coalesce(n ->> 'body', '') then return null; end if;
    area := 'notes'; kind := 'notes_edited';
  when 'client_tech' then
    if o ->> 'status' = n ->> 'status' then return null; end if;
    area := 'tech'; kind := 'tech_status';
    info := jsonb_build_object('from', o -> 'status', 'to', n -> 'status');
  when 'tech_notes' then
    area := 'tech';
    if tg_op = 'INSERT' then kind := 'tech_note';
    elsif tg_op = 'DELETE' then kind := 'tech_note_removed'; info := jsonb_build_object('body', o -> 'body', 'author', o -> 'author_id');
    else
      info := private.changed(o, n, array['body']);
      if info = '{}' then return null; end if;
      kind := 'tech_note_edited';
    end if;
  when 'client_money' then
    info := private.changed(o, n, array['quoted','monthly','commission_pct']);
    if info = '{}' then return null; end if;
    area := 'money'; kind := 'money_edited';
  when 'payments' then
    area := 'money';
    if tg_op = 'UPDATE' then
      info := private.changed(o, n, array['amount','paid_on','note']);
      if info = '{}' then return null; end if;
      kind := 'payment_edited';
    else
      kind := case tg_op when 'INSERT' then 'payment' else 'payment_removed' end;
      info := jsonb_build_object('amount', r -> 'amount', 'paid_on', r -> 'paid_on', 'note', r -> 'note');
    end if;
  end case;
  perform private.log(cid, area, kind, info);
  if area <> 'money' then update public.clients set updated_at = now() where id = cid; end if;
  return null;
end $$;

-- 7. TRIGGERS ---------------------------------------------------------------------------------

create or replace trigger crm_new_user   after insert on auth.users for each row execute function private.on_auth_user();
create or replace trigger crm_user_email after update of email on auth.users for each row
  when (old.email is distinct from new.email) execute function private.on_auth_user();

create or replace trigger guard before update on public.profiles               for each row execute function private.guard_profile();
create or replace trigger guard_delete before delete on public.profiles        for each row execute function private.guard_profile_delete();
create or replace trigger guard before insert or update on public.clients      for each row execute function private.guard_client();
create or replace trigger stamp before insert or update on public.tech_notes   for each row execute function private.stamp_tech_note();
create or replace trigger stamp before insert or update on private.payments     for each row execute function private.stamp_payment();
create or replace trigger touch before insert or update on public.client_notes for each row execute function private.touch();
create or replace trigger touch before update on public.client_tech            for each row execute function private.touch();
create or replace trigger guard before update on private.client_money           for each row execute function private.guard_money();

create or replace trigger log after insert or update on public.clients                for each row execute function private.log_client();
create or replace trigger log after insert or update on public.client_notes           for each row execute function private.log_child();
create or replace trigger log after update on public.client_tech                      for each row execute function private.log_child();
create or replace trigger log after update on private.client_money                     for each row execute function private.log_child();
create or replace trigger log after insert or update or delete on public.tech_notes   for each row execute function private.log_child();
create or replace trigger log after insert or update or delete on private.payments     for each row execute function private.log_child();

-- Logins that existed before this file was first run.
insert into public.profiles (id, email, full_name)
select id, coalesce(email, ''), coalesce(private.tidy_name(left(split_part(email, '@', 1), 80)), 'New person') from auth.users
on conflict (id) do nothing;

-- 8. SAVING A CLIENT AND ITS NOTES TOGETHER ---------------------------------------------------

-- Both run with the caller's own permissions, so every rule below applies to them.
create or replace function public.add_client(
  p_id uuid, p_name text, p_business text, p_phone text, p_email text,
  p_services public.service_kind[], p_notes text, p_assigned_to uuid default null
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.clients (id, name, business, phone, email, services, assigned_to)
  values (p_id, p_name, p_business, p_phone, p_email, p_services, p_assigned_to);
  if btrim(p_notes) <> '' then
    insert into public.client_notes (client_id, body) values (p_id, p_notes);
  end if;
end $$;

-- p_was is what the person was looking at when they started typing: a list of the versions this save
-- may replace, usually one, each as {name, business, phone, email, services, notes}. If somebody
-- else has saved something different since, nothing is written and the app is told so (PT409).
-- A save whose reply got lost can be sent again: what is already there is not somebody else's.
drop function if exists public.save_client(uuid,text,text,text,text,public.service_kind[],text);
create or replace function public.save_client(
  p_id uuid, p_name text, p_business text, p_phone text, p_email text,
  p_services public.service_kind[], p_notes text, p_was jsonb default null
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  now_there jsonb;
begin
  -- The lock makes two people saving the same client at the same moment take turns. The notes are
  -- read in a second statement, so that it sees what the one before has just saved.
  select jsonb_build_object('name', c.name, 'business', c.business, 'phone', c.phone, 'email', c.email, 'services', to_jsonb(c.services))
    into now_there from public.clients c where c.id = p_id for update;
  if not found then
    raise exception 'You cannot change this client.' using errcode = '42501';
  end if;
  now_there := now_there || jsonb_build_object('notes', coalesce((select n.body from public.client_notes n where n.client_id = p_id), ''));
  if now_there = jsonb_build_object('name', p_name, 'business', p_business, 'phone', p_phone, 'email', p_email, 'services', to_jsonb(p_services), 'notes', p_notes) then
    return;
  end if;
  if p_was is not null and not exists (select 1 from jsonb_array_elements(p_was) seen where seen = now_there) then
    raise sqlstate 'PT409' using message = 'Someone else changed this client in the meantime.';
  end if;
  update public.clients
  set name = p_name, business = p_business, phone = p_phone, email = p_email, services = p_services
  where id = p_id;
  insert into public.client_notes (client_id, body) values (p_id, p_notes)
  on conflict (client_id) do update set body = excluded.body;
end $$;

-- 9. PERMISSIONS ------------------------------------------------------------------------------

-- Start from nothing, whatever this project hands out by default.
revoke all on public.profiles, public.clients, public.client_notes, public.client_tech,
  public.tech_notes, public.activity, public.client_money, public.payments, public.history,
  private.client_money, private.payments, private.money_activity from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.people(), public.add_client(uuid,text,text,text,text,public.service_kind[],text,uuid),
  public.save_client(uuid,text,text,text,text,public.service_kind[],text,jsonb) from public, anon, authenticated;
-- Tables added to this schema later start closed to people who are not signed in.
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;

grant execute on function private.my_role(), private.sees_money(), private.is_my_client(uuid), private.can_hold_clients(uuid),
  private.keep_one_owner(uuid), private.not_guessing() to authenticated, service_role;
grant execute on function public.people(), public.add_client(uuid,text,text,text,text,public.service_kind[],text,uuid),
  public.save_client(uuid,text,text,text,text,public.service_kind[],text,jsonb) to authenticated;

-- Reading is granted column by column, because a grant on the whole table includes Postgres's own
-- hidden columns (ctid, xmin), and those show gaps where rows are hidden.
do $$
declare t text;
begin
  foreach t in array array['public.profiles','public.clients','public.client_notes','public.client_tech','public.tech_notes','public.activity',
    'private.client_money','private.payments','private.money_activity']
  loop
    execute format('grant select (%s) on %s to authenticated',
      (select string_agg(quote_ident(attname), ', ') from pg_attribute where attrelid = t::regclass and attnum > 0 and not attisdropped), t);
  end loop;
end $$;
grant select on public.client_money, public.payments, public.history to authenticated;
-- Columns left out here (created_by, author_id, recorded_by, every date stamp) cannot be sent at all.
grant update (full_name, role, active) on public.profiles to authenticated;
grant delete, insert (id, name, business, phone, email, services, assigned_to),
  update (name, business, phone, email, services, stage, assigned_to) on public.clients to authenticated;
grant insert (client_id, body), update (body) on public.client_notes to authenticated;
grant update (status) on public.client_tech to authenticated;
grant delete, insert (id, client_id, body), update (body) on public.tech_notes to authenticated;
grant update (quoted, monthly, commission_pct) on public.client_money, private.client_money to authenticated;
grant delete, insert (id, client_id, amount, paid_on, note), update (amount, paid_on, note) on public.payments, private.payments to authenticated;

-- 10. ROW LEVEL SECURITY ----------------------------------------------------------------------

alter table public.profiles     enable row level security;
alter table public.clients      enable row level security;
alter table public.client_notes enable row level security;
alter table public.client_tech  enable row level security;
alter table public.tech_notes   enable row level security;
alter table private.client_money enable row level security;
alter table private.payments     enable row level security;
alter table public.activity     enable row level security;
alter table private.money_activity enable row level security;

-- Clear this file's policies so that running it again replaces them.
do $$
declare p record;
begin
  for p in select policyname, schemaname, tablename from pg_policies where (schemaname, tablename) in
    (('public','profiles'),('public','clients'),('public','client_notes'),('public','client_tech'),('public','tech_notes'),('public','activity'),
     ('private','client_money'),('private','payments'),('private','money_activity'))
  loop execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename); end loop;
end $$;

-- Every table: no guessed row counts. The comparison is true for every row, so it hides nothing.
do $$
declare t text;
begin
  foreach t in array array['public.profiles','public.clients','public.client_notes','public.client_tech','public.tech_notes','public.activity',
    'private.client_money','private.payments','private.money_activity']
  loop
    execute format('create policy "no guessing" on %s as restrictive for select to authenticated using (%I is distinct from private.not_guessing())',
      t, case when t in ('public.profiles','public.clients') then 'id' else 'client_id' end);
  end loop;
end $$;

-- profiles: everyone can read their own row (that is how the app knows to show "waiting").
create policy "self reads"    on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "owner reads"   on public.profiles for select to authenticated using ((select private.my_role()) = 'owner');
create policy "self renames"  on public.profiles for update to authenticated
  using (id = (select auth.uid()) and (select private.my_role()) in ('owner','sales','tech')) with check (id = (select auth.uid()));
create policy "owner updates" on public.profiles for update to authenticated
  using ((select private.my_role()) = 'owner') with check ((select private.my_role()) = 'owner');

-- clients
create policy "owner reads"   on public.clients for select to authenticated using ((select private.my_role()) = 'owner');
create policy "sales reads"   on public.clients for select to authenticated
  using ((select private.my_role()) = 'sales' and assigned_to = (select auth.uid()));
create policy "tech reads"    on public.clients for select to authenticated using ((select private.my_role()) = 'tech');
create policy "owner adds"    on public.clients for insert to authenticated with check ((select private.my_role()) = 'owner');
create policy "sales adds"    on public.clients for insert to authenticated
  with check ((select private.my_role()) = 'sales' and created_by = (select auth.uid()) and assigned_to = (select auth.uid()));
create policy "tech adds"     on public.clients for insert to authenticated
  with check ((select private.my_role()) = 'tech' and created_by = (select auth.uid()));
create policy "owner updates" on public.clients for update to authenticated
  using ((select private.my_role()) = 'owner') with check ((select private.my_role()) = 'owner');
create policy "sales updates" on public.clients for update to authenticated
  using ((select private.my_role()) = 'sales' and assigned_to = (select auth.uid()))
  with check ((select private.my_role()) = 'sales' and assigned_to = (select auth.uid()));
create policy "owner deletes" on public.clients for delete to authenticated using ((select private.my_role()) = 'owner');

-- client_notes: tech reads them. A tech person who adds a client can write its first note.
create policy "owner reads"   on public.client_notes for select to authenticated using ((select private.my_role()) = 'owner');
create policy "sales reads"   on public.client_notes for select to authenticated
  using ((select private.my_role()) = 'sales' and private.is_my_client(client_id));
create policy "tech reads"    on public.client_notes for select to authenticated using ((select private.my_role()) = 'tech');
create policy "owner adds"    on public.client_notes for insert to authenticated with check ((select private.my_role()) = 'owner');
create policy "sales adds"    on public.client_notes for insert to authenticated
  with check ((select private.my_role()) = 'sales' and private.is_my_client(client_id));
create policy "tech adds"     on public.client_notes for insert to authenticated
  with check ((select private.my_role()) = 'tech' and private.is_my_client(client_id));
create policy "owner updates" on public.client_notes for update to authenticated
  using ((select private.my_role()) = 'owner') with check ((select private.my_role()) = 'owner');
create policy "sales updates" on public.client_notes for update to authenticated
  using ((select private.my_role()) = 'sales' and private.is_my_client(client_id))
  with check ((select private.my_role()) = 'sales' and private.is_my_client(client_id));

-- client_tech: sales can read it for their own clients, only tech and owners change it.
create policy "owner reads"   on public.client_tech for select to authenticated using ((select private.my_role()) = 'owner');
create policy "sales reads"   on public.client_tech for select to authenticated
  using ((select private.my_role()) = 'sales' and private.is_my_client(client_id));
create policy "tech reads"    on public.client_tech for select to authenticated using ((select private.my_role()) = 'tech');
create policy "owner updates" on public.client_tech for update to authenticated
  using ((select private.my_role()) = 'owner') with check ((select private.my_role()) = 'owner');
create policy "tech updates"  on public.client_tech for update to authenticated
  using ((select private.my_role()) = 'tech') with check ((select private.my_role()) = 'tech');

-- tech_notes: a tech person changes their own notes, an owner can change any.
create policy "owner reads"   on public.tech_notes for select to authenticated using ((select private.my_role()) = 'owner');
create policy "sales reads"   on public.tech_notes for select to authenticated
  using ((select private.my_role()) = 'sales' and private.is_my_client(client_id));
create policy "tech reads"    on public.tech_notes for select to authenticated using ((select private.my_role()) = 'tech');
create policy "owner adds"    on public.tech_notes for insert to authenticated with check ((select private.my_role()) = 'owner');
create policy "tech adds"     on public.tech_notes for insert to authenticated
  with check ((select private.my_role()) = 'tech' and author_id = (select auth.uid()));
create policy "owner updates" on public.tech_notes for update to authenticated
  using ((select private.my_role()) = 'owner') with check ((select private.my_role()) = 'owner');
create policy "tech updates own" on public.tech_notes for update to authenticated
  using ((select private.my_role()) = 'tech' and author_id = (select auth.uid()))
  with check ((select private.my_role()) = 'tech' and author_id = (select auth.uid()));
create policy "owner deletes" on public.tech_notes for delete to authenticated using ((select private.my_role()) = 'owner');
create policy "tech deletes own" on public.tech_notes for delete to authenticated
  using ((select private.my_role()) = 'tech' and author_id = (select auth.uid()));

-- client_money: nothing for tech. Sales set amounts on their own clients; guard_money keeps them
-- off the commission.
create policy "owner reads"   on private.client_money for select to authenticated using ((select private.my_role()) = 'owner');
create policy "sales reads"   on private.client_money for select to authenticated
  using ((select private.my_role()) = 'sales' and private.is_my_client(client_id));
create policy "owner updates" on private.client_money for update to authenticated
  using ((select private.my_role()) = 'owner') with check ((select private.my_role()) = 'owner');
create policy "sales updates" on private.client_money for update to authenticated
  using ((select private.my_role()) = 'sales' and private.is_my_client(client_id))
  with check ((select private.my_role()) = 'sales' and private.is_my_client(client_id));

-- payments: nothing for tech. Sales can record one, only an owner can correct or remove one.
create policy "owner reads"   on private.payments for select to authenticated using ((select private.my_role()) = 'owner');
create policy "sales reads"   on private.payments for select to authenticated
  using ((select private.my_role()) = 'sales' and private.is_my_client(client_id));
create policy "owner adds"    on private.payments for insert to authenticated with check ((select private.my_role()) = 'owner');
create policy "sales adds"    on private.payments for insert to authenticated
  with check ((select private.my_role()) = 'sales' and private.is_my_client(client_id) and recorded_by = (select auth.uid()));
create policy "owner updates" on private.payments for update to authenticated
  using ((select private.my_role()) = 'owner') with check ((select private.my_role()) = 'owner');
create policy "owner deletes" on private.payments for delete to authenticated using ((select private.my_role()) = 'owner');

-- activity: read only for everyone.
create policy "owner reads"   on public.activity for select to authenticated using ((select private.my_role()) = 'owner');
create policy "sales reads"   on public.activity for select to authenticated
  using ((select private.my_role()) = 'sales' and private.is_my_client(client_id));
create policy "tech reads"    on public.activity for select to authenticated
  using ((select private.my_role()) = 'tech');

-- money_activity: read only, and nothing for tech.
create policy "owner reads"   on private.money_activity for select to authenticated using ((select private.my_role()) = 'owner');
create policy "sales reads"   on private.money_activity for select to authenticated
  using ((select private.my_role()) = 'sales' and private.is_my_client(client_id));

commit;

-- Tells the API that functions and tables may have changed.
notify pgrst, 'reload schema';
