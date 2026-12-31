import { useEffect, useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type ReactNode } from 'react';
import './otp-input.css';

export type OtpStatus = 'idle'|'verifying'|'error'|'success';
export type OtpInputProps = {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  separator?: boolean|number;
  numeric?: boolean;
  label?: string;
  name?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  status?: OtpStatus;
  errorMessage?: ReactNode;
  clearOnError?: boolean;
  successLabel?: string;
  onResend?: () => void;
  resendIn?: number;
  align?: 'start'|'center';
  className?: string;
};
const normalize=(text:string)=>text.normalize('NFKC').replace(/[\u0660-\u0669]/g,d=>String(d.charCodeAt(0)-0x660)).replace(/[\u06f0-\u06f9]/g,d=>String(d.charCodeAt(0)-0x6f0));
const clock=(seconds:number)=>`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
const prefersReduced=()=>typeof window!=='undefined'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One native field drives the visible code cells, preserving paste and OS one-time-code autofill. */
export default function OtpInput({value,onChange,length=6,separator=false,numeric=true,label='Verification code',name,disabled=false,autoFocus=false,status='idle',errorMessage="That code didn't work. Try again.",clearOnError=true,successLabel='Verified',onResend,resendIn=30,align='start',className}:OtpInputProps){
  const count=Number.isFinite(length)?Math.min(24,Math.max(1,Math.floor(length))):6;
  const id=useId();
  const clean=(raw:string)=>Array.from(normalize(raw)).reduce((out,char)=>{const allowed=numeric?/^[0-9]$/.test(char):/^[a-z0-9]$/i.test(char);return allowed&&out.length<count?out+(numeric?char:char.toUpperCase()):out;},'');
  const code=clean(value);
  const input=useRef<HTMLInputElement>(null),slots=useRef<HTMLDivElement>(null),ring=useRef<HTMLSpanElement>(null),boxRefs=useRef<(HTMLSpanElement|null)[]>([]),timers=useRef<number[]>([]);
  const [index,setIndex]=useState(Math.min(code.length,count-1)),[focused,setFocused]=useState(false),[left,setLeft]=useState(Number.isFinite(resendIn)&&resendIn>0?Math.floor(resendIn):0),[announce,setAnnounce]=useState(''),[clearing,setClearing]=useState(false);
  const previousStatus=useRef(status),previousCode=useRef(code),stamp=useRef(0);
  const changedAt=useRef<number[]>([]),delayBy=useRef<number[]>([]);
  if(previousCode.current!==code){const chars=[...code],before=[...previousCode.current],changed=chars.map((character,i)=>character!==before[i]),first=changed.indexOf(true),bulk=changed.filter(Boolean).length>1;changed.forEach((didChange,i)=>{if(didChange){changedAt.current[i]=++stamp.current;delayBy.current[i]=bulk?(i-first)*45:0;}});previousCode.current=code;}
  const active=Math.min(index,code.length,count-1),busy=status==='verifying'||status==='success',readOnly=busy||disabled;
  const separatorAt=separator===true?Math.floor(count/2):typeof separator==='number'?Math.floor(separator):0;
  const showRing=!busy&&!disabled&&(focused||(code.length>0&&code.length<count));
  const setCode=(raw:string)=>onChange(clean(raw));
  const syncSelection=()=>{const el=input.current;if(!el||document.activeElement!==el)return;const position=Math.min(active,code.length,count-1);el.setSelectionRange(position<code.length?position:position,position<code.length?position+1:position);};
  useLayoutEffect(()=>{const target=boxRefs.current[active],outline=ring.current;if(target&&outline){outline.style.width=`${target.offsetWidth}px`;outline.style.height=`${target.offsetHeight}px`;outline.style.transform=`translate(${target.offsetLeft}px,${target.offsetTop}px)`;}syncSelection();});
  useEffect(()=>{if(autoFocus)input.current?.focus({preventScroll:true});},[autoFocus]);
  useEffect(()=>{const observer=new ResizeObserver(()=>{const target=boxRefs.current[active],outline=ring.current;if(target&&outline){outline.style.width=`${target.offsetWidth}px`;outline.style.height=`${target.offsetHeight}px`;outline.style.transform=`translate(${target.offsetLeft}px,${target.offsetTop}px)`;}});if(slots.current)observer.observe(slots.current);return()=>observer.disconnect();},[active]);
  useEffect(()=>{const before=previousStatus.current;previousStatus.current=status;if(before===status)return;if(status==='verifying')setAnnounce('Verifying code');if(status==='success')setAnnounce(successLabel);if(status!=='error')return;setAnnounce(typeof errorMessage==='string'?errorMessage:'That code did not work');if(!prefersReduced())slots.current?.animate([{transform:'none'},{transform:'translateX(-6px)'},{transform:'translateX(5px)'},{transform:'translateX(-3px)'},{transform:'none'}],{duration:380,easing:'ease-out'});if(clearOnError){setClearing(true);const t1=window.setTimeout(()=>setClearing(false),350),t2=window.setTimeout(()=>onChange(''),600);timers.current.push(t1,t2);return()=>{window.clearTimeout(t1);window.clearTimeout(t2);};}},[status]);
  useEffect(()=>()=>timers.current.forEach(window.clearTimeout),[]);
  useEffect(()=>{if(left<=0)return;const timer=window.setTimeout(()=>setLeft(value=>Math.max(0,value-1)),1000);return()=>window.clearTimeout(timer);},[left]);
  const paste=(event:ClipboardEvent<HTMLInputElement>)=>{event.preventDefault();if(readOnly)return;const pasted=clean(event.clipboardData.getData('text'));if(!pasted)return;if(pasted.length>=count){onChange(pasted.slice(0,count));setIndex(count-1);return;}onChange((code.slice(0,active)+pasted+code.slice(active+pasted.length)).slice(0,count));setIndex(Math.min(active+pasted.length,count-1));};
  const resend=()=>{if(!onResend||left>0||disabled||busy)return;onResend();setLeft(Math.max(0,Math.floor(resendIn)));setAnnounce('A new code is on its way');};
  return <div className={['ui-otp',className].filter(Boolean).join(' ')} data-status={status} data-align={align} data-error={status==='error'||undefined} data-disabled={disabled||undefined}>
    <label className="ui-otp__label" htmlFor={id}>{label}</label>
    <div className="ui-otp__field"><div ref={slots} className="ui-otp__slots" dir="ltr" data-clearing={clearing||undefined} style={{'--otp-count':count,'--otp-sep':separatorAt>0&&separatorAt<count?'8px':'0px'} as CSSProperties}>
      {Array.from({length:count},(_,cell)=> <span key={cell} ref={node=>{boxRefs.current[cell]=node;}} className="ui-otp__slot" data-filled={Boolean(code[cell])||undefined} data-separate={separatorAt>0&&separatorAt<count&&cell===separatorAt||undefined} style={{'--otp-i':cell} as CSSProperties} aria-hidden="true">{code[cell]&&<span key={changedAt.current[cell]} className="ui-otp__digit" style={{animationDelay:`${delayBy.current[cell]??0}ms`}}>{code[cell]}</span>}</span>)}
      <span ref={ring} className="ui-otp__ring" data-show={showRing||undefined} aria-hidden="true"><span className="ui-otp__caret" data-show={focused&&!code[active]&&!readOnly||undefined}/></span>
      <span className="ui-otp__success" aria-hidden="true"><span><b>✓</b>{successLabel}</span></span>
      <input ref={input} id={id} className="ui-otp__input" name={name} type="text" value={code} inputMode={numeric?'numeric':'text'} pattern={numeric?'[0-9]*':undefined} autoComplete="one-time-code" autoCapitalize={numeric?'off':'characters'} autoCorrect="off" spellCheck={false} enterKeyHint="done" maxLength={count*2} required disabled={disabled} readOnly={readOnly} autoFocus={autoFocus} aria-label={`${label}, ${count} ${numeric?'digits':'characters'}`} aria-invalid={status==='error'||undefined} aria-describedby={status==='error'?`${id}-error`:undefined} onChange={event=>setCode(event.currentTarget.value)} onPaste={paste} onFocus={()=>{setFocused(true);requestAnimationFrame(syncSelection);}} onBlur={()=>setFocused(false)} onPointerUp={event=>{const x=event.clientX;let cell=boxRefs.current.findIndex(box=>box&&x<box.getBoundingClientRect().right);if(cell<0)cell=count-1;setIndex(Math.min(cell,code.length,count-1));requestAnimationFrame(syncSelection);}} onKeyDown={event=>{const last=Math.min(code.length,count-1);const moves:Record<string,number>={ArrowLeft:active-1,ArrowRight:active+1,Home:0,End:last,ArrowUp:0,ArrowDown:last};if(event.key in moves&&!event.shiftKey&&!event.metaKey){event.preventDefault();setIndex(Math.max(0,Math.min(moves[event.key],last)));}}}/>
    </div></div>
    <div className="ui-otp__message" data-show={status==='error'||undefined}><p id={`${id}-error`}>{errorMessage}</p></div>
    {onResend&&<div className="ui-otp__resend"><span>Didn't get a code?</span>{left>0?<span>Resend in <b>{clock(left)}</b></span>:<button type="button" onClick={resend} disabled={disabled||busy}>Resend code</button>}</div>}
    <span className="ui-otp__live" aria-live="polite">{announce}</span>
  </div>;
}
