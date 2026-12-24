-- Keep v0.5 receipts and their proof FKs readable. New submissions are scoped to a node.
ALTER TABLE runs ADD COLUMN recovery jsonb;
ALTER TABLE receipt_supplements ADD COLUMN node text NOT NULL DEFAULT 'O09';
ALTER TABLE receipt_supplements ADD COLUMN materials jsonb;
ALTER TABLE receipt_supplements ADD COLUMN review_post text;
ALTER TABLE receipt_supplements ADD COLUMN plan jsonb;
ALTER TABLE receipt_supplements ALTER COLUMN payment DROP NOT NULL;
ALTER TABLE receipt_supplements ALTER COLUMN refund DROP NOT NULL;
ALTER TABLE receipt_supplements ALTER COLUMN paid_back DROP NOT NULL;
ALTER TABLE receipt_supplements ALTER COLUMN payment_status DROP NOT NULL;
ALTER TABLE receipt_supplements ADD CHECK (
 (plan IS NULL AND node='O09' AND paid_back IS NOT NULL AND payment IS NOT NULL AND refund IS NOT NULL AND payment_status IS NOT NULL)
 OR (plan IS NOT NULL AND materials IS NOT NULL AND review_post IS NOT NULL)
);
CREATE TABLE recalculations (
 space text NOT NULL, run_id uuid NOT NULL, rule_rev int NOT NULL, attempt int NOT NULL,
 step text NOT NULL, source_call uuid NOT NULL, triggers jsonb NOT NULL,
 result jsonb NOT NULL, previous jsonb, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(space, run_id, step, attempt),
 FOREIGN KEY(space,run_id,rule_rev) REFERENCES runs(space,id,rule_rev),
 FOREIGN KEY(space,source_call) REFERENCES rule_calls(space,id)
);
