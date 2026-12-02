-- 1. Role type
create type public.app_role as enum ('user', 'admin');

-- 2. Profiles: one row per auth user
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text,
  full_name   text,
  avatar_url  text,
  role        public.app_role not null default 'user',
  created_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- 3. Helper: is the current user an admin?
-- SECURITY DEFINER avoids infinite recursion when used inside profiles policies.
create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- 4. Auto-create a profile on signup (works for email AND github)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'user_name', new.raw_user_meta_data->>'name'),
    new.raw_user_meta_data->>'avatar_url'
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 5. Block role escalation: only admins can change a role
create or replace function public.prevent_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role
     and auth.uid() is not null
     and not public.is_admin() then
    raise exception 'Only admins can change roles';
  end if;
  return new;
end;
$$;

create trigger profiles_prevent_role_change
  before update on public.profiles
  for each row execute function public.prevent_role_change();

-- 6. RLS policies on profiles
create policy "read own profile"
  on public.profiles for select
  using (id = auth.uid());

create policy "admins read all profiles"
  on public.profiles for select
  using (public.is_admin());

create policy "update own profile"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

create policy "admins update any profile"
  on public.profiles for update
  using (public.is_admin());

-- No insert/delete policies: inserts come from the trigger, deletes cascade from auth.users.

-- 7. TEMPLATE for every future table (chats, messages, projects, documents, chunks, ...)
-- alter table public.chats enable row level security;
-- create policy "own rows"      on public.chats for all using (user_id = auth.uid()) with check (user_id = auth.uid());
-- create policy "admin read"    on public.chats for select using (public.is_admin());

-- 8. After you sign up once, make yourself admin (run manually, replace the email):
-- update public.profiles set role = 'admin' where email = 'you@example.com';