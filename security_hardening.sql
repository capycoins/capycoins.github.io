-- Capycoins server-side security migration
-- Apply before deploying the matching account.js. Re-runnable and data-preserving.
-- Currency and Daily Spin prizes are decided by this RPC, never by browser values.

begin;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles and supporting schema
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text,
  total_cents bigint not null default 0,
  clicks integer not null default 0,
  best_cps integer not null default 0,
  days jsonb not null default '{}'::jsonb,
  games jsonb not null default '{}'::jsonb,
  game_stats jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles add column if not exists username text;
alter table public.profiles add column if not exists total_cents bigint not null default 0;
alter table public.profiles add column if not exists clicks integer not null default 0;
alter table public.profiles add column if not exists best_cps integer not null default 0;
alter table public.profiles add column if not exists days jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists games jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists game_stats jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists created_at timestamptz not null default now();
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

-- Remove old profile policies before changing any column type they reference.
-- PostgreSQL blocks ALTER COLUMN TYPE while a policy expression depends on it.
do $$
declare r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'profiles'
  loop
    execute format('drop policy %I on public.profiles', r.policyname);
  end loop;
end
$$;

-- Keep clicks as INTEGER for fresh installs, matching the deployed schema.
-- Existing BIGINT columns are left untouched: changing a column type can fail
-- when RLS policies or other database objects depend on it, and is unnecessary
-- for this counter's expected range.

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass and conname = 'profiles_total_cents_nonnegative'
  ) then
    alter table public.profiles add constraint profiles_total_cents_nonnegative check (total_cents >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass and conname = 'username_format'
  ) then
    alter table public.profiles add constraint username_format
      check (username is null or username ~ '^[A-Za-z0-9_]{3,16}$');
  end if;
end
$$;

create unique index if not exists profiles_username_key
  on public.profiles (lower(username)) where username is not null;

create or replace function public._capy_set_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end
$$;
revoke all on function public._capy_set_updated_at() from public, anon, authenticated;
drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public._capy_set_updated_at();

create table if not exists public.capycoin_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  claim_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  requested jsonb not null default '{}'::jsonb,
  awarded jsonb not null default '{}'::jsonb,
  rejected jsonb not null default '{}'::jsonb,
  awarded_cents bigint not null default 0,
  primary key (user_id, claim_id)
);
create index if not exists capycoin_claims_user_created_idx
  on public.capycoin_claims (user_id, created_at desc);

create table if not exists public.capycoin_rate_buckets (
  user_id uuid not null references auth.users(id) on delete cascade,
  game text not null,
  tokens numeric not null default 0,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, game),
  constraint capycoin_rate_game check (game in ('clicker','catch','dash','stack','fisher','whack'))
);

create table if not exists public.capycoin_daily_spins (
  user_id uuid not null references auth.users(id) on delete cascade,
  spin_day date not null,
  claim_id uuid not null,
  prize_cents integer not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (user_id, spin_day),
  constraint capycoin_spin_prize check (prize_cents in (300,400,500,600,800,1000,1200,1500))
);

-- ---------------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.capycoin_claims enable row level security;
alter table public.capycoin_rate_buckets enable row level security;
alter table public.capycoin_daily_spins enable row level security;

create policy profiles_select_own on public.profiles
  for select to authenticated using (id = auth.uid());
create policy profiles_insert_own_empty on public.profiles
  for insert to authenticated
  with check (
    id = auth.uid() and total_cents = 0 and clicks = 0 and best_cps = 0
    and days = '{}'::jsonb and games = '{}'::jsonb and game_stats = '{}'::jsonb
  );
create policy profiles_update_own_username on public.profiles
  for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

revoke all on table public.profiles from anon, authenticated;
grant select, insert on table public.profiles to authenticated;
grant update (username) on table public.profiles to authenticated;

revoke all on table public.capycoin_claims from anon, authenticated;
revoke all on table public.capycoin_rate_buckets from anon, authenticated;
revoke all on table public.capycoin_daily_spins from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Snapshot helper
-- ---------------------------------------------------------------------------
create or replace function public._capy_progress_snapshot(p_uid uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'total_cents', coalesce(p.total_cents, 0),
    'clicks', coalesce(p.clicks, 0),
    'best_cps', coalesce(p.best_cps, 0),
    'days', coalesce(p.days, '{}'::jsonb),
    'games', coalesce(p.games, '{}'::jsonb),
    'game_stats', coalesce(p.game_stats, '{}'::jsonb)
  )
  from public.profiles p
  where p.id = p_uid
