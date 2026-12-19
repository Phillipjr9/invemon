import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import contract from '../server/schema-contract.json' with {type:'json'};
import { PGlite } from '@electric-sql/pglite';
const pg=new PGlite();after(()=>pg.close());
const query=(text,values=[])=>({text,values,then(resolve,reject){return pg.query(text,values).then(result=>result.rows).then(resolve,reject);}});
const sql=()=>{throw new Error('Migration runner must use query/transaction');};
sql.query=query;
let migrationTransactions=0;
sql.transaction=statements=>{migrationTransactions++;return pg.transaction(async tx=>{const results=[];for(const statement of statements)results.push((await tx.query(statement.text,statement.values)).rows);return results;});};
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test-only';
test('actual migration runner applies every numbered migration and safely reapplies',async()=>{
 await import('../scripts/migrate-neon.mjs?pass=1');
 // Existing new-format messages must survive every earlier CHECK constraint.
 await pg.query("INSERT INTO app_users(id,email,password_hash,profile) VALUES('d70444b0-f89c-4692-bd76-b1d2b9fc7d01','migration@example.invalid','unused','{}')");
 for(const type of ['admin_signup_alert','promotion_reward_pending','promotion_reward_approved','promotion_reward_rejected','withdrawal_sent','withdrawal_completed','withdrawal_failed','withdrawal_refunded'])
  await pg.query("INSERT INTO email_outbox(id,user_id,event_key,type,payload) VALUES(gen_random_uuid(),'d70444b0-f89c-4692-bd76-b1d2b9fc7d01',$1,$1,'{}')",[type]);
 // Production's older install used generated inline names, including a $150
 // referral cap. Replaying must remove them before 041 activates $250.
 await pg.exec(`UPDATE promotion_settings SET signup_enabled=false,referral_enabled=false,referral_amount_cents=15000,revision=1;
 ALTER TABLE promotion_settings ADD CONSTRAINT promotion_settings_referral_amount_cents_check CHECK(referral_amount_cents BETWEEN 1 AND 15000);
 ALTER TABLE promotion_settings ADD CONSTRAINT promotion_settings_signup_amount_cents_check CHECK(signup_amount_cents BETWEEN 1 AND 100000000);`);
 await pg.query("UPDATE incident_controls SET paused=true,revision=2 WHERE feature='withdrawals'");
 await import('../scripts/migrate-neon.mjs?pass=2');
 assert.deepEqual((await pg.query("SELECT paused,revision FROM incident_controls WHERE feature='withdrawals'")).rows[0],{paused:true,revision:2},'reapplying migrations must not silently resume an incident');
 const promotion=(await pg.query('SELECT signup_enabled,referral_enabled,signup_amount_cents,referral_amount_cents FROM promotion_settings')).rows[0];
 assert.deepEqual(promotion,{signup_enabled:true,referral_enabled:true,signup_amount_cents:100000,referral_amount_cents:25000});
 assert.equal((await pg.query("SELECT count(*)::int n FROM pg_constraint WHERE conrelid='promotion_settings'::regclass AND conname IN ('promotion_settings_signup_amount_cents_check','promotion_settings_referral_amount_cents_check')")).rows[0].n,0);
 assert.equal((await pg.query('SELECT count(*)::int n FROM email_outbox')).rows[0].n,8);
 assert.equal(migrationTransactions,2,'Each complete migration run must be one atomic transaction');
 const functionBody=(await pg.query("SELECT pg_get_functiondef('create_dealer_quote(uuid,uuid,uuid,text)'::regprocedure) AS definition")).rows[0].definition;
 assert.match(functionBody,/receiving:=div\(p_units::numeric\*p\.rate_numerator,p\.rate_denominator\)/,'reapplication must retain exact quote rounding');
 const tables=(await pg.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name")).rows.map(row=>row.table_name);
 assert.deepEqual(tables,['account_action_tokens','account_legal_acceptances','account_notification_reads','account_policy_acceptances','activity_workspaces','admin_activity_generations','admin_activity_generator_accounts','admin_activity_generator_entries','admin_adjustment_accounts','admin_balance_adjustments','admin_notification_reads','admin_notifications','admin_review_events','app_rate_limits','app_sessions','app_users','bank_instruction_versions','bank_transfer_submissions','chat_contact_events','chat_contact_settings','communication_events','communication_messages','communication_threads','customer_activity_events','customer_admin_assignments','customer_goal_events','customer_goals','customer_management_events','customer_notice_dismissals','customer_notices','dealer_admin_events','dealer_assets','dealer_inventory_accounts','dealer_pairs','dealer_quotes','dealer_trades','email_login_codes','email_outbox','email_preferences','email_worker_status','execution_dispatch_events','execution_dispatches','execution_fills','execution_order_events','execution_orders','execution_quotes','execution_settlements','fund_reservation_events','fund_reservation_states','fund_reservations','funding_events','funding_requests','google_auth_challenges','google_identities','homepage_team','homepage_team_events','incident_control_events','incident_controls','internal_market_counterparties','internal_market_offer_events','internal_market_offers','investment_portfolios','ledger_account_balances','ledger_accounts','ledger_assets','ledger_entries','ledger_journals','ledger_spendable_balances','legal_policy_bundles','paper_trading_accounts','promotion_codes','promotion_decisions','promotion_funding_accounts','promotion_referrals','promotion_reward_credits','promotion_reward_reversals','promotion_rewards','promotion_setting_events','promotion_settings','recurring_buy_events','recurring_buy_plans','security_events','signup_alert_jobs','signup_alert_state','staff_access','staff_management_events','support_messages','support_requests','withdrawal_destination_review_accesses','withdrawal_destinations','withdrawal_payout_accesses','withdrawal_payout_completions','withdrawal_payout_failures','withdrawal_payout_preparations','withdrawal_payout_records','withdrawal_payout_refunds','withdrawal_requests']);
 assert.deepEqual(tables,contract.tables,'Readiness contract must include every installed table/view');
 const currentColumns=(await pg.query("SELECT table_name||'.'||column_name AS name FROM information_schema.columns WHERE table_schema='public' ORDER BY 1")).rows.map(r=>r.name);assert.deepEqual(currentColumns,contract.columns);
 const columns=(await pg.query("SELECT column_name FROM information_schema.columns WHERE table_name='support_requests'")).rows.map(row=>row.column_name);
 assert.ok(columns.includes('revision'));assert.ok(columns.includes('updated_at'));
});
