import AssetDirectory from './AssetDirectory';
import ForexDirectory from './ForexDirectory';

export default function MarketWorkspace(){
 return <div className="market-research-workspace">
  <ForexDirectory/>
  <AssetDirectory/>
 </div>;
}
