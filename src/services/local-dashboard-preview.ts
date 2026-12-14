import type {InvestmentAccount} from '../components/Dialogs';
import {getCryptoQuote} from './crypto';

/** Synthetic UI-only data. The DEV guard keeps this preview out of production builds. */
export const LOCAL_DASHBOARD_PREVIEW = import.meta.env?.DEV === true
  && typeof window !== 'undefined'
  && (new URLSearchParams(window.location.search).get('local-dashboard-preview') === '1'
    || import.meta.env.VITE_LOCAL_DASHBOARD_PREVIEW === '1');

export const LOCAL_PREVIEW_ACCOUNT: InvestmentAccount = {
  serverUserId: 'local-preview-account',
  name: 'Dashboard Preview',
  email: 'preview@local.invalid',
  plan: 'Personal',
  country: 'United States',
  risk: 'Balanced',
  monthlyAmount: '0',
  emailVerified: false,
  mfaEnabled: false,
};

const now = Date.now();
const ago = (hours:number) => new Date(now-hours*60*60*1000).toISOString();
const demoId=()=>globalThis.crypto.randomUUID();
const demoReference=(prefix:string)=>`${prefix}-${demoId().slice(0,8).toUpperCase()}`;
const demoActivity = [
  {id:`withdrawal:${demoId()}`,created_at:ago(2),kind:'withdrawal_requested',title:'Withdrawal request submitted',description:'A sample withdrawal request is awaiting review. No payment has been sent.',reference:demoReference('DEMO-WD'),destination:'withdrawals',amounts:[{asset:'USD:BANK',units:'12500',decimals:2}],read:false},
  {id:`withdrawal:${demoId()}`,created_at:ago(28),kind:'withdrawal_completed',title:'Withdrawal marked complete',description:'Sample status only. This is not proof of a bank transfer or receipt.',reference:demoReference('DEMO-WD'),destination:'withdrawals',amounts:[{asset:'ETH:ETHEREUM',units:'50000000000000000',decimals:18}],read:true},
  {id:`account:${demoId()}`,created_at:ago(72),kind:'account_update',title:'Profile details updated',description:'A sample account event for preview purposes.',reference:'DEMO-ACCT-001',destination:'',amounts:[],read:true},
];
const ledgerEntries = [
  {id:demoId(),created_at:ago(4),reversal:false,changes:[{asset:'USD:BANK',units:'250000',decimals:2}]},
  {id:demoId(),created_at:ago(26),reversal:false,changes:[{asset:'ETH:ETHEREUM',units:'400000000000000000',decimals:18}]},
  {id:demoId(),created_at:ago(51),reversal:false,changes:[{asset:'BTC:BITCOIN',units:'2500000',decimals:8}]},
];
const balances = [
  {asset:'USD:BANK',units:'246850',decimals:2,reservedUnits:'12500',unreservedUnits:'234350'},
  {asset:'BTC:BITCOIN',units:'2500000',decimals:8,reservedUnits:'0',unreservedUnits:'2500000'},
  {asset:'ETH:ETHEREUM',units:'400000000000000000',decimals:18,reservedUnits:'50000000000000000',unreservedUnits:'350000000000000000'},
];
const holdings = [
  {asset:'USD:BANK',name:'US Dollar',units:'246850',decimals:2,reservedUnits:'12500',unreservedUnits:'234350',lockedUnits:null,priceUnits:'100000000',valueUnits:'246850000000',priceAsOf:null,valuation:'recorded_usd'},
  {asset:'BTC:BITCOIN',name:'Bitcoin',units:'2500000',decimals:8,reservedUnits:'0',unreservedUnits:'2500000',lockedUnits:null,priceUnits:'6800000000000',valueUnits:'1700000000000',priceAsOf:ago(1),valuation:'market_estimate'},
  {asset:'ETH:ETHEREUM',name:'Ethereum',units:'400000000000000000',decimals:18,reservedUnits:'50000000000000000',unreservedUnits:'350000000000000000',lockedUnits:null,priceUnits:'350000000000',valueUnits:'140000000000',priceAsOf:ago(1),valuation:'market_estimate'},
];

