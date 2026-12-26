-- Approval is attached to one immutable graph and one successful trial.
create table composition_versions (
 space text references spaces(id), issuer text not null, id uuid not null,
 version integer not null check(version>0), graph jsonb not null, seal text not null,
 author text not null, actor text not null, policy integer not null, trial uuid,
 state text not null check(state in ('draft','pending','published','rejected','archived')),
 reviewer text, reason text, changed_at timestamptz not null default now(),
 primary key(space,issuer,id,version),
 check(state not in ('pending','published') or trial is not null),
 check(state not in ('rejected','published') or (reviewer is not null and reviewer <> author))
);
create unique index current_composition on composition_versions(space,issuer,id)
 where state='published';
create unique index editing_composition on composition_versions(space,issuer,id)
 where state in ('draft','pending');
create table composition_runs (
 space text, issuer text, flow uuid, version integer, id uuid,
 mode text not null check(mode in ('simulate','run','stage')), member text not null, digest text not null,
 state text not null check(state in ('running','failed','done')),
 steps jsonb not null default '[]', error text, created_at timestamptz not null default now(),
 primary key(space,issuer,id),
 unique(space,issuer,flow,version,id),
 foreign key(space,issuer,flow,version) references composition_versions
);
alter table composition_versions add foreign key(space,issuer,id,version,trial)
 references composition_runs(space,issuer,flow,version,id);
create index composition_history on composition_runs(space,issuer,flow,version,created_at desc);
