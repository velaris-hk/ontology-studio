-- One advisory draft per scoped evidence snapshot. Deployment still goes through lesson_changes.
create table optimization_briefs (
 space text not null, issuer text not null, lesson_id uuid not null, snapshot text not null,
 revision integer not null, tactic text not null check(tactic in ('check','compare','handoff')),
 source text not null check(source in ('model','local')), created_at timestamptz not null default now(),
 dismissed_by text, dismissed_at timestamptz,
 primary key(space,issuer,lesson_id,snapshot),
 foreign key(space,issuer,lesson_id,revision) references lesson_editions(space,issuer,lesson_id,revision),
 check ((dismissed_by is null)=(dismissed_at is null))
);
alter table lesson_changes add column brief text,
 add foreign key(space,issuer,lesson_id,brief) references optimization_briefs(space,issuer,lesson_id,snapshot),
 add constraint experimental_brief check(brief is null or rollout is not null);
create unique index optimization_once on lesson_changes(space,issuer,lesson_id,brief) where brief is not null;
