-- P6 companion schema on Restaurant SaaS.
create extension if not exists pgcrypto;
alter table public.anaira_crm_connections
  add column if not exists connection_version bigint not null default 1,
  add column if not exists last_event_at timestamptz,
  add column if not exists last_event_status text,
  add column if not exists revoked_at timestamptz;

create table if not exists public.anaira_crm_event_contracts (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  event_id text not null,
  event_type text not null,
  payload_version text not null default '1.0',
  idempotency_key text not null,
  source text not null,
  destination text not null,
  entity_id text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check(status in ('pending','processing','sent','failed','dead_letter')),
  attempts integer not null default 0,
  next_retry_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique(restaurant_id,event_id),
  unique(restaurant_id,idempotency_key)
);
create index if not exists anaira_p6_crm_events_due on public.anaira_crm_event_contracts(status,next_retry_at,created_at);
alter table public.anaira_crm_event_contracts enable row level security;
drop policy if exists anaira_p6_crm_events_access on public.anaira_crm_event_contracts;
create policy anaira_p6_crm_events_access on public.anaira_crm_event_contracts for all to authenticated using(public.can_manage_restaurant(restaurant_id)) with check(public.can_manage_restaurant(restaurant_id));
