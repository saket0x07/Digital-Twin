alter table public.profiles
  add column if not exists onboarding_completed boolean not null default false,
  add column if not exists onboarding_completed_at timestamptz,
  add column if not exists headline text not null default '',
  add column if not exists company text not null default '',
  add column if not exists location text not null default '',
  add column if not exists bio text not null default '',
  add column if not exists github_url text not null default '',
  add column if not exists portfolio_url text not null default '';

create index if not exists idx_profiles_onboarding
  on public.profiles(id, onboarding_completed);
