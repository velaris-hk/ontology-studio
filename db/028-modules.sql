-- The graph, evidence and release history remain in the existing catalog.
create table module_pipelines (
  space text primary key references spaces(id),
  issuer text not null,
  revision integer not null check(revision > 0),
  pins jsonb not null,
  actor text not null
);
create table solution_installs (
  space text references spaces(id),
  issuer text not null,
  id uuid not null default gen_random_uuid(),
  policy integer not null,
  author text not null,
  actor text not null,
  revision integer not null,
  fingerprint text not null,
  state text not null check(state in ('preview','pending','installed','withdrawn','rejected')),
  body jsonb not null,
  reviewer text,
  reason text,
  changed_at timestamptz not null default now(),
  primary key(space,id),
  check(state <> 'installed' or (reviewer is not null and reviewer <> author))
);
create unique index one_setup on solution_installs(space)
  where state in ('preview','pending','installed');
