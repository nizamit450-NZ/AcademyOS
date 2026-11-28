import type { ColorMode, SidebarStyle, TenantThemeSettings, ThemePreset } from '../types/domain';

export interface ThemePresetMeta {
  id: ThemePreset;
  label: string;
  description: string;
  primarySwatch: string;
  accentSwatch: string;
}

export const THEME_PRESETS: ThemePresetMeta[] = [
  {
    id: 'ocean-blue',
    label: 'Ocean Blue',
    description: 'Crisp institutional blue with cool slate surfaces',
    primarySwatch: '#1d4ed8',
    accentSwatch: '#0284c7',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    description: 'Calm botanical green for modern education teams',
    primarySwatch: '#047857',
    accentSwatch: '#0d9488',
  },
  {
    id: 'violet',
    label: 'Violet',
    description: 'Refined deep indigo-violet with high clarity',
    primarySwatch: '#6d28d9',
    accentSwatch: '#7c3aed',
  },
  {
    id: 'slate',
    label: 'Slate',
    description: 'Monochrome executive graphite with zero visual noise',
    primarySwatch: '#1e293b',
    accentSwatch: '#475569',
  },
  {
    id: 'warm-sand',
    label: 'Warm Sand',
    description: 'Warm parchment neutrals paired with burnt sienna',
    primarySwatch: '#9a3412',
    accentSwatch: '#b45309',
  },
];

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const cleaned = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return {
    r: parseInt(cleaned.slice(0, 2), 16),
    g: parseInt(cleaned.slice(2, 4), 16),
    b: parseInt(cleaned.slice(4, 6), 16),
  };
}

function getContrastTextColor(hex: string): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return '#ffffff';
  const luminance = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  return luminance > 0.6 ? '#0f172a' : '#ffffff';
}

function darkenHex(hex: string, amount = 0.14): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const f = 1 - amount;
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n * f))).toString(16).padStart(2, '0');
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

function resolveIsDark(mode: ColorMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyTenantThemeToDocument(theme: Partial<TenantThemeSettings> | null | undefined): void {
  const root = document.documentElement;
  const preset: ThemePreset = theme?.preset || 'ocean-blue';
  const colorMode: ColorMode = theme?.colorMode || 'light';
  const sidebarStyle: SidebarStyle = theme?.sidebarStyle || 'light';
  const density = theme?.tableDensity || 'comfortable';

  root.setAttribute('data-theme', preset);
  root.setAttribute('data-sidebar-style', sidebarStyle);
  root.setAttribute('data-density', density);

  const isDark = resolveIsDark(colorMode);
  root.classList.toggle('dark', isDark);

  // Clear custom overrides first so switching away from 'custom' restores preset tokens cleanly
  const customProps = [
    '--color-primary',
    '--color-primary-hover',
    '--color-primary-soft',
    '--color-primary-fg',
    '--color-accent-token',
    '--color-accent-soft-token',
  ];
  for (const prop of customProps) {
    root.style.removeProperty(prop);
  }

  if (preset === 'custom' && theme?.primaryColor) {
    const primary = theme.primaryColor;
    const accent = theme.accentColor || primary;
    const pRgb = hexToRgb(primary);
    const aRgb = hexToRgb(accent);
    root.style.setProperty('--color-primary', primary);
    root.style.setProperty('--color-primary-hover', darkenHex(primary, 0.15));
    root.style.setProperty('--color-primary-fg', getContrastTextColor(primary));
    if (pRgb) {
      root.style.setProperty(
        '--color-primary-soft',
        `rgba(${pRgb.r}, ${pRgb.g}, ${pRgb.b}, ${isDark ? 0.18 : 0.1})`
      );
    }
    root.style.setProperty('--color-accent-token', accent);
    if (aRgb) {
      root.style.setProperty(
        '--color-accent-soft-token',
        `rgba(${aRgb.r}, ${aRgb.g}, ${aRgb.b}, ${isDark ? 0.18 : 0.1})`
      );
    }
  }
}

export function resetDocumentThemeToPlatformDefault(): void {
  applyTenantThemeToDocument({
    preset: 'ocean-blue',
    sidebarStyle: 'light',
    colorMode: 'light',
    tableDensity: 'comfortable',
  });
}
