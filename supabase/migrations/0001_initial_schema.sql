create extension if not exists vector;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  networking_goals text default '',
  target_personas text[] default '{}',
  autopilot_consent_at timestamptz,
  autopilot_daily_cap integer not null default 12 check (autopilot_daily_cap between 1 and 15),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  source_type text not null check (source_type in ('resume_pdf', 'resume_docx', 'github', 'portfolio')),
  source_url text,
  storage_path text,
  raw_markdown text not null default '',
  bio_summary_json jsonb not null default '{}'::jsonb,
  status text not null default 'ready' check (status in ('pending', 'ready', 'failed')),
  created_at timestamptz not null default now()
);

create table if not exists public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  source_id uuid not null references public.knowledge_sources(id) on delete cascade,
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  embedding vector(768) not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_knowledge_chunks_user on public.knowledge_chunks(user_id);
create index if not exists idx_knowledge_chunks_hnsw
  on public.knowledge_chunks using hnsw (embedding vector_cosine_ops);

create table if not exists public.voice_fingerprints (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('x', 'linkedin', 'global')),
  sample_posts text[] not null default '{}',
  style_ruleset jsonb not null default '{}'::jsonb,
  banned_phrases text[] not null default array['delve', 'game-changer', 'tapestry', 'testament'],
  updated_at timestamptz not null default now(),
  unique (user_id, platform)
);

create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('x', 'linkedin')),
  item_id text not null,
  item_url text not null,
  is_dm boolean not null default false,
  relevance_score integer not null check (relevance_score between 1 and 10),
  mode text not null check (mode in ('copilot', 'autopilot')),
  status text not null check (status in ('queued', 'approved', 'edited_and_approved', 'auto_posted', 'dismissed')),
  draft_text text not null,
  final_text text,
  search_used boolean not null default false,
  vision_used boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_activity_logs_user_created
  on public.activity_logs(user_id, created_at desc);

create table if not exists public.remote_selector_configs (
  platform text primary key check (platform in ('x', 'linkedin')),
  version integer not null default 1,
  selectors jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create or replace function public.match_knowledge_chunks(
  query_embedding vector(768),
  match_user_id uuid,
  match_count integer default 5
)
returns table (
  id uuid,
  source_id uuid,
  content text,
  metadata jsonb,
  similarity float
)
language sql stable
as $$
  select
    kc.id,
    kc.source_id,
    kc.content,
    kc.metadata,
    1 - (kc.embedding <=> query_embedding) as similarity
  from public.knowledge_chunks kc
  where kc.user_id = match_user_id
  order by kc.embedding <=> query_embedding
  limit match_count;
$$;

alter table public.profiles enable row level security;
alter table public.knowledge_sources enable row level security;
alter table public.knowledge_chunks enable row level security;
alter table public.voice_fingerprints enable row level security;
alter table public.activity_logs enable row level security;
alter table public.remote_selector_configs enable row level security;

create policy "profiles_self" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

create policy "knowledge_sources_self" on public.knowledge_sources
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "knowledge_chunks_self" on public.knowledge_chunks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "voice_fingerprints_self" on public.voice_fingerprints
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "activity_logs_self" on public.activity_logs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "selector_configs_read" on public.remote_selector_configs
  for select using (true);

grant usage on schema public to anon, authenticated, service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant select, insert, update, delete on
  public.profiles,
  public.knowledge_sources,
  public.knowledge_chunks,
  public.voice_fingerprints,
  public.activity_logs
to authenticated;
grant select on public.remote_selector_configs to anon, authenticated;
grant execute on function public.match_knowledge_chunks(vector(768), uuid, integer)
  to authenticated, service_role;
