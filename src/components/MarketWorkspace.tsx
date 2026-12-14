import {useState} from 'react';
import AssetDirectory from './AssetDirectory';
import CryptoMarket,{type CryptoView} from './CryptoMarket';
import PaperTradingWorkspace from './PaperTradingWorkspace';
import ForexDirectory from './ForexDirectory';
import type {PaperInstrument} from '../services/paper-trading';

type Props={accountId:string;favorites:string[];onToggleFavorite:(id:string)=>void;view:CryptoView;onViewChange:(view:CryptoView)=>void};
export default function MarketWorkspace({accountId,favorites,onToggleFavorite,view,onViewChange}:Props){
 const [instrument,setInstrument]=useState<PaperInstrument|null>(null);
 return <div className="market-paper-workspace">
  <PaperTradingWorkspace accountId={accountId} instrument={instrument} onClearInstrument={()=>setInstrument(null)}/>
  <AssetDirectory onPaperTrade={setInstrument}/>
  <ForexDirectory onPaperTrade={setInstrument}/>
  <CryptoMarket favorites={favorites} onToggleFavorite={onToggleFavorite} view={view} onViewChange={onViewChange} onTradeIntent={()=>{}} paperTrading onPaperTrade={setInstrument}/>
 </div>;
}
