create table if not exists public.citizens (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  full_name text not null check (char_length(btrim(full_name)) between 1 and 200),
  phone text check (phone is null or char_length(phone) between 5 and 32),
  email text check (email is null or char_length(email) between 3 and 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint citizens_contact_required check (phone is not null or email is not null)
);

create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(btrim(name)) between 1 and 120),
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.complaints (
  id uuid primary key default gen_random_uuid(),
  reference_number text not null unique
    check (reference_number ~ '^[A-Z0-9-]{12,32}$'),
  citizen_id uuid references public.citizens (id) on delete set null,
  category text not null check (char_length(btrim(category)) between 1 and 120),
  description text not null check (char_length(btrim(description)) between 1 and 10000),
  location text not null check (char_length(btrim(location)) between 1 and 500),
  attachment_path text,
  status text not null default 'submitted'
    check (status in ('submitted', 'acknowledged', 'in_progress', 'awaiting_info', 'resolved', 'closed')),
  department_id uuid references public.departments (id) on delete set null,
  ai_recommended_department_id uuid references public.departments (id) on delete set null,
  classification_status text not null default 'pending'
    check (classification_status in ('pending', 'succeeded', 'low_confidence', 'failed', 'manual_review')),
  classification_confidence numeric(4, 3)
    check (classification_confidence is null or classification_confidence between 0 and 1),
  classification_explanation text
    check (classification_explanation is null or char_length(classification_explanation) <= 2000),
  classified_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint complaints_resolution_status check (
    (status in ('resolved', 'closed') and resolved_at is not null)
    or (status not in ('resolved', 'closed') and resolved_at is null)
  )
);

create table if not exists public.staff_users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users (id) on delete cascade,
  role text not null check (role in ('staff', 'management')),
  department_id uuid references public.departments (id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_users_department_by_role check (role <> 'staff' or department_id is not null)
);

alter table public.staff_users
  add column if not exists can_reassign_complaints boolean not null default false;

