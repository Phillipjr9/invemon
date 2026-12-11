import {Component, type ErrorInfo, type ReactNode} from 'react';
import './error-boundary.css';

type Props={children:ReactNode;label:string;onReset?:()=>void};
type State={failed:boolean;detail:string};

/**
 * Isolation for one route/workspace. A render error in the admin console must
 * not blank the landing page, and a crash in a dashboard panel must not take
 * the navigation with it. Keeps the last error message for support reports and
 * never renders the raw stack in production.
 */
export default class ErrorBoundary extends Component<Props,State>{
 state:State={failed:false,detail:''};

 static getDerivedStateFromError():Partial<State>{return {failed:true};}

 componentDidCatch(error:Error,info:ErrorInfo){
  this.setState({detail:error?.message||'Unknown error'});
  // Keep the console signal for local debugging and hosting log capture.
  console.error(`[invemon] ${this.props.label} crashed`,error,info.componentStack);
 }

 private reset=()=>{this.setState({failed:false,detail:''});this.props.onReset?.();};

 render(){
  if(!this.state.failed)return this.props.children;
  return <main className="iv-error" role="alert">
   <div className="iv-error-card">
    <span className="iv-error-eyebrow">SOMETHING DID NOT LOAD</span>
    <h1>{this.props.label} is temporarily unavailable.</h1>
    <p>Your account data is safe. This section hit an unexpected error while rendering.</p>
    {this.state.detail&&<p className="iv-error-detail">Reference: {this.state.detail}</p>}
    <div className="iv-error-actions">
     <button type="button" className="iv-error-primary" onClick={this.reset}>Try this section again</button>
     <button type="button" className="iv-error-secondary" onClick={()=>window.location.reload()}>Reload the page</button>
    </div>
    <p className="iv-error-help">If this keeps happening, <a href="#support">contact support</a> with the reference above.</p>
   </div>
  </main>;
 }
}
