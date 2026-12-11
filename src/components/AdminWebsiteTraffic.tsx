import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../services/api';
import {useLiveRefresh} from '../hooks/useLiveRefresh';

type Traffic={activeUsers:string;sessions:string;pageViews:string;days:number;timezone:string|null;asOf:string;subjectToThresholding:boolean;aggregated:boolean};
export default function AdminWebsiteTraffic(){
 const [data,setData]=useState<Traffic|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const running=useRef(false),mounted=useRef(false);
 const load=useCallback(async()=>{if(running.current)return;running.current=true;try{const result=await api<Traffic>('admin?view=website-traffic');if(mounted.current){setData(result);setError('');}}catch(e){if(mounted.current)setError(e instanceof Error?e.message:'Traffic data is unavailable.');}finally{running.current=false;if(mounted.current)setLoading(false);}},[]);
 useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;};},[load]);
 useLiveRefresh(load);
 return <section className="funding-card" aria-label="Website traffic"><div className="funding-row"><h2>Website traffic</h2><button className="db-btn" onClick={()=>void load()}>Refresh</button></div>
 <p>Google Analytics · last 30 calendar days including today{data?.timezone?` · ${data.timezone}`:''}.</p>
 {loading&&<p role="status">Loading traffic…</p>}{error&&<p role="alert">{error}{data?' The figures below may be out of date.':''}</p>}
 {data&&<><div className="admin-metric-grid"><article className="admin-metric"><span>Active users</span><strong>{Number(data.activeUsers).toLocaleString()}</strong></article><article className="admin-metric"><span>Sessions</span><strong>{Number(data.sessions).toLocaleString()}</strong></article><article className="admin-metric"><span>Page and screen views</span><strong>{Number(data.pageViews).toLocaleString()}</strong></article></div><p>Report fetched {new Date(data.asOf).toLocaleString()}. The dashboard checks every 5 seconds; Google reports may be cached for at least a minute and provider data can be delayed.</p>{(data.aggregated||data.subjectToThresholding)&&<p role="note">Google indicates this report {data.aggregated?'uses aggregated estimates':''}{data.aggregated&&data.subjectToThresholding?' and ':''}{data.subjectToThresholding?'is subject to privacy thresholding':''}; counts may be incomplete.</p>}</>}
 <p>Only visitors measured by Google Analytics are included. Optional tags require visitor consent; blockers and provider delays can reduce counts. Users are not the same as visits, and no individual visitor identities are shown.</p></section>;
}
