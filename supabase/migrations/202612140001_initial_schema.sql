-- InsightLab multi-user metadata and private dataset object storage.
create table if not exists public.datasets (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  format text not null,
  rows bigint not null check (rows >= 0),
  columns integer not null check (columns >= 0),
  size_bytes bigint not null check (size_bytes > 0),
  object_path text not null unique,
  analysis jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists datasets_user_created_idx
  on public.datasets (user_id, created_at desc);

alter table public.datasets enable row level security;

create policy "Users can read their own datasets"
  on public.datasets for select
  using (auth.uid() = user_id);

create policy "Users can create their own datasets"
  on public.datasets for insert
  with check (auth.uid() = user_id);

create policy "Users can delete their own datasets"
  on public.datasets for delete
  using (auth.uid() = user_id);

insert into storage.buckets (id, name, public, file_size_limit)
values ('insightlab-datasets', 'insightlab-datasets', false, 52428800)
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit;

create policy "Users can upload their own dataset objects"
  on storage.objects for insert
  with check (
    bucket_id = 'insightlab-datasets'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Users can read their own dataset objects"
  on storage.objects for select
  using (
    bucket_id = 'insightlab-datasets'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Users can delete their own dataset objects"
  on storage.objects for delete
  using (
    bucket_id = 'insightlab-datasets'
    and (storage.foldername(name))[1] = auth.uid()::text
  );