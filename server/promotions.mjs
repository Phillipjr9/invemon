import {HttpError} from './core.mjs';
import {requireAdmin} from './admin-roles.mjs';
import {attemptUserNotifications} from './notifications.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Accept decimal strings only, avoiding floating-point rounding or exponent notation.
function amountCents(value,max,label){
 if(typeof value!=='string'||!/^\d{1,7}(?:\.\d{1,2})?$/.test(value))throw new HttpError(400,`Enter a valid ${label} amount with at most two decimal places.`);
 const [whole,fraction='']=value.split('.');const cents=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
 if(cents<1n||cents>BigInt(max))throw new HttpError(400,`${label} amount is outside the allowed range.`);
 return cents.toString();
}
export function referralCode(value){
 if(value===undefined||value===null||value==='')return null;
 if(typeof value!=='string'||!uuid.test(value.trim()))throw new HttpError(400,'Enter a valid referral code or leave the field blank.');
 return value.trim().toLowerCase();
}
export function promotionRegistration(sql,userId,input){
 const code=referralCode(input.referralCode);
 return sql`SELECT promotion_register(${userId}::uuid,${code}::uuid)`;
}
export async function promotionOverview(sql,user){
 const [settings]=await sql`SELECT signup_enabled,referral_enabled,signup_amount_cents::text AS signup_amount_cents,referral_amount_cents::text AS referral_amount_cents FROM promotion_settings WHERE singleton=true`;
 const [code]=await sql`SELECT code FROM promotion_codes WHERE user_id=${user.id}`;
 const rewards=await sql`SELECT r.id,r.kind,r.amount_cents::text AS amount_cents,r.created_at,coalesce(d.decision,'pending') AS status,
  (c.reward_id IS NOT NULL) AS credited,
(v.reward_id IS NOT NULL OR d.decision='rejected') AS reversed,
(d.reward_id IS NULL AND c.reward_id IS NOT NULL AND v.reward_id IS NULL) AS locked
  FROM promotion_rewards r LEFT JOIN promotion_decisions d ON d.reward_id=r.id
  LEFT JOIN promotion_reward_credits c ON c.reward_id=r.id
  LEFT JOIN promotion_reward_reversals v ON v.reward_id=r.id WHERE r.user_id=${user.id} ORDER BY r.created_at DESC,r.id DESC LIMIT 100`;
 // A clawed-back referral keeps its immutable 'approved' decision, so totals
 // must subtract recorded reversals rather than trust the decision alone.
 const [balance]=await sql`SELECT coalesce(sum(CASE WHEN v.reward_id IS NULL THEN r.amount_cents ELSE 0 END),0)::text AS cents
  FROM promotion_rewards r JOIN promotion_decisions d ON d.reward_id=r.id AND d.decision='approved'
  LEFT JOIN promotion_reward_reversals v ON v.reward_id=r.id WHERE r.user_id=${user.id}`;
 const [locked]=await sql`SELECT coalesce(sum(c.units),0)::text AS cents FROM promotion_reward_credits c JOIN promotion_rewards r ON r.id=c.reward_id LEFT JOIN promotion_decisions d ON d.reward_id=r.id LEFT JOIN promotion_reward_reversals v ON v.reward_id=r.id WHERE c.user_id=${user.id} AND d.reward_id IS NULL AND v.reward_id IS NULL`;
 const [withdrawable]=await sql`SELECT coalesce(sum(c.units),0)::text AS cents FROM promotion_reward_credits c JOIN promotion_rewards r ON r.id=c.reward_id JOIN promotion_decisions d ON d.reward_id=r.id AND d.decision='approved' LEFT JOIN promotion_reward_reversals v ON v.reward_id=r.id WHERE c.user_id=${user.id} AND v.reward_id IS NULL`;
 return {settings,code:code?.code||null,rewards,balanceCents:balance.cents,lockedCents:locked.cents,withdrawableCents:withdrawable.cents,limit:100,notice:'Sign-up and referral rewards are credited to your USD portfolio balance and remain reserved until a Super Admin approves them. Approved rewards become available for eligible crypto purchases and withdrawal requests. Withdrawals still require verified email, an email-code-verified sign-in and manual review.'};
}
export async function createPromotionCode(sql,user){
 const [settings]=await sql`SELECT referral_enabled FROM promotion_settings WHERE singleton=true`;
 if(!settings?.referral_enabled)throw new HttpError(403,'The referral program is not enabled.');
 if(!user.email_verified_at)throw new HttpError(403,'Verify your email before creating a referral code.');
 const [row]=await sql`INSERT INTO promotion_codes(user_id) VALUES(${user.id}) ON CONFLICT(user_id) DO UPDATE SET user_id=EXCLUDED.user_id RETURNING code`;
 return {code:row.code};
}
export async function promotionAdminView(sql,user,query={}){
 requireAdmin(user,{superOnly:true});
 const status=query.status??'pending',search=query.search??'',before=query.before??null;
 if(typeof status!=='string'||!['pending','approved','rejected','all'].includes(status)||typeof search!=='string'||search.length>100||before!==null&&(typeof before!=='string'||!uuid.test(before)))throw new HttpError(400,'Invalid reward filter or cursor.');
 const term=search.trim();
 const [settings]=await sql`SELECT signup_enabled,referral_enabled,signup_amount_cents::text AS signup_amount_cents,referral_amount_cents::text AS referral_amount_cents,revision,updated_at FROM promotion_settings WHERE singleton=true`;
 const rewards=await sql`SELECT r.id,r.kind,r.amount_cents::text AS amount_cents,r.created_at,r.subject_id,r.user_id,u.email,r.funding_id,
  f.provider_status,f.credited_journal_id,
  CASE WHEN f.settled_asset='USD' AND f.credited_journal_id IS NOT NULL THEN f.settled_units::text END AS deposit_cents,
  CASE WHEN r.funding_id IS NOT NULL THEN (SELECT coalesce(sum(pc.units),0)::text FROM promotion_rewards pr JOIN promotion_reward_credits pc ON pc.reward_id=pr.id WHERE pr.funding_id=r.funding_id AND pr.subject_id=r.subject_id AND pr.kind IN ('referrer','invitee')) END AS referral_gross_cents,
  CASE WHEN r.funding_id IS NOT NULL THEN (SELECT coalesce(sum(pc.units),0)::text FROM promotion_rewards pr JOIN promotion_reward_credits pc ON pc.reward_id=pr.id LEFT JOIN promotion_reward_reversals rv ON rv.reward_id=pr.id WHERE pr.funding_id=r.funding_id AND pr.subject_id=r.subject_id AND pr.kind IN ('referrer','invitee') AND rv.reward_id IS NULL AND NOT EXISTS(SELECT 1 FROM promotion_decisions pd WHERE pd.reward_id=pr.id AND pd.decision='rejected')) END AS referral_unreversed_cents,
  CASE WHEN r.funding_id IS NOT NULL AND ref.referrer_id IS NOT NULL THEN (SELECT count(*)::text FROM promotion_referrals all_refs WHERE all_refs.referrer_id=ref.referrer_id) END AS referrer_invitees,
  (u.email_verified_at IS NOT NULL) AS email_verified,u.access_status,
  coalesce(d.decision,'pending') AS status,d.actor_id,d.created_at AS decided_at,
  (c.reward_id IS NOT NULL) AS credited,(v.reward_id IS NOT NULL OR d.decision='rejected') AS reversed,(d.reward_id IS NULL AND c.reward_id IS NOT NULL AND v.reward_id IS NULL) AS locked
  FROM promotion_rewards r JOIN app_users u ON u.id=r.user_id LEFT JOIN funding_requests f ON f.id=r.funding_id
  LEFT JOIN promotion_referrals ref ON ref.invitee_id=r.subject_id
  LEFT JOIN promotion_decisions d ON d.reward_id=r.id LEFT JOIN promotion_reward_credits c ON c.reward_id=r.id
  LEFT JOIN promotion_reward_reversals v ON v.reward_id=r.id
  WHERE (${status}='all' OR coalesce(d.decision,'pending')=${status})
  AND (${term}='' OR strpos(lower(u.email),lower(${term}))>0 OR strpos(lower(r.id::text),lower(${term}))>0 OR strpos(lower(r.user_id::text),lower(${term}))>0 OR strpos(lower(r.subject_id::text),lower(${term}))>0)
  AND (${before}::uuid IS NULL OR (r.created_at,r.id)<(SELECT c.created_at,c.id FROM promotion_rewards c WHERE c.id=${before}::uuid))
  ORDER BY r.created_at DESC,r.id DESC LIMIT 101`;
 const page=rewards.slice(0,100);
 return {settings,rewards:page,nextCursor:rewards.length>100?page[page.length-1].id:null,limit:100,notice:'Sign-up and referral rewards are credited to the USD ledger but remain locked until you approve them. Approval releases the funds for eligible crypto purchases and withdrawal requests; rejection reverses the credit. Verify recipient, funding and abuse controls before approving. Provider refunds require manual review.'};
}
export async function managePromotion(sql,user,input){
 requireAdmin(user,{superOnly:true});
 if(input.operation==='configure'){
  if(typeof input.signupEnabled!=='boolean'||typeof input.referralEnabled!=='boolean'||!Number.isInteger(input.revision)||input.revision<1)throw new HttpError(400,'Invalid promotion settings.');
  const signupCents=amountCents(input.signupAmount,100000000,'Sign-up reward');
  const referralCents=amountCents(input.referralAmount,100000000,'Referral reward');
  try{const [row]=await sql`SELECT promotion_configure(${user.id}::uuid,${input.revision}::integer,${input.signupEnabled},${input.referralEnabled},${signupCents}::bigint,${referralCents}::bigint) AS revision`;return {ok:true,revision:row.revision};}
  catch(error){if(error.code==='40001')throw new HttpError(409,'Promotion settings changed. Reload before saving.');if(error.code==='22023')throw new HttpError(400,'Invalid promotion amount.');throw error;}
 }
 if(input.operation==='decide'){
  if(typeof input.id!=='string'||!uuid.test(input.id)||!['approved','rejected'].includes(input.decision)||typeof input.note!=='string'||input.note.trim().length<3||input.note.trim().length>1000)throw new HttpError(400,'Provide a valid reward, decision and review note.');
  try{await sql`SELECT promotion_decide(${input.id}::uuid,${user.id}::uuid,${input.decision},${input.note.trim()})`;}
  catch(error){if(error.code==='40001')throw new HttpError(409,'Reward was already reviewed. Reload its status.');if(error.code==='P0002')throw new HttpError(404,'Reward not found.');if(error.code==='22023')throw new HttpError(400,'Reward is not eligible for this decision. Verify account and deposit status.');throw error;}
  // The decision is already committed. Delivery must not make a successful
  // review appear to fail; the existing worker handles retries.
  try{const [reward]=await sql`SELECT user_id FROM promotion_rewards WHERE id=${input.id}::uuid`;if(reward)await attemptUserNotifications(reward.user_id);}
  catch(error){console.error('Promotion email dispatch deferred',{code:error.code});}
  return {ok:true};
 }
 throw new HttpError(400,'Unsupported promotion operation.');
}
