/**
 * Badge colors an event type can use. Class names are written out in full so
 * Tailwind sees them when it scans the source.
 */
export const EVENT_TYPE_COLORS: Record<string, { cls: string; dot: string; swatch: string }> = {
  amber:   { cls: 'bg-amber-100 text-amber-800 border-amber-300/80',       dot: 'bg-amber-500',   swatch: 'bg-amber-400' },
  yellow:  { cls: 'bg-yellow-100 text-yellow-800 border-yellow-300/80',    dot: 'bg-yellow-500',  swatch: 'bg-yellow-400' },
  orange:  { cls: 'bg-orange-100 text-orange-800 border-orange-300/80',    dot: 'bg-orange-500',  swatch: 'bg-orange-400' },
  red:     { cls: 'bg-red-100 text-red-800 border-red-300/80',             dot: 'bg-red-500',     swatch: 'bg-red-400' },
  rose:    { cls: 'bg-rose-100 text-rose-800 border-rose-300/80',          dot: 'bg-rose-500',    swatch: 'bg-rose-400' },
  pink:    { cls: 'bg-pink-100 text-pink-800 border-pink-300/80',          dot: 'bg-pink-500',    swatch: 'bg-pink-400' },
  fuchsia: { cls: 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300/80', dot: 'bg-fuchsia-500', swatch: 'bg-fuchsia-400' },
  purple:  { cls: 'bg-purple-100 text-purple-800 border-purple-300/80',    dot: 'bg-purple-500',  swatch: 'bg-purple-400' },
  violet:  { cls: 'bg-violet-100 text-violet-800 border-violet-300/80',    dot: 'bg-violet-500',  swatch: 'bg-violet-400' },
  indigo:  { cls: 'bg-indigo-100 text-indigo-800 border-indigo-300/80',    dot: 'bg-indigo-500',  swatch: 'bg-indigo-400' },
  blue:    { cls: 'bg-blue-100 text-blue-800 border-blue-300/80',          dot: 'bg-blue-500',    swatch: 'bg-blue-400' },
  sky:     { cls: 'bg-sky-100 text-sky-800 border-sky-300/80',             dot: 'bg-sky-500',     swatch: 'bg-sky-400' },
  cyan:    { cls: 'bg-cyan-100 text-cyan-800 border-cyan-300/80',          dot: 'bg-cyan-500',    swatch: 'bg-cyan-400' },
  teal:    { cls: 'bg-teal-100 text-teal-800 border-teal-300/80',          dot: 'bg-teal-500',    swatch: 'bg-teal-400' },
  emerald: { cls: 'bg-emerald-100 text-emerald-800 border-emerald-300/80', dot: 'bg-emerald-500', swatch: 'bg-emerald-400' },
  green:   { cls: 'bg-green-100 text-green-800 border-green-300/80',       dot: 'bg-green-500',   swatch: 'bg-green-400' },
  lime:    { cls: 'bg-lime-100 text-lime-800 border-lime-300/80',          dot: 'bg-lime-500',    swatch: 'bg-lime-400' },
  slate:   { cls: 'bg-slate-100 text-slate-800 border-slate-300/80',       dot: 'bg-slate-500',   swatch: 'bg-slate-400' },
};

export const EVENT_TYPE_COLOR_KEYS = Object.keys(EVENT_TYPE_COLORS);

export function eventTypeColor(key?: string | null) {
  return EVENT_TYPE_COLORS[key || ''] || EVENT_TYPE_COLORS.violet;
}

/** The colors the built-in types had when they were hardcoded. */
export const DEFAULT_EVENT_TYPE_COLORS: Record<string, string> = {
  NFL: 'amber',
  MLB: 'blue',
  NBA: 'orange',
  NHL: 'sky',
  WNBA: 'purple',
  MLS: 'emerald',
  'College Football': 'teal',
  Tennis: 'lime',
  WWE: 'red',
  'Monster Jam': 'yellow',
  Disney: 'pink',
  Other: 'violet',
};
