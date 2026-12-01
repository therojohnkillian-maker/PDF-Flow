import { useSettings, FONT_STACKS } from '../../hooks/useSettings';
import type { FontChoice, ReadingTheme } from '../../types';

const THEMES: { id: ReadingTheme; label: string; bg: string; fg: string; accent: string }[] = [
  { id: 'light', label: 'Light', bg: '#FFFEFA', fg: '#242822', accent: '#183C32' },
  { id: 'sepia', label: 'Sepia', bg: '#F1E6CF', fg: '#3B3226', accent: '#3B3226' },
  { id: 'dark', label: 'Dark', bg: '#161A18', fg: '#E4E8E1', accent: '#A8B9A0' },
];
const FONTS: { id: FontChoice; label: string; note: string }[] = [
  { id: 'literata', label: 'Literata', note: 'Serif · default' },
  { id: 'lora', label: 'Lora', note: 'Serif' },
  { id: 'georgia', label: 'Georgia', note: 'System serif' },
  { id: 'inter', label: 'Inter', note: 'Sans-serif' },
];

function Slider({ id, label, value, min, max, step, display, onChange }: { id: string; label: string; value: number; min: number; max: number; step: number; display: string; onChange: (v: number) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-between text-[13px]">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        <span className="tabular-nums text-muted">{display}</span>
      </div>
      <input id={id} type="range" className="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

export function ThemePicker() {
  const { settings, update } = useSettings();
  return (
    <div className="grid grid-cols-3 gap-2.5" role="radiogroup" aria-label="Reading theme">
      {THEMES.map((t) => (
        <button
          key={t.id}
          role="radio"
          aria-checked={settings.theme === t.id}
          onClick={() => update({ theme: t.id })}
          className={`flex flex-col gap-1.5 rounded-xl border-[1.5px] p-3 text-left transition-shadow ${settings.theme === t.id ? 'border-primary ring-[3px] ring-accent/60' : 'border-line'}`}
          style={{ background: t.bg, color: t.fg }}
        >
          <span className="font-serif text-lg leading-none" style={{ color: t.accent }}>
            Aa
          </span>
          <span className="text-[11px] opacity-80">{t.label}</span>
        </button>
      ))}
    </div>
  );
}

export function TypographyControls() {
  const { settings, update, reset } = useSettings();
  return (
    <div className="flex flex-col gap-5">
      <ThemePicker />
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Typeface">
        {FONTS.map((f) => (
          <button
            key={f.id}
            role="radio"
            aria-checked={settings.fontFamily === f.id}
            onClick={() => update({ fontFamily: f.id })}
            className={`rounded-xl border px-3 py-2.5 text-left text-[15px] ${settings.fontFamily === f.id ? 'border-[1.5px] border-primary bg-surface' : 'border-line bg-bg'}`}
            style={{ fontFamily: FONT_STACKS[f.id] }}
          >
            {f.label}
            <span className="mt-0.5 block font-sans text-[11px] text-muted">{f.note}</span>
          </button>
        ))}
      </div>
      <Slider id="t-size" label="Font size" value={settings.fontSize} min={14} max={30} step={1} display={`${settings.fontSize} px`} onChange={(v) => update({ fontSize: v })} />
      <Slider id="t-lh" label="Line spacing" value={settings.lineHeight} min={1.3} max={2.3} step={0.05} display={settings.lineHeight.toFixed(2)} onChange={(v) => update({ lineHeight: v })} />
      <Slider id="t-ps" label="Paragraph spacing" value={settings.paragraphSpacing} min={0} max={2} step={0.1} display={`${settings.paragraphSpacing.toFixed(1)} em`} onChange={(v) => update({ paragraphSpacing: v })} />
      <Slider id="t-w" label="Content width" value={settings.contentWidth} min={45} max={95} step={1} display={`${settings.contentWidth} characters`} onChange={(v) => update({ contentWidth: v })} />
      <Slider id="t-m" label="Margins" value={settings.margins} min={12} max={120} step={4} display={`${settings.margins} px`} onChange={(v) => update({ margins: v })} />
      <div className="flex items-center justify-between text-[13px]">
        <span className="font-medium">Alignment</span>
        <div className="seg" role="radiogroup" aria-label="Text alignment">
          <button role="radio" aria-checked={settings.align === 'left'} onClick={() => update({ align: 'left' })}>
            Left
          </button>
          <button role="radio" aria-checked={settings.align === 'justify'} onClick={() => update({ align: 'justify' })}>
            Justified
          </button>
        </div>
      </div>
      <button className="self-start text-xs font-medium text-muted underline-offset-2 hover:text-primary hover:underline" onClick={reset}>
        Restore default reading settings
      </button>
    </div>
  );
}
