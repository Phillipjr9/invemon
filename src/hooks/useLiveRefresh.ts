import {useEffect, useRef} from 'react';

// Background reads only: never retry a write or discard the current form.
export function useLiveRefresh(refresh: () => Promise<void>, enabled = true, interval = 5000) {
 const latest = useRef(refresh);
 const running = useRef(false);
 latest.current = refresh;
 useEffect(() => {
  if (!enabled) return;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => { if (!stopped) timer = setTimeout(tick, interval); };
  const tick = async () => {
   if (stopped) return;
   if (running.current || document.visibilityState !== 'visible' || navigator.onLine === false) { schedule(); return; }
   running.current = true;
   try { await latest.current(); } catch { /* The view is responsible for showing stale-data errors. */ }
   finally { running.current = false; schedule(); }
  };
  const onVisibility = () => {
   if (document.visibilityState !== 'visible' || stopped || running.current) return;
   if (timer) clearTimeout(timer);
   void tick();
  };
  schedule();
  document.addEventListener('visibilitychange', onVisibility);
  return () => { stopped = true; if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibility); };
 }, [enabled, interval]);
}
