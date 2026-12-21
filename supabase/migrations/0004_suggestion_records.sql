alter table public.activity_logs
  add column if not exists author_name text,
  add column if not exists author_handle text,
  add column if not exists post_text text,
  add column if not exists summary_bullets jsonb,
  add column if not exists updated_at timestamptz not null default now();

delete from public.activity_logs a
using public.activity_logs b
where a.ctid < b.ctid
  and a.user_id = b.user_id
  and a.platform = b.platform
  and a.item_id = b.item_id;

alter table public.activity_logs
  drop constraint if exists activity_logs_status_check;

alter table public.activity_logs
  add constraint activity_logs_status_check
  check (status in ('queued', 'suggested', 'approved', 'edited_and_approved', 'auto_posted', 'dismissed'));

create unique index if not exists idx_activity_logs_unique_item
  on public.activity_logs(user_id, platform, item_id);

create index if not exists idx_activity_logs_user_updated
  on public.activity_logs(user_id, updated_at desc);
