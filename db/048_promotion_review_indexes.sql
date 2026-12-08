-- Support read-only referral review metrics. They do not affect eligibility.
CREATE INDEX IF NOT EXISTS promotion_rewards_funding_review ON promotion_rewards(funding_id) WHERE funding_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS promotion_referrals_referrer_review ON promotion_referrals(referrer_id);
