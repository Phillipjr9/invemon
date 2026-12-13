import { useEffect, useRef, useState } from 'react';

/**
 * Subscribes to the signed-in user's change feed for support messages.
 *
 * The stream never carries message content: a `change` event means "refetch
 * support", and the caller decides what to reload. If the stream cannot be
 * established (blocked proxy, unsupported browser, repeated drops) the hook
 * reports `unavailable` so existing polling continues to work unchanged.
 */
type State = 'connecting' | 'live' | 'unavailable';

export default function useSupportStream(enabled: boolean, onChange: () => void) {
  const [state, setState] = useState<State>('connecting');
  const handler = useRef(onChange);
  handler.current = onChange;

  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') {
      setState('unavailable');
      return;
    }

    let source: EventSource | null = null;
    let failures = 0;
    let disposed = false;
    let retry: number | undefined;

    const connect = () => {
      if (disposed) return;
      source = new EventSource('/api/events');

      source.addEventListener('open', () => {
        failures = 0;
        setState('live');
      });

      source.addEventListener('change', () => handler.current());

      // The server closes deliberately near the Hobby duration cap and asks the
      // client to reconnect; EventSource does this itself, so only the state
      // needs refreshing.
      source.addEventListener('rotate', () => setState('connecting'));

      source.addEventListener('degraded', () => setState('connecting'));

      source.addEventListener('error', () => {
        source?.close();
        source = null;
        if (disposed) return;
        failures += 1;
        // Two consecutive failures is the signal to fall back rather than
        // retry forever; the caller keeps polling, so nothing stops updating.
        if (failures >= 2) {
          setState('unavailable');
          return;
        }
        setState('connecting');
        retry = window.setTimeout(connect, 3000);
      });
    };

    connect();

    return () => {
      disposed = true;
      window.clearTimeout(retry);
      source?.close();
    };
  }, [enabled]);

  return state;
}
