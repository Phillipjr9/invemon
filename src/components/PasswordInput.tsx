import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import './password-input.css';

/** A real password input: preserves native labels, validation and autofill. */
export default function PasswordInput({ onChange, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
 const [visible, setVisible] = useState(false);
 const input = useRef<HTMLInputElement>(null);
 useEffect(() => {
  const form = input.current?.form;
  const conceal = () => setVisible(false);
  form?.addEventListener('reset', conceal);
  return () => form?.removeEventListener('reset', conceal);
 }, []);
 useEffect(() => { if (props.value === '') setVisible(false); }, [props.value]);
 return <span className="password-control">
  <input {...props} ref={input} type={visible ? 'text' : 'password'} onChange={event => { if (!event.target.value) setVisible(false); onChange?.(event); }} />
  <button className="password-visibility" type="button" disabled={props.disabled} aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} onClick={() => setVisible(value => !value)}>
   <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>{visible && <path d="m3 3 18 18"/>}</svg>
  </button>
 </span>;
}