create table if not exists public.complaint_notes (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.complaints (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  note text not null check (char_length(btrim(note)) between 1 and 5000),
  created_at timestamptz not null default now()
);

create table if not exists public.complaint_status_history (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.complaints (id) on delete cascade,
  old_status text,
  new_status text not null
    check (new_status in ('submitted', 'acknowledged', 'in_progress', 'awaiting_info', 'resolved', 'closed')),
  old_department_id uuid references public.departments (id) on delete set null,
  new_department_id uuid references public.departments (id) on delete set null,
  public_update text check (public_update is null or char_length(public_update) <= 2000),
  changed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.service_knowledge_base (
  id uuid primary key default gen_random_uuid(),
  department_id uuid references public.departments (id) on delete set null,
  question text not null check (char_length(btrim(question)) between 1 and 1000),
  answer text not null check (char_length(btrim(answer)) between 1 and 5000),
  source_title text not null check (char_length(btrim(source_title)) between 1 and 300),
  source_url text not null check (source_url ~ '^https://'),
  verified_at timestamptz,
  verified_by uuid references auth.users (id) on delete set null,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint published_knowledge_is_verified check (not is_published or verified_at is not null)
);

create table if not exists public.complaint_submission_rate_limits (
  identifier_hash text primary key
    check (identifier_hash ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz not null default now(),
  request_count integer not null default 1 check (request_count > 0),
  last_seen_at timestamptz not null default now()
);

create index if not exists complaints_citizen_created_idx
  on public.complaints (citizen_id, created_at desc);
create index if not exists complaints_department_status_created_idx
  on public.complaints (department_id, status, created_at desc);
create index if not exists complaints_category_created_idx
  on public.complaints (category, created_at desc);
create index if not exists complaint_notes_complaint_created_idx
  on public.complaint_notes (complaint_id, created_at desc);
create index if not exists complaint_status_history_complaint_created_idx
  on public.complaint_status_history (complaint_id, created_at);
create index if not exists knowledge_base_published_department_idx
  on public.service_knowledge_base (department_id)
  where is_published and verified_at is not null;
create index if not exists complaint_submission_rate_limits_last_seen_idx
  on public.complaint_submission_rate_limits (last_seen_at);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.current_citizen_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.citizens as c
  where c.auth_user_id = (select auth.uid())
  limit 1
$$;

create or replace function public.current_staff_department_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.department_id
  from public.staff_users as s
  where s.auth_user_id = (select auth.uid())
    and s.role = 'staff'
    and s.is_active
  limit 1
$$;

create or replace function public.is_management_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_users as s
    where s.auth_user_id = (select auth.uid())
      and s.role = 'management'
      and s.is_active
  )
$$;

create or replace function public.current_staff_can_reassign()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_users as s
    where s.auth_user_id = (select auth.uid())
      and s.role = 'staff'
      and s.is_active
      and s.can_reassign_complaints
  )
$$;

create or replace function public.record_complaint_status_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.complaint_status_history (
    complaint_id,
    old_status,
    new_status,
    old_department_id,
    new_department_id,
    changed_by
  )
  values (
    new.id,
    case when tg_op = 'INSERT' then null else old.status end,
    new.status,
    case when tg_op = 'INSERT' then null else old.department_id end,
    new.department_id,
    (select auth.uid())
  );
  return new;
end;
$$;

create or replace function public.set_complaint_resolution_timestamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('resolved', 'closed') then
    new.resolved_at := coalesce(old.resolved_at, now());
  else
    new.resolved_at := null;
  end if;
  return new;
end;
$$;

create or replace function public.consume_complaint_submission_rate_limit(
  p_identifier_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request_count integer;
begin
  if p_identifier_hash is null or p_identifier_hash !~ '^[a-f0-9]{64}$' then
    return false;
  end if;

  delete from public.complaint_submission_rate_limits
  where last_seen_at < now() - interval '2 days';

  insert into public.complaint_submission_rate_limits as current_limit (
    identifier_hash,
    window_started_at,
    request_count,
    last_seen_at
  )
  values (p_identifier_hash, now(), 1, now())
  on conflict (identifier_hash) do update
  set
    window_started_at = case
      when current_limit.window_started_at <= now() - interval '10 minutes' then now()
      else current_limit.window_started_at
    end,
    request_count = case
      when current_limit.window_started_at <= now() - interval '10 minutes' then 1
      else current_limit.request_count + 1
    end,
    last_seen_at = now()
  returning current_limit.request_count into v_request_count;

  return v_request_count <= 5;
end;
$$;

create or replace function public.create_complaint_submission(
  p_reference_number text,
  p_full_name text,
  p_phone text,
  p_email text,
  p_category text,
  p_description text,
  p_location text,
  p_attachment_path text
)
returns table (complaint_id uuid, reference_number text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_citizen_id uuid;
  v_complaint_id uuid;
begin
  insert into public.citizens (full_name, phone, email)
  values (p_full_name, nullif(p_phone, ''), nullif(p_email, ''))
  returning id into v_citizen_id;

  insert into public.complaints (
    reference_number,
    citizen_id,
    category,
    description,
    location,
    attachment_path,
    status
  )
  values (
    p_reference_number,
    v_citizen_id,
    p_category,
    p_description,
    p_location,
    p_attachment_path,
    'submitted'
  )
  returning id into v_complaint_id;

  return query
  select v_complaint_id, p_reference_number;
end;
$$;

create or replace function public.track_complaint(
  p_reference_number text
)
returns table (
  reference_number text,
  category text,
  location text,
  status text,
  created_at timestamptz,
  updated_at timestamptz,
  history jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    c.reference_number,
    c.category,
    c.location,
    c.status,
    c.created_at,
    c.updated_at,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'status', h.new_status,
          'public_update', h.public_update,
          'created_at', h.created_at
        )
        order by h.created_at
      ) filter (where h.id is not null),
      '[]'::jsonb
    ) as history
  from public.complaints as c
  left join public.complaint_status_history as h on h.complaint_id = c.id
  where c.reference_number = p_reference_number
  group by c.id;
$$;

drop trigger if exists citizens_set_updated_at on public.citizens;
create trigger citizens_set_updated_at
  before update on public.citizens
  for each row execute function public.set_updated_at();

drop trigger if exists departments_set_updated_at on public.departments;
create trigger departments_set_updated_at
  before update on public.departments
  for each row execute function public.set_updated_at();

drop trigger if exists complaints_set_updated_at on public.complaints;
create trigger complaints_set_updated_at
  before update on public.complaints
  for each row execute function public.set_updated_at();

drop trigger if exists complaints_set_resolution_timestamp on public.complaints;
create trigger complaints_set_resolution_timestamp
  before update of status on public.complaints
  for each row execute function public.set_complaint_resolution_timestamp();

drop trigger if exists staff_users_set_updated_at on public.staff_users;
create trigger staff_users_set_updated_at
  before update on public.staff_users
  for each row execute function public.set_updated_at();

drop trigger if exists service_knowledge_base_set_updated_at on public.service_knowledge_base;
create trigger service_knowledge_base_set_updated_at
  before update on public.service_knowledge_base
  for each row execute function public.set_updated_at();

drop trigger if exists complaints_record_status_history on public.complaints;
drop trigger if exists complaints_insert_status_history on public.complaints;
create trigger complaints_insert_status_history
  after insert on public.complaints
  for each row execute function public.record_complaint_status_history();

drop trigger if exists complaints_update_status_history on public.complaints;
create trigger complaints_update_status_history
  after update of status, department_id on public.complaints
  for each row
  when (
    old.status is distinct from new.status
    or old.department_id is distinct from new.department_id
  )
  execute function public.record_complaint_status_history();

alter table public.citizens enable row level security;
alter table public.departments enable row level security;
alter table public.complaints enable row level security;
alter table public.staff_users enable row level security;
alter table public.complaint_notes enable row level security;
alter table public.complaint_status_history enable row level security;
alter table public.service_knowledge_base enable row level security;
alter table public.complaint_submission_rate_limits enable row level security;

drop policy if exists citizens_select_own_or_assigned on public.citizens;
create policy citizens_select_own_or_assigned
  on public.citizens for select to authenticated
  using (
    auth_user_id = (select auth.uid())
    or exists (
      select 1
      from public.complaints as c
      where c.citizen_id = citizens.id
        and c.department_id = (select public.current_staff_department_id())
    )
  );

drop policy if exists departments_select_active on public.departments;
create policy departments_select_active
  on public.departments for select to anon, authenticated
  using (is_active);

drop policy if exists complaints_select_authorized on public.complaints;
create policy complaints_select_authorized
  on public.complaints for select to authenticated
  using (
    citizen_id = (select public.current_citizen_id())
    or department_id = (select public.current_staff_department_id())
    or (select public.is_management_user())
  );

drop policy if exists complaints_staff_update_status on public.complaints;
create policy complaints_staff_update_status
  on public.complaints for update to authenticated
  using (department_id = (select public.current_staff_department_id()))
  with check (department_id = (select public.current_staff_department_id()));

drop policy if exists complaints_authorized_staff_reassign on public.complaints;
create policy complaints_authorized_staff_reassign
  on public.complaints for update to authenticated
  using (
    (select public.current_staff_can_reassign())
    and department_id = (select public.current_staff_department_id())
  )
  with check ((select public.current_staff_can_reassign()));

drop policy if exists staff_users_select_self_or_management on public.staff_users;
create policy staff_users_select_self_or_management
  on public.staff_users for select to authenticated
  using (
    auth_user_id = (select auth.uid())
    or (select public.is_management_user())
  );

drop policy if exists complaint_notes_select_department_staff on public.complaint_notes;
create policy complaint_notes_select_department_staff
  on public.complaint_notes for select to authenticated
  using (
    exists (
      select 1
      from public.complaints as c
      where c.id = complaint_notes.complaint_id
        and c.department_id = (select public.current_staff_department_id())
    )
  );

drop policy if exists complaint_notes_insert_department_staff on public.complaint_notes;
create policy complaint_notes_insert_department_staff
  on public.complaint_notes for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (
      select 1
      from public.complaints as c
      where c.id = complaint_notes.complaint_id
        and c.department_id = (select public.current_staff_department_id())
    )
  );

