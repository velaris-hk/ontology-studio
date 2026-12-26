alter table composition_versions add column health jsonb;
-- A worker recovery keeps its execution key. Only an explicit retry of a failed run gets a new one.
alter table flow_tasks add column execution uuid;
update flow_tasks set execution=id where kind='run';
create index flow_observations on composition_runs(space,issuer,flow,version,created_at desc)
where mode='run' and state in ('done','failed');
