ALTER TABLE runs DROP CONSTRAINT runs_state_check;
ALTER TABLE runs ADD CHECK (state IN ('running','waiting','accepted','manual','need','blocked','error','stopped'));
ALTER TABLE runs ADD COLUMN pending jsonb;
CREATE UNIQUE INDEX one_open_order ON runs(space,scenario) WHERE state IN ('running','waiting');
ALTER TABLE runs ADD CONSTRAINT needs_review CHECK(state<>'waiting' OR (case_id IS NOT NULL AND pending IS NOT NULL));