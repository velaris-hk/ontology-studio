-- Stable references are local to the authenticated company and workspace.
-- The body of a submission is immutable. Only its independent decision changes.
create table studio_terms (
  space text not null references spaces(id),
  issuer text not null,
  id uuid not null,
  target text not null,
  base integer not null check(base >= 0),
  stamp text not null,
  policy integer not null,
  wording jsonb not null,
  author text not null,
  state text not null default 'pending' check(state in ('pending','published','returned','withdrawn')),
  decided_by text,
  note text not null default '',
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  primary key (space,issuer,id),
  check((state='pending')=(decided_at is null)),
  check((state='pending')=(decided_by is null)),
  check(state not in ('published','returned') or author<>decided_by),
  check(state<>'withdrawn' or author=decided_by)
);
create unique index studio_terms_pending on studio_terms(space,issuer,target) where state='pending';
create unique index studio_terms_edition on studio_terms(space,issuer,target,base) where state='published';
create index studio_terms_recent on studio_terms(space,issuer,target,created_at desc);
