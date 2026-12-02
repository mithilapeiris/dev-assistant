create extension if not exists vector;

create table public.projects (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name        text not null,
  description text,
  created_at  timestamptz not null default now()
);

create table public.documents (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  filename    text not null,
  mime_type   text,
  status      text not null default 'processing' check (status in ('processing','ready','failed')),
  created_at  timestamptz not null default now()
);

-- 768 dims: request outputDimensionality = 768 from Gemini embeddings
create table public.chunks (
  id           uuid primary key default gen_random_uuid(),
  document_id  uuid not null references public.documents(id) on delete cascade,
  project_id   uuid not null references public.projects(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade default auth.uid(),
  chunk_index  int  not null,
  content      text not null,
  page         int,
  section      text,
  embedding    vector(768),
  created_at   timestamptz not null default now()
);

create index chunks_embedding_idx  on public.chunks using hnsw (embedding vector_cosine_ops);
create index chunks_project_idx    on public.chunks (project_id);
create index documents_project_idx on public.documents (project_id);

alter table public.projects  enable row level security;
alter table public.documents enable row level security;
alter table public.chunks    enable row level security;

create policy "own projects"  on public.projects  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own documents" on public.documents for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own chunks"    on public.chunks    for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "admin read projects"  on public.projects  for select using (public.is_admin());
create policy "admin read documents" on public.documents for select using (public.is_admin());

create or replace function public.match_chunks(
  query_embedding vector(768),
  p_project_id    uuid,
  match_count     int   default 6,
  min_similarity  float default 0.0
)
returns table (
  id uuid, document_id uuid, filename text, content text,
  page int, section text, similarity float
)
language sql stable security invoker
set search_path = public, extensions
as $$
  select c.id, c.document_id, d.filename, c.content, c.page, c.section,
         1 - (c.embedding <=> query_embedding) as similarity
  from public.chunks c
  join public.documents d on d.id = c.document_id
  where c.project_id = p_project_id
    and 1 - (c.embedding <=> query_embedding) >= min_similarity
  order by c.embedding <=> query_embedding
  limit match_count;
$$;