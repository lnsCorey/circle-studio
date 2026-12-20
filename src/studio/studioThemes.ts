export type StudioThemeBaseMode = 'dark' | 'light';
export type StudioThemeFont = 'system' | 'sans' | 'rounded' | 'serif' | 'mono';
export type StudioThemeCorners = 'sharp' | 'rounded' | 'soft';
export type StudioThemeFontSize = 'compact' | 'default' | 'comfortable';
export type StudioThemeDensity = 'compact' | 'balanced' | 'spacious';

export interface StudioThemeColors {
  bg: string;
  surface: string;
  surfaceElevated: string;
  hover: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  accent: string;
  highlight: string;
  success: string;
  warning: string;
  danger: string;
}

export interface StudioThemeDefinition {
  id: string;
  name: string;
  description?: string;
  builtIn?: boolean;
  baseMode: StudioThemeBaseMode;
  colors: StudioThemeColors;
  font: StudioThemeFont;
  fontSize: StudioThemeFontSize;
  corners: StudioThemeCorners;
  density: StudioThemeDensity;
}

/** Active theme selection: 'webring-dark' | 'webring-light' | 'system' | custom theme id */
export type StudioThemeSelection = 'webring-dark' | 'webring-light' | 'system' | (string & {});

export const STUDIO_THEME_SELECTION_KEY = 'webring-studio-theme';
export const STUDIO_CUSTOM_THEMES_KEY = 'webring-studio-custom-themes';
export const STUDIO_THEME_DRAFT_KEY = 'webring-studio-theme-draft';

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Built-in Dark theme — anchored on the Circle Studio logo palette:
 * Deep Navy (#000033), Corona Cyan (#66ffff), Braid Blue (#000099),
 * Braid Green (#009900), Braid Yellow (#ffcc33), Braid Red (#990000).
 */
export const WEBRING_DARK_THEME: StudioThemeDefinition = {
  id: 'webring-dark',
  name: 'Dark',
  description: 'Deep logo navy (#000033) with Corona Cyan (#66ffff) highlights and braid brand accents.',
  builtIn: true,
  baseMode: 'dark',
  colors: {
    bg: '#000033',
    surface: '#070a3d',
    surfaceElevated: '#101552',
    hover: '#192066',
    border: '#1e2873',
    borderStrong: '#2c3a94',
    text: '#f0f8ff',
    textMuted: '#a5b8d9',
    accent: '#0055cc',
    highlight: '#66ffff',
    success: '#009900',
    warning: '#ffcc33',
    danger: '#990000',
  },
  font: 'system',
  fontSize: 'default',
  corners: 'rounded',
  density: 'balanced',
};

/**
 * Built-in Light theme — crisp cool navy-tinted paper with exact logo Deep Navy (#000033)
 * ink, Braid Blue (#000099) primary actions, and WCAG AA/AAA braid semantic accents.
 */
export const WEBRING_LIGHT_THEME: StudioThemeDefinition = {
  id: 'webring-light',
  name: 'Light',
  description: 'Crisp navy-tinted paper with #000033 ink, Braid Blue (#000099) accents, and high-contrast braid states.',
  builtIn: true,
  baseMode: 'light',
  colors: {
    bg: '#f2f6ff',
    surface: '#ffffff',
    surfaceElevated: '#e6eeff',
    hover: '#d6e4ff',
    border: '#c5d4f5',
    borderStrong: '#9ab3e8',
    text: '#000033',
    textMuted: '#3b4a75',
    accent: '#000099',
    highlight: '#007a87',
    success: '#009900',
    warning: '#996600',
    danger: '#990000',
  },
  font: 'system',
  fontSize: 'default',
  corners: 'rounded',
  density: 'balanced',
};

export const BUILT_IN_STUDIO_THEMES: StudioThemeDefinition[] = [
  WEBRING_DARK_THEME,
  WEBRING_LIGHT_THEME,
];

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_RE.test(value.trim());
}

export function hexLuminance(hex: string): number {
  if (!isValidHexColor(hex)) return 0;
  const n = parseInt(hex.slice(1), 16);
  const chan = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * chan((n >> 16) & 255) + 0.7152 * chan((n >> 8) & 255) + 0.0722 * chan(n & 255);
}

export function computeContrastRatio(hexA: string, hexB: string): number {
  const l1 = hexLuminance(hexA);
  const l2 = hexLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export function pickContrastInk(bgHex: string): string {
  return computeContrastRatio('#ffffff', bgHex) >= computeContrastRatio('#000033', bgHex)
    ? '#ffffff'
    : '#000033';
}

/** Shifts a hex color slightly lighter or darker for hover states. */
export function adjustHexBrightness(hex: string, delta: number): string {
  if (!isValidHexColor(hex)) return hex;
  const n = parseInt(hex.slice(1), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(((n >> 16) & 255) + delta);
  const g = clamp(((n >> 8) & 255) + delta);
  const b = clamp((n & 255) + delta);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export function sanitizeStudioTheme(
  raw: Partial<StudioThemeDefinition> | null | undefined,
  fallback: StudioThemeDefinition = WEBRING_DARK_THEME
): StudioThemeDefinition {
  const baseMode: StudioThemeBaseMode = raw?.baseMode === 'light' ? 'light' : raw?.baseMode === 'dark' ? 'dark' : fallback.baseMode;
  const base = baseMode === 'light' ? WEBRING_LIGHT_THEME : WEBRING_DARK_THEME;
  const rawColors = (raw?.colors || {}) as Partial<StudioThemeColors>;
  const pick = (k: keyof StudioThemeColors) =>
    isValidHexColor(rawColors[k]) ? rawColors[k]!.trim().toLowerCase() : base.colors[k];

  const allowedFonts: StudioThemeFont[] = ['system', 'sans', 'rounded', 'serif', 'mono'];
  const allowedSizes: StudioThemeFontSize[] = ['compact', 'default', 'comfortable'];
  const allowedCorners: StudioThemeCorners[] = ['sharp', 'rounded', 'soft'];
  const allowedDensities: StudioThemeDensity[] = ['compact', 'balanced', 'spacious'];

  return {
    id: typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : fallback.id,
    name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : fallback.name,
    description: typeof raw?.description === 'string' ? raw.description.trim().slice(0, 180) : '',
    builtIn: Boolean(raw?.builtIn),
    baseMode,
    colors: {
      bg: pick('bg'),
      surface: pick('surface'),
      surfaceElevated: pick('surfaceElevated'),
      hover: pick('hover'),
      border: pick('border'),
      borderStrong: pick('borderStrong'),
      text: pick('text'),
      textMuted: pick('textMuted'),
      accent: pick('accent'),
      highlight: pick('highlight'),
      success: pick('success'),
      warning: pick('warning'),
      danger: pick('danger'),
    },
    font: allowedFonts.includes(raw?.font as StudioThemeFont) ? (raw!.font as StudioThemeFont) : base.font,
    fontSize: allowedSizes.includes(raw?.fontSize as StudioThemeFontSize) ? (raw!.fontSize as StudioThemeFontSize) : base.fontSize,
    corners: allowedCorners.includes(raw?.corners as StudioThemeCorners) ? (raw!.corners as StudioThemeCorners) : base.corners,
    density: allowedDensities.includes(raw?.density as StudioThemeDensity) ? (raw!.density as StudioThemeDensity) : base.density,
  };
}

/** Migrates legacy 'dark' / 'light' storage values cleanly to 'webring-dark' / 'webring-light'. */
export function normalizeThemeSelection(raw: string | null | undefined): StudioThemeSelection {
  if (!raw || raw === 'dark') return 'webring-dark';
  if (raw === 'light') return 'webring-light';
  return raw as StudioThemeSelection;
}

export function loadSavedStudioThemeSelection(): StudioThemeSelection {
  try {
    return normalizeThemeSelection(window.localStorage.getItem(STUDIO_THEME_SELECTION_KEY));
  } catch {
    return 'webring-dark';
  }
}

export function saveStudioThemeSelection(selection: StudioThemeSelection): void {
  try {
    window.localStorage.setItem(STUDIO_THEME_SELECTION_KEY, selection);
  } catch {
    // ignore storage errors
  }
}

export function loadCustomStudioThemes(): StudioThemeDefinition[] {
  try {
    const raw = window.localStorage.getItem(STUDIO_CUSTOM_THEMES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Partial<StudioThemeDefinition> => Boolean(item) && typeof item === 'object')
      .map((item) => sanitizeStudioTheme({ ...item, builtIn: false }));
  } catch {
    return [];
  }
}

export function persistCustomStudioThemes(themes: StudioThemeDefinition[]): void {
  try {
    window.localStorage.setItem(STUDIO_CUSTOM_THEMES_KEY, JSON.stringify(themes));
  } catch {
    // ignore storage errors
  }
}

export function saveCustomStudioTheme(
  existing: StudioThemeDefinition[],
  input: Omit<StudioThemeDefinition, 'id' | 'builtIn'> & { id?: string }
): { saved: StudioThemeDefinition; list: StudioThemeDefinition[] } {
  const trimmedName = (input.name || '').trim().slice(0, 60);
  if (!trimmedName) throw new Error('Theme name is required.');
  const existingIdx = input.id
    ? existing.findIndex((t) => t.id === input.id)
    : existing.findIndex((t) => t.name.toLowerCase() === trimmedName.toLowerCase());
  const id =
    existingIdx >= 0
      ? existing[existingIdx].id
      : `studio-custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const saved = sanitizeStudioTheme({
    ...input,
    id,
    name: trimmedName,
    builtIn: false,
  });
  const list = [...existing];
  if (existingIdx >= 0) {
    list[existingIdx] = saved;
  } else {
    list.unshift(saved);
  }
  return { saved, list };
}

export function deleteCustomStudioTheme(
  existing: StudioThemeDefinition[],
  id: string
): StudioThemeDefinition[] {
  return existing.filter((t) => t.id !== id);
}

export function resolveEffectiveStudioTheme(
  selection: StudioThemeSelection,
  customThemes: StudioThemeDefinition[],
  systemPrefersLight: boolean
): StudioThemeDefinition {
  if (selection === 'system') {
    return systemPrefersLight ? WEBRING_LIGHT_THEME : WEBRING_DARK_THEME;
  }
  if (selection === 'webring-light') return WEBRING_LIGHT_THEME;
  if (selection === 'webring-dark') return WEBRING_DARK_THEME;
  const match = customThemes.find((t) => t.id === selection);
  return match || WEBRING_DARK_THEME;
}

export function applyStudioThemeToDocument(theme: StudioThemeDefinition): void {
  const root = document.documentElement;
  const c = theme.colors;
  const accentInk = pickContrastInk(c.accent);
  const accentHover = adjustHexBrightness(c.accent, theme.baseMode === 'dark' ? 18 : -16);
  const successText = theme.baseMode === 'dark' ? '#4ade80' : '#007a00';
  const dangerText = theme.baseMode === 'dark' ? '#f87171' : c.danger;
  const warningText = theme.baseMode === 'dark' ? c.warning : '#8a5a00';
  const textSecondary = theme.baseMode === 'dark' ? '#d4e3f8' : '#1b264f';

  root.dataset.theme = theme.baseMode;
  root.dataset.studioThemeId = theme.id;
  root.dataset.studioFont = theme.font;
  root.dataset.studioSize = theme.fontSize;
  root.dataset.studioCorners = theme.corners;
  root.dataset.studioDensity = theme.density;

  root.style.setProperty('--st-bg', c.bg);
  root.style.setProperty('--st-surface', c.surface);
  root.style.setProperty('--st-surface-elevated', c.surfaceElevated);
  root.style.setProperty('--st-hover', c.hover);
  root.style.setProperty('--st-border', c.border);
  root.style.setProperty('--st-border-strong', c.borderStrong);
  root.style.setProperty('--st-text', c.text);
  root.style.setProperty('--st-text-secondary', textSecondary);
  root.style.setProperty('--st-text-muted', c.textMuted);
  root.style.setProperty('--st-accent', c.accent);
  root.style.setProperty('--st-accent-hover', accentHover);
  root.style.setProperty('--st-accent-ink', accentInk);
  root.style.setProperty('--st-highlight', c.highlight);
  root.style.setProperty('--st-success', c.success);
  root.style.setProperty('--st-success-text', successText);
  root.style.setProperty('--st-warning', c.warning);
  root.style.setProperty('--st-warning-text', warningText);
  root.style.setProperty('--st-danger', c.danger);
  root.style.setProperty('--st-danger-text', dangerText);
}
