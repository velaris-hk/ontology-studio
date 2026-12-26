-- A run pins a revision. Retain that wording when a new edition is approved.
create table lesson_editions (
 space text not null, issuer text not null, lesson_id uuid not null, revision int not null,
 edition int not null check(edition>0), guidance text not null, author text not null,
 reviewer text not null, note text not null, published_at timestamptz not null,
 valid_until timestamptz not null,
 primary key(space,issuer,lesson_id,revision), unique(space,issuer,lesson_id,edition),
 foreign key(space,issuer,lesson_id) references enterprise_lessons(space,issuer,id),
 check(author<>reviewer)
);
insert into lesson_editions
 select space,issuer,id,revision,1,guidance,author,reviewer,note,reviewed_at,valid_until
 from enterprise_lessons where state='published';

-- Existing bindings are references only. Only a deliberate response counts as a decision.
create table lesson_feedback (
 space text not null, issuer text not null, run_id uuid not null, lesson_id uuid not null,
 actor text not null, adopted boolean not null, reason text not null, decided_at timestamptz not null default now(),
 primary key(space,issuer,run_id,lesson_id),
 foreign key(space,issuer,run_id,lesson_id) references run_lessons
);
create index knowledge_use_by_lesson on run_lessons(space,issuer,lesson_id,revision,applied_at);

create table lesson_changes (
 space text not null, issuer text not null, id uuid not null, lesson_id uuid not null,
 base_revision integer not null, policy integer not null, finding text not null,
 snapshot text not null, guidance text not null, rationale text not null,
 author text not null, submitted_at timestamptz not null default now(),
 state text not null default 'pending' check(state in ('pending','approved','rejected','cancelled')),
 reviewer text, note text, decided_at timestamptz,
 primary key(space,issuer,id),
 foreign key(space,issuer,lesson_id,base_revision) references lesson_editions(space,issuer,lesson_id,revision),
 check(state='pending' or (reviewer is not null and note is not null and decided_at is not null)),
 check(state<>'approved' or reviewer<>author)
);
create unique index one_open_lesson_change on lesson_changes(space,issuer,lesson_id) where state='pending';
