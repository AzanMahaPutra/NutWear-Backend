alter table public.users
  add column if not exists is_verified boolean not null default true;

create index if not exists idx_users_is_verified on public.users (is_verified);

create table if not exists public.email_verification_otps (
  email         varchar(100) primary key,
  user_id       uuid not null references public.users (id) on delete cascade,
  code_hash     text not null,
  expires_at    timestamptz not null,
  last_sent_at  timestamptz not null default now(),
  attempts      integer not null default 0,
  created_at    timestamptz not null default now()
);

create index if not exists idx_email_verification_otps_user_id
  on public.email_verification_otps (user_id);

alter table public.email_verification_otps enable row level security;
