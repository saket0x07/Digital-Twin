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
