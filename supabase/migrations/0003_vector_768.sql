drop index if exists public.idx_knowledge_chunks_hnsw;
drop function if exists public.match_knowledge_chunks(vector(1536), uuid, integer);

truncate table public.knowledge_chunks;
alter table public.knowledge_chunks alter column embedding type vector(768);

create index idx_knowledge_chunks_hnsw
  on public.knowledge_chunks using hnsw (embedding vector_cosine_ops);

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

grant execute on function public.match_knowledge_chunks(vector(768), uuid, integer)
  to authenticated, service_role;