drop policy if exists complaint_status_history_select_authorized on public.complaint_status_history;
create policy complaint_status_history_select_authorized
  on public.complaint_status_history for select to authenticated
  using (
    (select public.is_management_user())
    or exists (
      select 1
      from public.complaints as c
      where c.id = complaint_status_history.complaint_id
        and (
          c.citizen_id = (select public.current_citizen_id())
          or c.department_id = (select public.current_staff_department_id())
        )
    )
  );

drop policy if exists knowledge_base_select_verified_published on public.service_knowledge_base;
create policy knowledge_base_select_verified_published
  on public.service_knowledge_base for select to anon, authenticated
  using (is_published and verified_at is not null);

revoke all on public.citizens, public.departments, public.complaints,
  public.staff_users, public.complaint_notes, public.complaint_status_history,
  public.service_knowledge_base, public.complaint_submission_rate_limits
  from public, anon, authenticated;

grant select on public.departments, public.service_knowledge_base to anon, authenticated;
grant select on public.citizens, public.complaints, public.staff_users,
  public.complaint_notes, public.complaint_status_history to authenticated;
grant insert on public.complaint_notes to authenticated;
grant update (status) on public.complaints to authenticated;
grant update (status, department_id) on public.complaints to authenticated;

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.current_citizen_id() from public, anon;
revoke all on function public.current_staff_department_id() from public, anon;
revoke all on function public.is_management_user() from public, anon;
revoke all on function public.current_staff_can_reassign() from public, anon;
revoke all on function public.record_complaint_status_history() from public, anon, authenticated;
revoke all on function public.set_complaint_resolution_timestamp() from public, anon, authenticated;
revoke all on function public.consume_complaint_submission_rate_limit(text) from public, anon, authenticated;
revoke all on function public.create_complaint_submission(text, text, text, text, text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.track_complaint(text) from public, anon, authenticated;
grant execute on function public.consume_complaint_submission_rate_limit(text) to service_role;
grant execute on function public.create_complaint_submission(text, text, text, text, text, text, text, text)
  to service_role;
grant execute on function public.track_complaint(text) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'complaint-attachments',
  'complaint-attachments',
  false,
  2097152,
  array['application/pdf', 'image/jpeg', 'image/png']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = 2097152,
  allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png'];
grant execute on function public.current_citizen_id() to authenticated;
grant execute on function public.current_staff_department_id() to authenticated;
grant execute on function public.is_management_user() to authenticated;
grant execute on function public.current_staff_can_reassign() to authenticated;
