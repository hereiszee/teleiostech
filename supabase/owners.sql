-- Teleios Tech CRM: the first owners. Run this once, after crm.sql.
--
-- 1. Create the logins first (Authentication, Users, Add user).
-- 2. Put the real addresses between the square brackets, in the Supabase editor only. This file
--    is published with the website, so do not save real addresses into it.
-- 3. Run it. The table that appears should say "owner" beside each of them.
--
-- It only works while there is no owner. After that, owners give people access on the team screen.

do $$
declare
  owners text[] := array[
    'founder-one@example.com',
    'founder-two@example.com',
    'founder-three@example.com'
  ];
  missing text;
begin
  select array_agg(lower(btrim(o))) into owners from unnest(owners) o;
  if exists (select 1 from unnest(owners) o where o ~ '@example\.(com|org|net)$' or o ~ '^founder-(one|two|three)@') then
    raise exception 'Nothing changed. Replace every placeholder address with a real one first.';
  end if;
  if exists (select 1 from public.profiles where role = 'owner' and active) then
    raise exception 'Nothing changed. There is already an owner, who can add others on the team screen.';
  end if;
  select string_agg(o, ', ') into missing from unnest(owners) o
  where not exists (select 1 from public.profiles where lower(email) = o);
  if missing is not null then
    raise exception 'Nothing changed. There is no login for %.', missing;
  end if;
  update public.profiles set role = 'owner', active = true
  where lower(email) = any (owners)
    and not exists (select 1 from public.profiles where role = 'owner' and active);
end $$;

select email, full_name, role, active from public.profiles order by created_at;
