-- Store the exact comparison used for review, never a mutable roll-up of later outcomes.
alter table lesson_changes add column impact jsonb;
create unique index approved_knowledge_base on lesson_changes(space,issuer,lesson_id,base_revision)
 where state='approved';
create index knowledge_receipt_history on receipt_supplements(space,run_id,node,created_at)
 where state in ('approved','rejected');
