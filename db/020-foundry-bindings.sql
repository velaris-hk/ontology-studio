-- Credentials and trusted endpoints stay in the operator's inventory. Helix owns the graph.
create table foundry_bindings (
  space text primary key references spaces,
  issuer text not null,
  target text not null,
  workspace_key text not null unique,
  fingerprint text not null,
  revision uuid not null unique,
  seq integer not null default 1,
  release_id uuid,
  changed_at timestamptz not null default now()
);
create table foundry_releases (
  space text not null references spaces,
  id uuid not null,
  binding uuid not null,
  generation text not null,
  version text not null,
  load text not null,
  evidence text not null,
  author text not null,
  reviewer text not null,
  note text not null,
  published_at timestamptz not null default now(),
  primary key(space,id),
  unique(space,binding,load),
  check (author <> reviewer)
);
alter table foundry_bindings add foreign key(space,release_id) references foundry_releases(space,id);
alter table runs add column foundry_release uuid, add foreign key(space,foundry_release) references foundry_releases(space,id);
