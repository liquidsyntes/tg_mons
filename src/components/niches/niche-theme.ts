import type { NicheColor } from '@/lib/types';

export interface NicheColorTheme {
  id: NicheColor;
  label: string;
  dotClass: string;
  badgeClass: string;
  barClass: string;
  borderHoverClass: string;
}

export const NICHE_COLOR_THEMES: Record<NicheColor, NicheColorTheme> = {
  cyan: {
    id: 'cyan',
    label: 'Голубой',
    dotClass: 'bg-cyan-400',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    barClass: 'bg-cyan-400',
    borderHoverClass: 'hover:border-cyan-500/50',
  },
  emerald: {
    id: 'emerald',
    label: 'Изумрудный',
    dotClass: 'bg-emerald-400',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    barClass: 'bg-emerald-400',
    borderHoverClass: 'hover:border-emerald-500/50',
  },
  amber: {
    id: 'amber',
    label: 'Янтарный',
    dotClass: 'bg-amber-400',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    barClass: 'bg-amber-400',
    borderHoverClass: 'hover:border-amber-500/50',
  },
  violet: {
    id: 'violet',
    label: 'Фиолетовый',
    dotClass: 'bg-violet-400',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    barClass: 'bg-violet-400',
    borderHoverClass: 'hover:border-violet-500/50',
  },
  rose: {
    id: 'rose',
    label: 'Рубиновый',
    dotClass: 'bg-rose-400',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    barClass: 'bg-rose-400',
    borderHoverClass: 'hover:border-rose-500/50',
  },
  sky: {
    id: 'sky',
    label: 'Небесный',
    dotClass: 'bg-sky-400',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    barClass: 'bg-sky-400',
    borderHoverClass: 'hover:border-sky-500/50',
  },
};

export const NICHE_COLOR_LIST: NicheColorTheme[] = Object.values(NICHE_COLOR_THEMES);

export function getNicheColorTheme(color: string | null | undefined): NicheColorTheme {
  if (color && color in NICHE_COLOR_THEMES) {
    return NICHE_COLOR_THEMES[color as NicheColor];
  }
  return NICHE_COLOR_THEMES.cyan;
}
