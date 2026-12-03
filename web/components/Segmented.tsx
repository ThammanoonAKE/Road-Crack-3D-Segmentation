"use client";

import ui from "./ui.module.css";

interface Props<T extends string> {
  options: readonly { value: T; label: React.ReactNode; lang?: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
  /** Options as circles, as high as they are wide (the language switch): the thumb is then a circle too. */
  round?: boolean;
}

/**
 * iOS segmented control: a glass track with a glass thumb that slides to the selected option. The options are
 * columns of one width (ui.module.css), so the thumb is one column wide, inside the track's 3 px, and moved by whole
 * columns: it keeps to its option however the track's size changes. It grows under the mouse as a whole
 * (components/HoverGrow.tsx), not option by option.
 */
export function Segmented<T extends string>({ options, value, onChange, label, className, round }: Props<T>) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));

  return (
    <div
      role="group"
      aria-label={label}
      className={`${ui.segmented} ${round ? ui.round : ""} lg-clear ${className ?? ""}`}
      data-lit="card"
      data-grow-group
    >
      <span
        className={ui.segThumb}
        style={{ width: `calc((100% - 6px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
        aria-hidden
        data-lit="button"
      />
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} lang={o.lang} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
