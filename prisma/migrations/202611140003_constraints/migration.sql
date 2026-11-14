ALTER TABLE accounts ADD CONSTRAINT accounts_nonnegative CHECK (coins >= 0 AND xp >= 0 AND mmr >= 0);
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_metric_valid CHECK (metric IN ('coins','xp','mmr'));
ALTER TABLE challenges ADD CONSTRAINT challenge_valid_values CHECK (reward >= 0 AND mode IN ('QUIZ','CODE') AND period IN ('DAILY','WEEKLY'));
ALTER TABLE challenge_attempts ADD CONSTRAINT attempt_nonnegative CHECK (count >= 0 AND hints_used >= 0);
ALTER TABLE reward_grants ADD CONSTRAINT grant_nonnegative CHECK (points >= 0);
ALTER TABLE domain_records ADD CONSTRAINT record_object CHECK (jsonb_typeof(data) = 'object');
