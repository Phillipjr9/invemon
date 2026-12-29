import { useEffect, useId, useMemo, useRef, useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import './number-input.css';

type LengthSize = 'sm' | 'md' | 'lg';
export type NumberInputProps = Omit<ComponentPropsWithRef<'input'>, 'type'|'size'|'value'|'defaultValue'|'onChange'|'min'|'max'|'step'|'prefix'> & {
  value?: number | null;
  defaultValue?: number | null;
  onValueChange?: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  largeStep?: number;
  unit?: ReactNode;
  prefix?: ReactNode;
  locale?: string;
  formatOptions?: Intl.NumberFormatOptions;
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  size?: LengthSize;
  inputClassName?: string;
};

const sizes: LengthSize[] = ['sm','md','lg'];
const allowed = /[^\d.,'’\s  \-−%]/g;
const shown = (item: ReactNode) => item != null && typeof item !== 'boolean' && item !== '';
const round = (value: number, step: number) => Number(value.toFixed(Math.min(15, Math.max(10, (String(step).split('.')[1] ?? '').length))));
const separators = (format: Intl.NumberFormat) => {
  const parts = format.formatToParts(-12345.6789);
  return { group: parts.find(p=>p.type==='group')?.value ?? '', decimal: parts.find(p=>p.type==='decimal')?.value ?? '.', decimals: (format.resolvedOptions().minimumFractionDigits ?? 0)>0 };
};

export function NumberInput({
  value, defaultValue = null, onValueChange, min, max, step = 1, largeStep, unit, prefix, locale, formatOptions,
  label, hint, error, optional = false, size = 'md', className, inputClassName, id, name, form, disabled, readOnly,
  placeholder, onKeyDown, onBlur, ref, 'aria-describedby': describedBy, ...rest
}: NumberInputProps) {
  const generatedId = useId();
  const inputId = id ?? `${generatedId}-input`;
  const messageId = `${generatedId}-message`;
  const input = useRef<HTMLInputElement>(null);
  const [internal, setInternal] = useState<number|null>(defaultValue);
  const controlled = value !== undefined;
  const current = controlled ? value : internal;
  const number = current !== null && current !== undefined && Number.isFinite(current) ? current : null;
  const [draft, setDraft] = useState<string|null>(null);
  const formatter = useMemo(()=>new Intl.NumberFormat(locale,formatOptions),[locale,formatOptions]);
  const marks = useMemo(()=>separators(formatter),[formatter]);
  const low = min ?? -Infinity, high = max ?? Infinity;
  const stepSize = step > 0 && Number.isFinite(step) ? step : 1;
  const bigStep = largeStep && largeStep > 0 ? largeStep : stepSize * 10;
  const isPercent = formatOptions?.style === 'percent';
  const display = draft ?? (number === null ? '' : formatter.format(number));
  const message = shown(error) ? error : shown(hint) ? hint : null;
  const invalid = Boolean(error) || rest['aria-invalid'] === true || rest['aria-invalid'] === 'true';
  const clamp = (next:number) => Math.min(high,Math.max(low,next));
  const commit = () => {
    if (draft === null) return;
    let text = draft.replace(/[\s  ]/g,'');
    if (marks.group) text=text.split(marks.group).join('');
    if (marks.decimal!=='.') text=text.split(marks.decimal).join('.');
    const negative=/^[-−]|[-−]$|^\(.*\)$/.test(text);
    text=text.replace(/[^\d.]/g,'');
    setDraft(null);
    if (!text) { update(null); return; }
    if ((text.match(/\./g)?.length??0)>1) return;
    const parsed=Number(text)*(negative?-1:1)/(isPercent?100:1);
    if (Number.isFinite(parsed)) update(clamp(round(parsed,stepSize)));
  };
  const update=(next:number|null)=>{if(!controlled)setInternal(next);if(next!==number)onValueChange?.(next);};
  const nudge=(direction:1|-1,by=stepSize)=>{
    if(disabled||readOnly)return;
    const typed=draft===null?number:(()=>{let text=draft.replace(/[\s  ]/g,'');if(marks.group)text=text.split(marks.group).join('');if(marks.decimal!=='.')text=text.split(marks.decimal).join('.');const sign=/^[-−]|[-−]$/.test(text)?-1:1;text=text.replace(/[^\d.]/g,'');const parsed=Number(text)*sign/(isPercent?100:1);return text&&Number.isFinite(parsed)?parsed:null;})();
    const origin=Number.isFinite(low)?low:0;
    let next:number;
    if(typed===null)next=clamp(origin);
    else if(by!==stepSize){const steps=Math.round((typed+direction*by-origin)/stepSize);next=clamp(round(origin+steps*stepSize,stepSize));}
    else {const grid=(typed-origin)/stepSize;const snapped=direction>0?Math.floor(grid+1e-9)+1:Math.ceil(grid-1e-9)-1;next=clamp(round(origin+snapped*stepSize,stepSize));}
    setDraft(null);if(next===typed){if(draft!==null)update(next);return;}update(next);
  };
  const minReached=number!==null&&number<=low,maxReached=number!==null&&number>=high;
  const hold=useRef<{timer:number;direction:1|-1}|null>(null);
  const stop=()=>{if(hold.current)window.clearTimeout(hold.current.timer);hold.current=null;};
  const nudgeRef=useRef(nudge);nudgeRef.current=nudge;
  const press=(direction:1|-1)=>{stop();nudgeRef.current(direction);let delay=400;const repeat=()=>{const timer=window.setTimeout(()=>{nudgeRef.current(direction);delay=delay>=400?120:Math.max(40,delay*.9);repeat();},delay);hold.current={timer,direction};};repeat();};
  useEffect(()=>stop,[]);
  useEffect(()=>{if(hold.current&&((minReached&&hold.current.direction===-1)||(maxReached&&hold.current.direction===1)))stop();},[minReached,maxReached]);
  const button=(direction:1|-1)=>{
    const blocked=disabled||readOnly||(direction>0?maxReached:minReached);
    return <button type="button" className="ui-number-input__step" tabIndex={-1} aria-label={direction>0?'Increase':'Decrease'} aria-controls={inputId} aria-disabled={blocked||undefined} disabled={disabled} onPointerDown={event=>{if(event.button!==0)return;event.preventDefault();if(!blocked)press(direction);}} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={event=>event.preventDefault()} onClick={event=>{if(event.detail===0&&!blocked)nudge(direction);}}>{direction>0?<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M20 12H4"/></svg>:<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4"/></svg>}</button>;
  };
  const unitText=typeof unit==='string'?unit:'';
  const valueText=number===null?undefined:`${typeof prefix==='string'?prefix:''}${formatter.format(number)}${unitText?` ${unitText}`:''}`;
  return <div className={['ui-number-input',className].filter(Boolean).join(' ')} data-size={sizes.includes(size)?size:'md'} data-invalid={invalid||undefined} data-disabled={disabled||undefined} data-readonly={readOnly||undefined}>
    {label!=null&&<div className="ui-number-input__head"><label className="ui-number-input__label" htmlFor={inputId}>{label}</label>{optional&&<span className="ui-number-input__optional">Optional</span>}</div>}
    <div className="ui-number-input__box" onPointerDown={event=>{if(event.target===input.current||(event.target as HTMLElement).closest('button'))return;event.preventDefault();input.current?.focus();}}>
      {prefix!=null&&<span className="ui-number-input__affix" data-side="start">{prefix}</span>}
      <input {...rest} ref={element=>{input.current=element;if(typeof ref==='function')ref(element);else if(ref)ref.current=element;}} id={inputId} className={['ui-number-input__field',inputClassName].filter(Boolean).join(' ')} type="text" inputMode={low<0?'text':!Number.isInteger(stepSize)||marks.decimals||isPercent?'decimal':'numeric'} role="spinbutton" autoComplete="off" autoCorrect="off" spellCheck={false} value={display} placeholder={placeholder} disabled={disabled} readOnly={readOnly} form={form} aria-label={rest['aria-label']??(typeof placeholder==='string'&&label==null?placeholder:undefined)} aria-valuenow={number??undefined} aria-valuemin={Number.isFinite(low)?low:undefined} aria-valuemax={Number.isFinite(high)?high:undefined} aria-valuetext={valueText} aria-invalid={invalid||undefined} aria-describedby={[describedBy,message?messageId:null].filter(Boolean).join(' ')||undefined} style={{width:`calc(${Math.max(2,(display||placeholder||'').length)}ch + 2px)`,...rest.style}} onChange={event=>setDraft(event.target.value.replace(allowed,''))} onBlur={event=>{commit();onBlur?.(event);}} onKeyDown={event=>{onKeyDown?.(event);if(event.defaultPrevented||event.nativeEvent.isComposing)return;const keys:Record<string,()=>void>={ArrowUp:()=>nudge(1),ArrowDown:()=>nudge(-1),PageUp:()=>nudge(1,bigStep),PageDown:()=>nudge(-1,bigStep),Enter:commit,Escape:()=>setDraft(null)};if(Number.isFinite(low))keys.Home=()=>{setDraft(null);update(low);};if(Number.isFinite(high))keys.End=()=>{setDraft(null);update(high);};const action=keys[event.key];if(!action||readOnly)return;if(event.key==='Escape'&&draft===null)return;if(event.key!=='Enter')event.preventDefault();action();}} />
      {unit!=null&&<span className="ui-number-input__affix" data-side="end">{unit}</span>}
      <span className="ui-number-input__steps">{button(-1)}{button(1)}</span>
    </div>
    {name&&<input type="hidden" name={name} form={form} value={number??''} disabled={disabled}/>}
    {message&&<p id={messageId} className="ui-number-input__message" dir="auto" aria-live={shown(error)?'polite':undefined}>{message}</p>}
  </div>;
}
