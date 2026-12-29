import { useEffect, useRef, useState } from 'react';
import './support-conversation-illustration.css';

const WIDTH = 360;

/** Decorative, responsive illustration used in the empty support-conversation state. */
export default function SupportConversationIllustration({ className, label = 'An example of a private support conversation' }: { className?: string; label?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [play, setPlay] = useState(false);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const update = () => setScale(element.clientWidth / WIDTH);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = root.current;
    if (!element || !('IntersectionObserver' in window)) { setPlay(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setPlay(true); observer.disconnect(); }
    }, { threshold: 0.2 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={root} className={['support-conversation-art', className].filter(Boolean).join(' ')} role="img" aria-label={label}>
      <div className="support-conversation-stage" data-play={play || undefined} aria-hidden="true" style={{ transform: `scale(${scale})`, visibility: scale > 0 ? 'visible' : 'hidden' }}>
        <div className="support-conversation-content">
          <span className="support-conversation-status">PRIVATE SUPPORT THREAD</span>
          <div className="support-conversation-bubbles">
            <div className="support-conversation-bubble"><span>I have a question about my account.</span></div>
            <div className="support-conversation-bubble"><span>We’ll take a look and reply here.</span></div>
            <div className="support-conversation-bubble support-conversation-bubble-last"><span>Thanks for the update.</span></div>
            <span className="support-conversation-read">Conversation saved</span>
          </div>
          <span className="support-conversation-reply" aria-hidden="true">✓</span>
        </div>
      </div>
    </div>
  );
}
