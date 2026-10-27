/** Display units. Lengths are stored in mm; the user's unit only changes what is shown and typed. */
export type Unit='mm'|'in';
export const unitScale=(unit:Unit)=>unit==='in'?25.4:1;
/** Digits shown when editing a length. */
export const inputDigits=(unit:Unit)=>unit==='in'?4:3;
/** A length in the user's unit, without trailing zeros (e.g. "4.724", "120"). */
export function length(mm:number,unit:Unit,digits=unit==='in'?3:1){return String(Number((mm/unitScale(unit)).toFixed(digits)))}
/** Snap steps in mm: metric steps, or common fractions of an inch. */
export const snapSteps=(unit:Unit)=>unit==='in'?[0,25.4/32,25.4/16,25.4/8,25.4/4]:[0,.5,1,5,10];
export const snapLabel=(mm:number,unit:Unit)=>!mm?'Off':unit==='in'?`1/${Math.round(25.4/mm)} in`:`${mm} mm`;
