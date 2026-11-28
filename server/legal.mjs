import policies from '../shared/legal-policies.json' with {type:'json'};
import {sha,HttpError} from './core.mjs';
export const POLICY_VERSION=policies.version;
export const POLICY_DIGEST=sha(JSON.stringify(policies));
export function requireLegalAcceptance(input){
 if(input.policyVersion!==POLICY_VERSION)throw new HttpError(409,'The account policies changed. Reload signup and review the current documents before accepting.');
 if(input.termsAccepted!==true||input.privacyAcknowledged!==true||input.riskAcknowledged!==true||input.adultConfirmed!==true)throw new HttpError(400,'Accept the Terms and Funding Conditions, acknowledge the Privacy Notice and Risk Disclosure, and confirm you are at least 18.');
}
export function legalAcceptanceQueries(sql,userId){
 return [sql`INSERT INTO legal_policy_bundles(version,digest,documents) VALUES(${POLICY_VERSION},${POLICY_DIGEST},${JSON.stringify(policies)}::jsonb) ON CONFLICT(version) DO NOTHING`,
 sql`INSERT INTO account_legal_acceptances(user_id,policy_version,policy_digest,terms_accepted,privacy_acknowledged,risk_acknowledged,adult_confirmed,source) VALUES(${userId},${POLICY_VERSION},${POLICY_DIGEST},true,true,true,true,'signup')`];
}

export async function policyStatus(sql,userId){
 const legacy=await sql`SELECT policy_version,policy_digest,accepted_at,source FROM account_legal_acceptances WHERE user_id=${userId}`;
 const history=await sql`SELECT policy_version,policy_digest,accepted_at,source FROM account_policy_acceptances WHERE user_id=${userId} ORDER BY accepted_at DESC`;
 return {version:POLICY_VERSION,digest:POLICY_DIGEST,current:legacy.some(r=>r.policy_version===POLICY_VERSION&&r.policy_digest===POLICY_DIGEST)||history.some(r=>r.policy_version===POLICY_VERSION&&r.policy_digest===POLICY_DIGEST),history:[...legacy,...history],documents:policies.documents.map(({id,title})=>({id,title})),reviewNotice:policies.reviewNotice};
}
export async function requireCurrentPolicy(sql,userId){
 // Legacy explicit signup evidence remains valid for the exact same bundle.
 const legacy=await sql`SELECT user_id FROM account_legal_acceptances WHERE user_id=${userId} AND policy_version=${POLICY_VERSION} AND policy_digest=${POLICY_DIGEST}`;
 if(legacy.length)return;
 const current=await sql`SELECT user_id FROM account_policy_acceptances WHERE user_id=${userId} AND policy_version=${POLICY_VERSION} AND policy_digest=${POLICY_DIGEST}`;
 if(!current.length)throw new HttpError(403,'Review and accept the current account policies at Account policies before starting a new financial operation. Account access, support and cancellation remain available.');
}
export async function acceptCurrentPolicy(sql,userId,input){
 requireLegalAcceptance(input);
 await sql.transaction([
 sql`INSERT INTO legal_policy_bundles(version,digest,documents) VALUES(${POLICY_VERSION},${POLICY_DIGEST},${JSON.stringify(policies)}::jsonb) ON CONFLICT(version) DO NOTHING`,
 sql`WITH accepted AS (INSERT INTO account_policy_acceptances(user_id,policy_version,policy_digest,terms_accepted,privacy_acknowledged,risk_acknowledged,adult_confirmed,source)
 SELECT ${userId},${POLICY_VERSION},${POLICY_DIGEST},true,true,true,true,'account'
 WHERE NOT EXISTS(SELECT 1 FROM account_legal_acceptances WHERE user_id=${userId} AND policy_version=${POLICY_VERSION} AND policy_digest=${POLICY_DIGEST})
 ON CONFLICT(user_id,policy_version) DO NOTHING RETURNING user_id)
 INSERT INTO security_events(id,user_id,action) SELECT gen_random_uuid(),user_id,'policy.accepted:'||${POLICY_VERSION} FROM accepted`
 ]);
 return policyStatus(sql,userId);
}