/** Local-only responses make the dashboard preview populated but never persist data. */
export async function localPreviewResponse<T>(path: string, method: string): Promise<T> {
  if (method !== 'GET') {
    return Promise.reject(new Error('This synthetic local preview is read-only. Nothing was saved.'));
  }

  const query = path.includes('?') ? path.slice(path.indexOf('?') + 1) : '';
  const params = new URLSearchParams(query);
  let response: unknown = {};

  if (path.startsWith('balances')) {
    if (params.get('view') === 'portfolio-summary') {
      const ids:Record<string,string>={'BTC:BITCOIN':'btc-bitcoin','ETH:ETHEREUM':'eth-ethereum'};
      const liveHoldings=await Promise.all(holdings.map(async holding=>{
        const id=ids[holding.asset];if(!id)return holding;
        try{const quote=await getCryptoQuote(id);if(quote.price===null||!Number.isFinite(quote.price)||quote.price<=0)return {...holding,priceUnits:null,valueUnits:null,priceAsOf:null,valuation:'unavailable'};
          const fixed=quote.price.toFixed(8),priceUnits=BigInt(fixed.replace('.','')),
            valueUnits=(BigInt(holding.units)*priceUnits/10n**BigInt(holding.decimals)).toString();
          return {...holding,priceUnits:priceUnits.toString(),valueUnits,priceAsOf:quote.updatedAt,valuation:'market_estimate'};
        }catch{return {...holding,priceUnits:null,valueUnits:null,priceAsOf:null,valuation:'unavailable'};}
      }));
      const supportedValueUnits=liveHoldings.reduce((sum,row)=>sum+BigInt(row.valueUnits||'0'),0n).toString();
      const unvaluedAssets=liveHoldings.filter(row=>BigInt(row.units)!==0n&&row.valueUnits===null).map(row=>row.asset);
      response = {holdings:liveHoldings,asOf:new Date().toISOString(),currency:'USD',valueDecimals:8,supportedValueUnits,totalValueUnits:unvaluedAssets.length?null:supportedValueUnits,unvaluedAssets,pricingSource:'Live CoinPaprika reference prices in local preview',notice:'Illustrative account balances only; crypto valuations use live reference prices. No real account data is connected.'};
    } else if (params.get('view') === 'activity') {
      response = {entries:ledgerEntries,nextCursor:null,notice:'Synthetic preview activity. Not real account records.'};
    } else {
      response = {balances};
    }
  } else if (path.startsWith('activity')) {
    const before=params.get('before');
    response = {entries:before?[]:demoActivity,nextCursor:null,unreadCount:'1',notice:'Synthetic preview activity. Not real account records.'};
  } else if (path.startsWith('orders')) {
    response = {orders:[],offers:[],accounts:balances.map(item=>({asset:item.asset,available_units:item.unreservedUnits,decimals:item.decimals})),assets:balances.filter(item=>!item.asset.startsWith('USD')).map(item=>({code:item.asset,decimals:item.decimals})),executionEnabled:false,quoteEnabled:false,notice:'This is a synthetic, read-only preview. No real orders or account changes can be made.'};
  } else if (path.startsWith('inventory-trading')) {
    response = {enabled:false,incidentPaused:false,pairs:[],assets:balances.filter(item=>!item.asset.startsWith('USD')).map(item=>({code:item.asset,decimals:item.decimals})),trades:[],nextCursor:null,notice:'Internal inventory trading is not configured in this local preview.'};
  } else if (path.startsWith('goals')) {
    response = {goals:[],nextCursor:null,notice:'No goals are connected in this local preview.'};
  } else if (path.startsWith('withdrawals')) {
    response = {destinations:[],requests:[],accounts:balances,submissionEnabled:false,incidentPaused:true,destinationStorageEnabled:false,nextCursor:null};
  } else if (path.startsWith('communications')) {
    response = {notices:[]};
  } else if (path.startsWith('support')) {
    response = {events:[],serverTime:new Date(now).toISOString()};
  } else if (path.startsWith('account') && params.get('view') === 'promotions') {
    response = {
      settings: {signup_enabled: false, referral_enabled: false, signup_amount_cents: '0', referral_amount_cents: '0'},
      code: null, balanceCents: '0', lockedCents: '0', withdrawableCents: '0', rewards: [],
      notice: 'Promotional programs are not connected in this local preview.', limit: 20,
    };
  }

  return Promise.resolve(response as T);
}
