create table configuration_plans (
  space text not null references spaces,
  id uuid not null,
  revision integer not null default 1 check (revision > 0),
  stage text not null check (stage in ('clarifying','draft','pending','rejected','approved','published')),
  author text not null,
  reviewer text,
  review_note text,
  reviewed_at timestamptz,
  body jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  changed_at timestamptz not null default clock_timestamp(),
  primary key(space,id),
  check (reviewer is null or reviewer <> author),
  check ((stage in ('approved','rejected','published'))=(reviewer is not null and review_note is not null and reviewed_at is not null))
);
create index configuration_history on configuration_plans (space,changed_at desc);
