import {portfolioMarkets} from './portfolio.mjs';

const CATALOG_TTL=30*60_000;
const CODE_PREFIX='CP:';
const LEGACY_BY_ID=new Map();
for(const [code,[name,id]] of Object.entries(portfolioMarkets)){const aliases=LEGACY_BY_ID.get(id)||[];aliases.push({code,name});LEGACY_BY_ID.set(id,aliases);}
let catalogCache={at:0,assets:[]};
let catalogRequest;

export async function cryptoCatalog(now=Date.now()){
 if(catalogCache.assets.length&&now-catalogCache.at<CATALOG_TTL)return catalogCache.assets;
 if(catalogRequest)return catalogRequest;
 catalogRequest=(async()=>{
  let rows;
  try{
   const response=await fetch('https://api.coinpaprika.com/v1/coins',{signal:AbortSignal.timeout(3000),redirect:'error',headers:{Accept:'application/json'}});
   if(!response.ok)throw new Error();
   const directory=await response.json();
   if(!Array.isArray(directory)||directory.length>30000)throw new Error();
   rows=directory;
  }catch{rows=Object.entries(portfolioMarkets).map(([code,[name,id]])=>({id,name,symbol:code.split(':')[0],is_active:true}));}
  const assets=rows.filter(row=>typeof row?.id==='string'&&/^[a-z0-9][a-z0-9-]{1,79}$/.test(row.id)&&typeof row.name==='string'&&row.name.length<=160&&typeof row.symbol==='string'&&row.symbol.length<=32)
  .map(row=>({id:row.id,name:row.name,symbol:row.symbol,active:row.is_active===true,code:`${CODE_PREFIX}${row.id.toUpperCase()}`,decimals:18,marketId:row.id}));
  catalogCache={at:now,assets};return assets;
 })().finally(()=>{catalogRequest=undefined;});
 return catalogRequest;
}

export async function marketAssets(sql){
 const catalog=await cryptoCatalog();
 const registered=await sql`SELECT code,decimals FROM ledger_assets`;
 const byCode=new Map(registered.map(row=>[row.code,Number(row.decimals)]));
 return catalog.map(asset=>{const legacy=(LEGACY_BY_ID.get(asset.marketId)||[]).find(alias=>byCode.has(alias.code));const code=legacy?.code||`${CODE_PREFIX}${asset.marketId.toUpperCase()}`;return{...asset,code,decimals:byCode.get(code)??asset.decimals};});
}

export async function resolveMarketAsset(sql,code,{requireListed=true}={}){
 if(typeof code!=='string')return null;
 const dynamicId=code.startsWith(CODE_PREFIX)?code.slice(CODE_PREFIX.length).toLowerCase():null;
 if(dynamicId&&!/^[a-z0-9][a-z0-9-]{1,79}$/.test(dynamicId))return null;
 const legacyEntry=Object.entries(portfolioMarkets).find(([legacyCode])=>legacyCode===code);
 const marketId=dynamicId||(legacyEntry?.[1]?.[1]||null);
 if(!marketId)return null;
 let asset;
 if(requireListed){const catalog=await cryptoCatalog();asset=catalog.find(row=>row.marketId===marketId);}else asset={id:marketId,name:marketId,symbol:marketId,active:true,code:`${CODE_PREFIX}${marketId.toUpperCase()}`,decimals:18,marketId};
 if(!asset)return null;
 const legacy=(LEGACY_BY_ID.get(asset.marketId)||[]).find(alias=>alias.code===code);
 if(legacy){const rows=await sql`SELECT code,decimals FROM ledger_assets WHERE code=${legacy.code}`;return rows[0]?{...asset,code:rows[0].code,decimals:Number(rows[0].decimals)}:null;}
 const canonical=`${CODE_PREFIX}${asset.marketId.toUpperCase()}`;
 await sql`INSERT INTO ledger_assets(code,decimals) VALUES(${canonical},${asset.decimals}) ON CONFLICT(code) DO NOTHING`;
 const rows=await sql`SELECT code,decimals FROM ledger_assets WHERE code=${canonical}`;
 if(!rows[0]||Number(rows[0].decimals)!==asset.decimals)return null;
 return {...asset,code:canonical,decimals:Number(rows[0].decimals)};
}

export function providerIdForAsset(code){
 if(typeof code!=='string')return null;
 for(const [id,aliases] of LEGACY_BY_ID)if(aliases.some(asset=>asset.code===code))return id;
 if(code.startsWith(CODE_PREFIX)){
  const id=code.slice(CODE_PREFIX.length).toLowerCase();
  return /^[a-z0-9][a-z0-9-]{1,79}$/.test(id)?id:null;
 }
 return null;
}
