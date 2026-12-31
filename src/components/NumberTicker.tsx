import { useEffect, useMemo, useRef, useState } from 'react';
import './number-ticker.css';

export type NumberTickerProps = {
  value: number;
  format?: Intl.NumberFormatOptions;
  locale?: string;
  duration?: number;
  delay?: number;
  className?: string;
};

type Part = { key: string; digit: number } | { key: string; char: string };
function split(text: string): Part[] {
  const chars = Array.from(text);
  let symbol = 0;
  return chars.map((char, index) => {
    if (/^[0-9]$/.test(char)) return { key: `d${chars.slice(index + 1).filter(c => /^[0-9]$/.test(c)).length}`, digit: Number(char) };
    return { key: `s${symbol++}`, char };
  });
}
const mod10 = (number: number) => ((number % 10) + 10) % 10;

type Roll = { position: number; from: number; to: number };

/** Locale-formatted ticker. Callers should only use it for finite, safe numeric display values. */
export function NumberTicker({ value, format, locale, duration = 850, delay = 0, className }: NumberTickerProps) {
  const formatKey = JSON.stringify(format ?? {});
  const text = useMemo(() => Number.isFinite(value) ? new Intl.NumberFormat(locale, format).format(value) : '–', [value, locale, formatKey]);
  const parts = useMemo(() => split(text), [text]);
  const root = useRef<HTMLSpanElement>(null);
  const stacks = useRef(new Map<string, HTMLSpanElement>());
  const rolls = useRef(new Map<string, Roll>());
  const previous = useRef(0);
  const seen = useRef(new Set<string>());
  const digitKeys = parts.filter((part):part is Extract<Part,{digit:number}>=>'digit' in part).map(part=>part.key);
  const entering = new Set(digitKeys.filter(key=>!seen.current.has(key)));
  digitKeys.forEach(key=>seen.current.add(key));
  for (const key of seen.current) if (!digitKeys.includes(key)) seen.current.delete(key);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const element = root.current;
    if (!element || !('IntersectionObserver' in window)) { setStarted(true); return; }
    let timer = 0;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      timer = window.setTimeout(() => setStarted(true), Math.max(0, delay));
    }, { threshold: 0.25 });
    observer.observe(element);
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (!started) return;
    const increasing = value >= previous.current;
    previous.current = value;
    const digits = parts.filter((part): part is Extract<Part, { digit: number }> => 'digit' in part);
    const active = new Set(digits.map(part => part.key));
    for (const part of digits) {
      const roll = rolls.current.get(part.key) ?? { position: 0, from: 0, to: 0 };
      const delta = increasing ? mod10(part.digit - mod10(roll.position)) : -mod10(mod10(roll.position) - part.digit);
      roll.from = roll.position;
      roll.to = roll.position + delta;
      rolls.current.set(part.key, roll);
    }
    for (const key of rolls.current.keys()) if (!active.has(key)) rolls.current.delete(key);
    const apply = () => {
      rolls.current.forEach((roll, key) => {
        const node = stacks.current.get(key);
        if (node) node.style.transform = `translateY(${-mod10(roll.position) * (100 / 11)}%)`;
      });
    };
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !Number.isFinite(duration) || duration <= 0) {
      rolls.current.forEach(roll => { roll.position = roll.from = roll.to; });
      apply();
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 4);
      rolls.current.forEach(roll => { roll.position = roll.from + (roll.to - roll.from) * eased; });
      apply();
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [parts, started, value, duration]);

  return <span ref={root} className={['ui-number-ticker', className].filter(Boolean).join(' ')}>
    <span className="ui-number-ticker__sr" aria-live="polite">{text}</span>
    <span className="ui-number-ticker__track" aria-hidden="true">{parts.map(part => 'digit' in part
      ? <span className="ui-number-ticker__column" key={part.key} data-enter={entering.has(part.key)||undefined}><span className="ui-number-ticker__stack" ref={node => {
        if (!node) { stacks.current.delete(part.key); return; }
        stacks.current.set(part.key, node);
        const position = rolls.current.get(part.key)?.position ?? 0;
        node.style.transform = `translateY(${-mod10(position) * (100 / 11)}%)`;
      }}>{[0,1,2,3,4,5,6,7,8,9,0].map((n, index) => <span className="ui-number-ticker__cell" key={index}>{n}</span>)}</span></span>
      : <span className="ui-number-ticker__static" key={part.key}>{part.char}</span>)}</span>
  </span>;
}
