/** Neutral, screen-reader announced placeholder while a route chunk loads. */
export default function RouteFallback({label='Loading your account'}:{label?:string}){
 return <main className="iv-route-fallback" role="status" aria-live="polite">
  <span className="iv-route-spinner" aria-hidden="true"/>
  <p>{label}…</p>
 </main>;
}
