import { Check } from 'lucide-react';
import { HIGHLIGHT_COLORS, type HighlightColor } from '../../types';

export const COLOR_LABELS: Record<HighlightColor, string> = { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink', purple: 'Purple' };
export const colorVar = (c: HighlightColor = 'yellow') => `rgb(var(--hl-${c}))`;

export function ColorSwatches({ value, onPick, size = 26, label = 'Colour' }: { value?: HighlightColor | null; onPick: (c: HighlightColor) => void; size?: number; label?: string }) {
  return (
    <div className="flex items-center gap-1.5" role="radiogroup" aria-label={label}>
      {HIGHLIGHT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={`${label}: ${COLOR_LABELS[c]}`}
          title={COLOR_LABELS[c]}
          onClick={() => onPick(c)}
          className={`grid shrink-0 place-items-center rounded-full border transition-transform hover:scale-110 ${value === c ? 'border-primary ring-2 ring-primary/30' : 'border-ink/15'}`}
          style={{ width: size, height: size, background: colorVar(c) }}
        >
          {value === c && <Check size={size * 0.5} className="text-ink" strokeWidth={2.5} />}
        </button>
      ))}
    </div>
  );
}