$$;
revoke all on function public._capy_progress_snapshot(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Strict statistics merge
--   * No client-supplied spin state is accepted.
--   * Only documented statistic fields are accepted.
--   * Per-claim increments and absolute values have hard bounds.
-- ---------------------------------------------------------------------------
create or replace function public._capy_merge_game_stats(p_old jsonb, p_delta jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_out jsonb := coalesce(p_old, '{}'::jsonb);
  v_delta jsonb := coalesce(p_delta, '{}'::jsonb);
  v_game text;
  v_key text;
  v_value jsonb;
  v_old bigint;
  v_new bigint;
  v_old_text text;
  v_text text;
  v_inv jsonb;
  v_inv_delta jsonb;
begin
  if jsonb_typeof(v_out) is distinct from 'object' then v_out := '{}'::jsonb; end if;
  if jsonb_typeof(v_delta) is distinct from 'object' then
    raise exception 'stats must be a JSON object' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_object_keys(v_delta) as k(key)
    where key not in ('stack','dash','catch','whack','fisher')
  ) then
    raise exception 'unknown or client-owned game statistic' using errcode = '22023';
  end if;

  -- Best-score-only games. Values are absolute maxima, not additive counters.
  foreach v_game in array array['stack','dash','catch'] loop
    if v_delta ? v_game then
      if jsonb_typeof(v_delta -> v_game) is distinct from 'object' then
        raise exception '% stats must be an object', v_game using errcode = '22023';
      end if;
      if exists (
        select 1 from jsonb_object_keys(v_delta -> v_game) as k(key) where key <> 'best'
      ) then
        raise exception 'invalid % statistic field', v_game using errcode = '22023';
      end if;
      if (v_delta -> v_game) ? 'best' then
        v_value := v_delta -> v_game -> 'best';
        v_text := v_value #>> '{}';
        if jsonb_typeof(v_value) is distinct from 'number'
           or v_text !~ '^(0|[1-9][0-9]{0,6})$'
           or v_text::bigint > 1000000 then
          raise exception 'invalid % best score', v_game using errcode = '22023';
        end if;
        v_old_text := v_out -> v_game ->> 'best';
        v_old := case when v_old_text ~ '^[0-9]{1,18}$' then v_old_text::bigint else 0 end;
        v_new := v_text::bigint;
        v_out := jsonb_set(v_out, array[v_game], jsonb_build_object('best', greatest(v_old, v_new)), true);
      end if;
    end if;
  end loop;

  -- Ensure parent objects exist before nested jsonb_set operations.
  if jsonb_typeof(v_out -> 'whack') is distinct from 'object' then
    v_out := jsonb_set(v_out, '{whack}', '{}'::jsonb, true);
  end if;
  if jsonb_typeof(v_out -> 'fisher') is distinct from 'object' then
    v_out := jsonb_set(v_out, '{fisher}', '{}'::jsonb, true);
  end if;

  -- Whack counters are deltas; best and streak are absolute maxima.
  if v_delta ? 'whack' then
    if jsonb_typeof(v_delta -> 'whack') is distinct from 'object' then
      raise exception 'whack stats must be an object' using errcode = '22023';
    end if;
    for v_key, v_value in select key, value from jsonb_each(v_delta -> 'whack') loop
      if v_key not in ('rounds','whacks','best','streak') then
        raise exception 'unknown whack statistic field' using errcode = '22023';
      end if;
      v_text := v_value #>> '{}';
      if jsonb_typeof(v_value) is distinct from 'number'
         or v_text !~ '^(0|[1-9][0-9]{0,8})$' then
        raise exception 'invalid whack statistic value' using errcode = '22023';
      end if;
      if (v_key = 'rounds' and v_text::bigint > 1000000)
         or (v_key = 'whacks' and v_text::bigint > 1000000)
         or (v_key = 'best' and v_text::bigint > 1000000)
         or (v_key = 'streak' and v_text::bigint > 10000) then
        raise exception 'whack statistic exceeds per-claim limit' using errcode = '22023';
      end if;
    end loop;

    foreach v_key in array array['rounds','whacks','best','streak'] loop
      v_old_text := v_out -> 'whack' ->> v_key;
      v_old := case when v_old_text ~ '^[0-9]{1,18}$' then v_old_text::bigint else 0 end;
      v_text := v_delta -> 'whack' ->> v_key;
      v_new := case when v_text ~ '^[0-9]{1,18}$' then v_text::bigint else 0 end;
      if v_key in ('rounds','whacks') then
        v_new := v_old + v_new;
      else
        v_new := greatest(v_old, v_new);
      end if;
      v_out := jsonb_set(v_out, array['whack',v_key], to_jsonb(v_new), true);
    end loop;
  end if;

  -- Fisher catches and inventory are deltas with bounded, well-formed item keys.
  if v_delta ? 'fisher' then
    if jsonb_typeof(v_delta -> 'fisher') is distinct from 'object' then
      raise exception 'fisher stats must be an object' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_object_keys(v_delta -> 'fisher') as k(key)
      where key not in ('caught','inv')
    ) then
      raise exception 'unknown fisher statistic field' using errcode = '22023';
    end if;
    if (v_delta -> 'fisher') ? 'caught' then
      v_value := v_delta -> 'fisher' -> 'caught';
      v_text := v_value #>> '{}';
      if jsonb_typeof(v_value) is distinct from 'number'
         or v_text !~ '^(0|[1-9][0-9]{0,6})$'
         or v_text::bigint > 1000000 then
        raise exception 'invalid fisher caught delta' using errcode = '22023';
      end if;
    end if;
    if (v_delta -> 'fisher') ? 'inv' then
      v_inv_delta := v_delta -> 'fisher' -> 'inv';
      if jsonb_typeof(v_inv_delta) is distinct from 'object' then
        raise exception 'fisher inventory delta must be an object' using errcode = '22023';
      end if;
      if (select count(*) from jsonb_object_keys(v_inv_delta)) > 32 then
        raise exception 'too many fisher inventory keys' using errcode = '22023';
      end if;
      for v_key, v_value in select key, value from jsonb_each(v_inv_delta) loop
        v_text := v_value #>> '{}';
        if v_key !~ '^[A-Za-z0-9_]{1,32}$'
           or jsonb_typeof(v_value) is distinct from 'number'
           or v_text !~ '^-?(0|[1-9][0-9]{0,5})$'
           or abs(v_text::bigint) > 1000000 then
          raise exception 'invalid fisher inventory delta' using errcode = '22023';
        end if;
      end loop;
    end if;

    v_old_text := v_out -> 'fisher' ->> 'caught';
    v_old := case when v_old_text ~ '^[0-9]{1,18}$' then v_old_text::bigint else 0 end;
    v_text := v_delta -> 'fisher' ->> 'caught';
    v_new := case when v_text ~ '^[0-9]{1,18}$' then v_text::bigint else 0 end;
    v_out := jsonb_set(v_out, '{fisher,caught}', to_jsonb(v_old + v_new), true);

    v_inv := case when jsonb_typeof(v_out -> 'fisher' -> 'inv') = 'object'
                  then v_out -> 'fisher' -> 'inv' else '{}'::jsonb end;
    if jsonb_typeof(v_delta -> 'fisher' -> 'inv') = 'object' then
      for v_key, v_value in select key, value from jsonb_each(v_delta -> 'fisher' -> 'inv') loop
        v_old_text := v_inv ->> v_key;
        v_old := case when v_old_text ~ '^[0-9]{1,18}$' then v_old_text::bigint else 0 end;
        v_new := greatest(0, v_old + (v_value #>> '{}')::bigint);
        if v_new > 1000000 then
          raise exception 'fisher inventory exceeds account limit' using errcode = '22023';
        elsif v_new = 0 then
          v_inv := v_inv - v_key;
        else
          v_inv := jsonb_set(v_inv, array[v_key], to_jsonb(v_new), true);
        end if;
      end loop;
    end if;
    v_out := jsonb_set(v_out, '{fisher,inv}', v_inv, true);
  end if;

  return v_out;
end
$$;
revoke all on function public._capy_merge_game_stats(jsonb, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Replace legacy RPC overloads and install the current sync endpoint.
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'secure_sync_progress'
  loop
    execute format('drop function public.secure_sync_progress(%s)', r.args);
  end loop;
end
$$;

create or replace function public.secure_sync_progress(
  p_claim_id uuid,
  p_games jsonb default '{}'::jsonb,
  p_clicks bigint default 0,
  p_best integer default 0,
  p_stats jsonb default '{}'::jsonb,
  p_tz_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_game text;
  v_value jsonb;
  v_requested bigint;
  v_award bigint;
  v_total_award bigint := 0;
  v_click_award bigint := 0;
  v_rate numeric;
  v_burst numeric;
  v_tokens numeric;
  v_updated timestamptz;
  v_available numeric;
  v_daily_used bigint;
  v_daily_remaining bigint;
  v_awarded jsonb := '{}'::jsonb;
  v_rejected jsonb := '{}'::jsonb;
  v_existing jsonb;
  v_rows integer;
  v_day text;
  v_spin_day date := (v_now at time zone 'UTC')::date;
  v_utc_day_start timestamptz := ((v_now at time zone 'UTC')::date::timestamp at time zone 'UTC');
  v_spin_random integer;
  v_spin_prize integer;
  v_spin_recorded boolean := false;
  v_merged_stats jsonb;
  v_stats jsonb := coalesce(p_stats, '{}'::jsonb);
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if p_claim_id is null then
    raise exception 'claim id is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_games, '{}'::jsonb)) is distinct from 'object'
     or octet_length(coalesce(p_games, '{}'::jsonb)::text) > 2048 then
    raise exception 'invalid or oversized games payload' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_stats, '{}'::jsonb)) is distinct from 'object'
     or octet_length(coalesce(p_stats, '{}'::jsonb)::text) > 16384 then
    raise exception 'invalid or oversized stats payload' using errcode = '22023';
  end if;
  -- Old clients sent a client-picked spin prize in p_stats.spin. Ignore that
  -- field during rollout; spin state is reconstructed only from the server row.
  v_stats := v_stats - 'spin';
  -- Validate statistics before granting any currency. The transaction is atomic.
  perform public._capy_merge_game_stats('{}'::jsonb, v_stats);

  -- p_tz_offset affects only the earnings-chart bucket. Daily limits and spins
  -- deliberately use UTC, matching Supabase/Postgres day boundaries.
  v_day := ((v_now - make_interval(mins => least(greatest(coalesce(p_tz_offset, 0), -840), 840)))
            at time zone 'UTC')::date::text;

  -- Serialize every claim for this account (not merely one game bucket).
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  insert into public.profiles (id) values (v_uid) on conflict (id) do nothing;

  -- A retry with the same claim ID returns the latest snapshot without paying again.
  if exists (
    select 1 from public.capycoin_claims
    where user_id = v_uid and claim_id = p_claim_id
  ) then
    return public._capy_progress_snapshot(v_uid);
  end if;

  select coalesce(sum(awarded_cents), 0)
    into v_daily_used
  from public.capycoin_claims
  where user_id = v_uid and created_at >= v_utc_day_start;
  v_daily_remaining := greatest(0, 50000 - v_daily_used);

  for v_game, v_value in
    select key, value from jsonb_each(coalesce(p_games, '{}'::jsonb))
  loop
    if v_game not in ('clicker','catch','dash','stack','fisher','whack','spin')
       or jsonb_typeof(v_value) is distinct from 'number'
       or (v_value #>> '{}') !~ '^[0-9]{1,7}$' then
      v_rejected := jsonb_set(v_rejected, array[v_game], v_value, true);
      continue;
    end if;

    v_requested := (v_value #>> '{}')::bigint;
    if v_requested <= 0 then continue; end if;
    v_requested := least(v_requested, 1000000);
    v_award := 0;

    if v_game = 'spin' then
      -- New clients send sentinel 1; legacy prize amounts are accepted only as a request.
      -- Every accepted request gets a server-generated prize, never the supplied amount.
      if v_requested not in (1,300,400,500,600,800,1000,1200,1500) then
        v_rejected := jsonb_set(v_rejected, array[v_game], v_value, true);
        continue;
      end if;

      -- Recover the authoritative result if a previous schema version
      -- recorded today's spin without hydrating the profile cache.
      select prize_cents into v_spin_prize
      from public.capycoin_daily_spins
      where user_id = v_uid and spin_day = v_spin_day;
      if found then
        v_requested := v_spin_prize;
        v_spin_recorded := true;
      else
        -- Rejection sampling makes all 12 wheel slices equally likely.
        loop
          v_spin_random := get_byte(uuid_send(gen_random_uuid()), 0);
          exit when v_spin_random < 252;
        end loop;
        v_spin_prize := (array[300,500,300,800,400,1200,300,600,500,1500,400,1000])[(v_spin_random % 12) + 1];
        v_requested := v_spin_prize;

        -- Require room for the full prize; never consume a spin for a partial payout.
        if v_daily_remaining >= v_spin_prize then
          insert into public.capycoin_daily_spins (user_id, spin_day, claim_id, prize_cents)
          values (v_uid, v_spin_day, p_claim_id, v_spin_prize)
          on conflict (user_id, spin_day) do nothing;
          get diagnostics v_rows = row_count;
          if v_rows = 1 then
            v_award := v_spin_prize;
            v_spin_recorded := true;
          else
            -- A concurrent/legacy insert won the uniqueness race; return its prize.
            select prize_cents into v_spin_prize
            from public.capycoin_daily_spins
            where user_id = v_uid and spin_day = v_spin_day;
            if found then
              v_requested := v_spin_prize;
              v_spin_recorded := true;
            end if;
          end if;
        end if;
      end if;
    else
      case v_game
        when 'clicker' then v_rate := 3000; v_burst := 3000;
        when 'catch'   then v_rate := 6000; v_burst := 6000;
        when 'dash'    then v_rate := 2400; v_burst := 2400;
        when 'stack'   then v_rate := 5000; v_burst := 5000;
        when 'fisher'  then v_rate := 4000; v_burst := 4000;
        when 'whack'   then v_rate := 10000; v_burst := 10000;
      end case;

      select tokens, updated_at into v_tokens, v_updated
      from public.capycoin_rate_buckets
      where user_id = v_uid and game = v_game
      for update;

      if not found then
        v_tokens := v_burst;
        v_updated := v_now;
        insert into public.capycoin_rate_buckets (user_id, game, tokens, updated_at)
        values (v_uid, v_game, v_tokens, v_now);
      end if;

      v_available := least(
        v_burst,
        v_tokens + v_rate * greatest(0, extract(epoch from (v_now - v_updated))) / 60
      );

      if v_game = 'clicker' and v_requested % 5 <> 0 then
        v_award := 0;
      else
        v_award := least(v_requested, floor(v_available)::bigint, v_daily_remaining);
        if v_game = 'clicker' then
          -- Token refill and the global cap can leave a non-multiple of 5.
          v_award := (v_award / 5) * 5;
        end if;
      end if;

      update public.capycoin_rate_buckets
      set tokens = greatest(0, v_available - v_award), updated_at = v_now
      where user_id = v_uid and game = v_game;
    end if;

    if v_award < v_requested then
      v_rejected := jsonb_set(v_rejected, array[v_game], to_jsonb(v_requested - v_award), true);
    end if;
    if v_award > 0 then
      v_awarded := jsonb_set(v_awarded, array[v_game], to_jsonb(v_award), true);
      v_total_award := v_total_award + v_award;
      v_daily_remaining := greatest(0, v_daily_remaining - v_award);
      if v_game = 'clicker' then v_click_award := v_click_award + v_award / 5; end if;

      select games -> v_game into v_existing from public.profiles where id = v_uid;
      update public.profiles
      set games = jsonb_set(
        coalesce(games, '{}'::jsonb), array[v_game],
        to_jsonb(coalesce((v_existing #>> '{}')::bigint, 0) + v_award), true
      )
      where id = v_uid;
    end if;
  end loop;

  select public._capy_merge_game_stats(game_stats, v_stats)
    into v_merged_stats
  from public.profiles where id = v_uid;

  if v_spin_recorded then
    -- Store the server-generated prize and UTC day in profile stats for the UI.
    v_merged_stats := jsonb_set(
      v_merged_stats,
      '{spin}',
      jsonb_build_object('last', v_spin_day::text, 'prize', v_spin_prize),
      true
    );
  end if;

  update public.profiles
  set total_cents = total_cents + v_total_award,
      clicks = clicks + v_click_award,
      best_cps = greatest(best_cps, least(greatest(coalesce(p_best, 0), 0), 25)),
      days = case when v_total_award > 0 then jsonb_set(
        coalesce(days, '{}'::jsonb), array[v_day],
        to_jsonb(coalesce((days ->> v_day)::bigint, 0) + v_total_award), true
      ) else days end,
      game_stats = v_merged_stats
  where id = v_uid;

  insert into public.capycoin_claims
    (user_id, claim_id, requested, awarded, rejected, awarded_cents)
  values
    (v_uid, p_claim_id, coalesce(p_games, '{}'::jsonb), v_awarded, v_rejected, v_total_award);

  return public._capy_progress_snapshot(v_uid);
end
$$;

revoke all on function public.secure_sync_progress(uuid, jsonb, bigint, integer, jsonb, integer) from public, anon;
grant execute on function public.secure_sync_progress(uuid, jsonb, bigint, integer, jsonb, integer) to authenticated;

-- Disable legacy arbitrary-increment RPC entry points.
do $$
declare r record;
begin
  for r in
    select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('add_cents', 'sync_progress')
  loop
    execute format(
      'revoke all on function %I.%I(%s) from public, anon, authenticated',
      r.nspname, r.proname, r.args
    );
  end loop;
end
$$;

notify pgrst, 'reload schema';
commit;