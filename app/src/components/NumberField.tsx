'use client';
import { useState, type InputHTMLAttributes } from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: number | null;
  scale?: number;
  digits?: number;
  valid?: (n: number) => boolean;
  onValue: (n: number | null) => void;
  allowEmpty?: boolean;
};

/** Number input that can be cleared and retyped: invalid drafts stay on screen, marked invalid,
 * and are not committed; the stored value is shown again when the field loses focus. */
export default function NumberField({
  value,
  scale = 1,
  digits = 3,
  valid = Number.isFinite,
  onValue,
  allowEmpty = false,
  onBlur,
  className,
  ...rest
}: Props) {
  const [draft, setDraft] = useState<string | null>(null),
    [bad, setBad] = useState(false);
  const shown =
    value === null || !Number.isFinite(value)
      ? ''
      : String(Number((value / scale).toFixed(digits)));
  return (
    <input
      {...rest}
      type="number"
      step="any"
      value={draft ?? shown}
      aria-invalid={bad || undefined}
      className={[className, bad && 'invalid'].filter(Boolean).join(' ') || undefined}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        if (text === '') {
          setBad(!allowEmpty);
          if (allowEmpty) onValue(null);
          return;
        }
        const n = e.target.valueAsNumber * scale,
          ok = Number.isFinite(n) && valid(n);
        setBad(!ok);
        if (ok) onValue(n);
      }}
      onBlur={(e) => {
        setDraft(null);
        setBad(false);
        onBlur?.(e);
      }}
    />
  );
}
