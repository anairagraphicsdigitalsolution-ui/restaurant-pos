-- Phone + username login support. Additive only; existing email accounts remain valid.
alter table public.profiles add column if not exists phone text;
alter table public.profiles add column if not exists display_name text;
alter table public.profiles add column if not exists username text;
create unique index if not exists ux_profiles_phone_e164
  on public.profiles (phone) where phone is not null and btrim(phone) <> '';
create unique index if not exists ux_profiles_username_lower
  on public.profiles (lower(username)) where username is not null and btrim(username) <> '';
comment on column public.profiles.phone is 'Verified E.164 phone number used for Supabase phone/password authentication.';
comment on column public.profiles.username is 'Unique login alias; password is stored only in Supabase Auth.';
