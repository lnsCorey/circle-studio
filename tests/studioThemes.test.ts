import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_STUDIO_THEMES,
  computeContrastRatio,
  deleteCustomStudioTheme,
  normalizeThemeSelection,
  pickContrastInk,
  resolveEffectiveStudioTheme,
  sanitizeStudioTheme,
  saveCustomStudioTheme,
  WEBRING_DARK_THEME,
  WEBRING_LIGHT_THEME,
} from '../src/studio/studioThemes';

describe('Circle Studio Brand Themes & Custom Studio Theme Engine', () => {
  it('anchors Webring Dark and Webring Light on the Webring logo brand palette with WCAG AA+ contrast', () => {
    expect(BUILT_IN_STUDIO_THEMES.map((t) => t.id)).toEqual(['webring-dark', 'webring-light']);

    // Logo brand color tie-ins
    expect(WEBRING_DARK_THEME.colors.bg).toBe('#000033');
    expect(WEBRING_DARK_THEME.colors.highlight).toBe('#66ffff');
    expect(WEBRING_DARK_THEME.colors.success).toBe('#009900');
    expect(WEBRING_DARK_THEME.colors.warning).toBe('#ffcc33');
    expect(WEBRING_DARK_THEME.colors.danger).toBe('#990000');

    expect(WEBRING_LIGHT_THEME.colors.text).toBe('#000033');
    expect(WEBRING_LIGHT_THEME.colors.accent).toBe('#000099');
    expect(WEBRING_LIGHT_THEME.colors.success).toBe('#009900');
    expect(WEBRING_LIGHT_THEME.colors.danger).toBe('#990000');

    // WCAG AA (>= 4.5:1) contrast checks on both built-in themes
    for (const theme of BUILT_IN_STUDIO_THEMES) {
      expect(computeContrastRatio(theme.colors.text, theme.colors.bg)).toBeGreaterThanOrEqual(7);
      expect(computeContrastRatio(theme.colors.text, theme.colors.surface)).toBeGreaterThanOrEqual(7);
      expect(computeContrastRatio(theme.colors.textMuted, theme.colors.surface)).toBeGreaterThanOrEqual(4.5);
      const ink = pickContrastInk(theme.colors.accent);
      expect(computeContrastRatio(ink, theme.colors.accent)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('migrates legacy dark/light selections and resolves system & custom theme IDs safely', () => {
    expect(normalizeThemeSelection('dark')).toBe('webring-dark');
    expect(normalizeThemeSelection('light')).toBe('webring-light');
    expect(normalizeThemeSelection(null)).toBe('webring-dark');
    expect(normalizeThemeSelection('system')).toBe('system');

    expect(resolveEffectiveStudioTheme('system', [], true).id).toBe('webring-light');
    expect(resolveEffectiveStudioTheme('system', [], false).id).toBe('webring-dark');
    expect(resolveEffectiveStudioTheme('missing-id', [], false).id).toBe('webring-dark');
  });

  it('sanitizes invalid hex colors and manages install-local custom theme CRUD', () => {
    const clean = sanitizeStudioTheme({
      name: 'My Custom',
      baseMode: 'dark',
      colors: {
        ...WEBRING_DARK_THEME.colors,
        bg: 'not-a-color; background: red',
        accent: '#66FFFF',
      },
    });
    expect(clean.colors.bg).toBe('#000033'); // fell back safely
    expect(clean.colors.accent).toBe('#66ffff'); // normalized lowercase

    const { saved, list } = saveCustomStudioTheme([], {
      name: 'Ocean Navy',
      description: 'Custom cyan dark theme',
      baseMode: 'dark',
      colors: { ...WEBRING_DARK_THEME.colors, bg: '#001133' },
      font: 'rounded',
      fontSize: 'comfortable',
      corners: 'soft',
      density: 'spacious',
    });
    expect(list.length).toBe(1);
    expect(resolveEffectiveStudioTheme(saved.id, list, false).name).toBe('Ocean Navy');

    // Re-saving same name updates in place
    const updated = saveCustomStudioTheme(list, {
      name: 'Ocean Navy',
      description: 'Updated',
      baseMode: 'dark',
      colors: { ...WEBRING_DARK_THEME.colors, bg: '#002244' },
      font: 'mono',
      fontSize: 'default',
      corners: 'sharp',
      density: 'compact',
    });
    expect(updated.list.length).toBe(1);
    expect(updated.list[0].colors.bg).toBe('#002244');

    const afterDelete = deleteCustomStudioTheme(updated.list, saved.id);
    expect(afterDelete).toEqual([]);
  });
});
