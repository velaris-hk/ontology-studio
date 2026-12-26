-- Immutable publisher artifacts are shared only via the operator trust inventory.
create table market_releases (
  publisher text not null, product text not null, version text not null,
  kind text not null, stage text not null, digest text not null unique,
  envelope jsonb not null, published_at timestamptz not null default now(),
  primary key(publisher,product,version)
);
create table market_orders (
  space text references spaces(id), issuer text not null, id uuid not null,
  family text not null, digest text not null, previous text, binding text not null,
  policy integer not null, author text not null, actor text not null, reviewer text, reason text,
  state text not null check(state in ('pending','installed','withdrawn','rejected')),
  created_at timestamptz not null default now(), decided_at timestamptz,
  primary key(space,issuer,id),
  check(state not in ('installed','rejected') or reviewer is not null and reviewer<>author)
);
create unique index market_request on market_orders(space,issuer,family) where state='pending';
create unique index market_install on market_orders(space,issuer,digest) where state='installed';
alter table composition_versions add column planning jsonb;
alter table composition_versions add column request_hash text;
