-- 003_chats_messages.sql  (run in Supabase SQL Editor after 002)

create table public.chats (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users(id) on delete cascade default auth.uid(),
  project_id          uuid not null references public.projects(id) on delete cascade,
  title               text not null default 'New chat',
  custom_instructions text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table public.messages (
  id          uuid primary key default gen_random_uuid(),
  chat_id     uuid not null references public.chats(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  role        text not null check (role in ('user','assistant')),
  content     text not null,
  sources     jsonb not null default '[]'::jsonb,
  model       text,
  status      text not null default 'complete' check (status in ('complete','stopped','error')),
  tokens_in   int,
  tokens_out  int,
  created_at  timestamptz not null default now()
);

create index chats_user_updated_idx on public.chats (user_id, updated_at desc);
create index messages_chat_created_idx on public.messages (chat_id, created_at);

alter table public.chats    enable row level security;
alter table public.messages enable row level security;

-- A chat can only be created inside a project the user owns.
create policy "own chats" on public.chats for all
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.projects p where p.id = project_id and p.user_id = auth.uid())
  );

-- A message can only be added to a chat the user owns.
create policy "own messages" on public.messages for all
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.chats c where c.id = chat_id and c.user_id = auth.uid())
  );

create policy "admin read chats"    on public.chats    for select using (public.is_admin());
create policy "admin read messages" on public.messages for select using (public.is_admin());
