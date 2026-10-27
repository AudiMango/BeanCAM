'use client';
import {useState,type InputHTMLAttributes} from 'react';

type Props=Omit<InputHTMLAttributes<HTMLInputElement>,'value'|'onChange'|'type'>&{
 value:number|null,scale?:number,digits?:number,valid?:(n:number)=>boolean,onValue:(n:number|null)=>void,allowEmpty?:boolean};

/** Number input that can be cleared and retyped: invalid drafts stay on screen and
 * are not committed; the stored value is shown again when the field loses focus. */
export default function NumberField({value,scale=1,digits=3,valid=Number.isFinite,onValue,allowEmpty=false,onBlur,...rest}:Props){
 const [draft,setDraft]=useState<string|null>(null);
 const shown=value===null||!Number.isFinite(value)?'':String(Number((value/scale).toFixed(digits)));
 return <input {...rest} type="number" step="any" value={draft??shown}
  onChange={e=>{const text=e.target.value;setDraft(text);if(text===''){if(allowEmpty)onValue(null);return}const n=e.target.valueAsNumber*scale;if(Number.isFinite(n)&&valid(n))onValue(n)}}
  onBlur={e=>{setDraft(null);onBlur?.(e)}}/>;
}
