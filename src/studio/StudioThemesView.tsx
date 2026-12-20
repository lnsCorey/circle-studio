import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Save,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  adjustHexBrightness,
  BUILT_IN_STUDIO_THEMES,
  computeContrastRatio,
  pickContrastInk,
  StudioThemeBaseMode,
  StudioThemeColors,
  StudioThemeCorners,
  StudioThemeDefinition,
  StudioThemeDensity,
  StudioThemeFont,
  StudioThemeFontSize,
  StudioThemeSelection,
  WEBRING_DARK_THEME,
  WEBRING_LIGHT_THEME,
} from './studioThemes';

export interface StudioThemesViewProps {
  selection: StudioThemeSelection;
  activeTheme: StudioThemeDefinition;
  customThemes: StudioThemeDefinition[];
  onSelectTheme: (selection: StudioThemeSelection) => void;
  onLivePreviewTheme: (theme: StudioThemeDefinition) => void;
  onSaveCustomTheme: (theme: Omit<StudioThemeDefinition, 'id' | 'builtIn'> & { id?: string }) => void;
  onDeleteCustomTheme: (id: string) => void;
}

export const StudioThemesView: React.FC<StudioThemesViewProps> = ({
  selection,
  activeTheme,
  customThemes,
  onSelectTheme,
  onLivePreviewTheme,
  onSaveCustomTheme,
  onDeleteCustomTheme,
}) => {
  const [draft, setDraft] = useState<StudioThemeDefinition>(activeTheme);
  const [saveName, setSaveName] = useState('');
  const [saveDesc, setSaveDesc] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    setDraft(activeTheme);
  }, [activeTheme.id, selection]);

  const updateDraft = (patch: Partial<StudioThemeDefinition>) => {
    const next: StudioThemeDefinition = { ...draft, ...patch };
    setDraft(next);
    onLivePreviewTheme(next);
  };

  const updateColor = (key: keyof StudioThemeColors, value: string) => {
    const nextColors: StudioThemeColors = { ...draft.colors, [key]: value.toLowerCase() };
    if (key === 'surfaceElevated') {
      nextColors.hover = adjustHexBrightness(value, draft.baseMode === 'dark' ? 14 : -14);
    }
    updateDraft({ colors: nextColors });
  };

  const handleResetToBase = (mode: StudioThemeBaseMode) => {
    const base = mode === 'light' ? WEBRING_LIGHT_THEME : WEBRING_DARK_THEME;
    setDraft(base);
    onLivePreviewTheme(base);
    setStatusMessage(`Reset editor to ${base.name} defaults.`);
  };

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = saveName.trim();
    if (!trimmed) return;
    onSaveCustomTheme({
      name: trimmed,
      description: saveDesc.trim(),
      baseMode: draft.baseMode,
      colors: draft.colors,
      font: draft.font,
      fontSize: draft.fontSize,
      corners: draft.corners,
      density: draft.density,
    });
    setSaveName('');
    setSaveDesc('');
    setStatusMessage(`Saved "${trimmed}" and applied it to Circle Studio.`);
  };

  const textOnBg = computeContrastRatio(draft.colors.text, draft.colors.bg);
  const textOnSurface = computeContrastRatio(draft.colors.text, draft.colors.surface);
  const accentInk = pickContrastInk(draft.colors.accent);
  const accentContrast = computeContrastRatio(accentInk, draft.colors.accent);

  const handleAutoFixTextContrast = () => {
    const useLightInk = computeContrastRatio('#f0f8ff', draft.colors.surface) >= computeContrastRatio('#000033', draft.colors.surface);
    updateDraft({
      colors: {
        ...draft.colors,
        text: useLightInk ? '#f0f8ff' : '#000033',
        textMuted: useLightInk ? '#a5b8d9' : '#3b4a75',
      },
    });
    setStatusMessage('Adjusted primary and muted text colors for WCAG AAA contrast.');
  };

  const colorFields: Array<{ key: keyof StudioThemeColors; label: string; group: 'surface' | 'text' | 'brand' }> = [
    { key: 'bg', label: 'App Background', group: 'surface' },
    { key: 'surface', label: 'Cards & Sidebar', group: 'surface' },
    { key: 'surfaceElevated', label: 'Inputs & Controls', group: 'surface' },
    { key: 'border', label: 'Primary Borders', group: 'surface' },
    { key: 'borderStrong', label: 'Strong Borders', group: 'surface' },
    { key: 'text', label: 'Primary Text', group: 'text' },
    { key: 'textMuted', label: 'Muted Text', group: 'text' },
    { key: 'accent', label: 'Primary Accent', group: 'brand' },
    { key: 'highlight', label: 'Corona / Highlight', group: 'brand' },
    { key: 'success', label: 'Success (Green)', group: 'brand' },
    { key: 'warning', label: 'Warning (Yellow)', group: 'brand' },
    { key: 'danger', label: 'Danger (Red)', group: 'brand' },
  ];

  const renderSwatchStrip = (c: StudioThemeColors) => (
    <div
      aria-hidden="true"
      className="inline-flex items-center gap-1 p-1 rounded-lg border shrink-0"
      style={{ background: c.bg, borderColor: c.borderStrong }}
    >
      {[c.surface, c.accent, c.highlight, c.success, c.warning, c.danger].map((hex, i) => (
        <span
          key={i}
          className="w-3.5 h-3.5 rounded-sm border border-black/20"
          style={{ background: hex }}
        />
      ))}
    </div>
  );

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
          <Palette className="w-6 h-6 text-cyan-400" aria-hidden="true" />
          <span>Studio Themes</span>
        </h1>
        <p className="text-sm text-slate-400">
          Customize the look and feel of Circle Studio itself. Themes apply to this Studio install across all personas and never alter your published static sites.
        </p>
      </header>

      {statusMessage && (
        <p
          role="status"
          aria-live="polite"
          className="text-xs px-3.5 py-2 rounded-xl bg-slate-900 border border-indigo-500/40 text-indigo-300"
        >
          {statusMessage}
        </p>
      )}

      {/* Section 1: Theme Gallery */}
      <section aria-labelledby="studio-themes-gallery-heading" className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="studio-themes-gallery-heading" className="text-base font-bold">
              Available Studio Themes
            </h2>
            <p className="text-xs text-slate-400">
              Choose Webring Dark, Webring Light, System (Auto), or any custom theme you&apos;ve saved.
            </p>
          </div>
          <span className="text-xs text-slate-400">
            Active: <strong className="text-slate-100">{selection === 'system' ? `System (${activeTheme.name})` : activeTheme.name}</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Built-in Webring Dark & Webring Light */}
          {BUILT_IN_STUDIO_THEMES.map((t) => {
            const isActive = selection === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  onSelectTheme(t.id);
                  setDraft(t);
                  setStatusMessage(`Switched to ${t.name}.`);
                }}
                className={`text-left p-4 rounded-xl border transition space-y-2.5 ${
                  isActive
                    ? 'border-indigo-400 bg-slate-800/80 shadow-md'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold text-sm inline-flex items-center gap-1.5">
                    {t.baseMode === 'dark' ? (
                      <Moon className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                    ) : (
                      <Sun className="w-4 h-4 text-amber-300" aria-hidden="true" />
                    )}
                    <span>{t.name}</span>
                  </span>
                  {isActive && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />}
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{t.description}</p>
                {renderSwatchStrip(t.colors)}
              </button>
            );
          })}

          {/* System Auto */}
          <button
            type="button"
            aria-pressed={selection === 'system'}
            onClick={() => {
              onSelectTheme('system');
              setStatusMessage('Studio now follows your OS light/dark theme automatically.');
            }}
            className={`text-left p-4 rounded-xl border transition space-y-2.5 ${
              selection === 'system'
                ? 'border-indigo-400 bg-slate-800/80 shadow-md'
                : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="font-bold text-sm inline-flex items-center gap-1.5">
                <Monitor className="w-4 h-4 text-indigo-400" aria-hidden="true" />
                <span>System (Auto)</span>
              </span>
              {selection === 'system' && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />}
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Automatically switches between Webring Light and Webring Dark to match your operating system.
            </p>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span>Follows OS appearance</span>
            </div>
          </button>
        </div>

        {/* Saved Custom Themes */}
        {customThemes.length > 0 && (
          <div className="pt-2 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Your Saved Custom Themes ({customThemes.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {customThemes.map((t) => {
                const isActive = selection === t.id;
                return (
                  <div
                    key={t.id}
                    className={`p-3.5 rounded-xl border flex items-start justify-between gap-3 ${
                      isActive ? 'border-indigo-400 bg-slate-800/80' : 'border-slate-800 bg-slate-950/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTheme(t.id);
                        setDraft(t);
                        setStatusMessage(`Applied custom theme "${t.name}".`);
                      }}
                      className="flex-1 text-left min-w-0 space-y-1.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm truncate">{t.name}</span>
                        <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-semibold">
                          {t.baseMode}
                        </span>
                        {isActive && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />}
                      </div>
                      {t.description && <p className="text-xs text-slate-400 truncate">{t.description}</p>}
                      {renderSwatchStrip(t.colors)}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteCustomTheme(t.id);
                        setStatusMessage(`Deleted custom theme "${t.name}".`);
                      }}
                      aria-label={`Delete ${t.name}`}
                      title={`Delete ${t.name}`}
                      className="p-1.5 rounded-lg text-rose-300 hover:bg-slate-800 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Section 2: Live Theme Customizer */}
      <section aria-labelledby="studio-theme-editor-heading" className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="studio-theme-editor-heading" className="text-base font-bold">
              Customize Colors &amp; Visual Style
            </h2>
            <p className="text-xs text-slate-400">
              Changes preview live across Studio. Give your customized palette a name below to save it as a reusable theme.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleResetToBase('dark')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset to Webring Dark</span>
            </button>
            <button
              type="button"
              onClick={() => handleResetToBase('light')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset to Webring Light</span>
            </button>
          </div>
        </div>

        {/* Live WCAG Contrast Strip */}
        <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-300">WCAG Contrast:</span>
            <span
              className={`px-2 py-0.5 rounded-full font-semibold ${
                textOnBg >= 7 ? 'bg-emerald-500/15 text-emerald-300' : textOnBg >= 4.5 ? 'bg-cyan-500/15 text-cyan-300' : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              Text on Bg: {textOnBg.toFixed(1)}:1 ({textOnBg >= 7 ? 'AAA' : textOnBg >= 4.5 ? 'AA' : 'Low'})
            </span>
            <span
              className={`px-2 py-0.5 rounded-full font-semibold ${
                textOnSurface >= 7 ? 'bg-emerald-500/15 text-emerald-300' : textOnSurface >= 4.5 ? 'bg-cyan-500/15 text-cyan-300' : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              Text on Cards: {textOnSurface.toFixed(1)}:1 ({textOnSurface >= 7 ? 'AAA' : textOnSurface >= 4.5 ? 'AA' : 'Low'})
            </span>
            <span
              className={`px-2 py-0.5 rounded-full font-semibold ${
                accentContrast >= 4.5 ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              Accent Button: {accentContrast.toFixed(1)}:1
            </span>
          </div>
          {(textOnBg < 4.5 || textOnSurface < 4.5) && (
            <button
              type="button"
              onClick={handleAutoFixTextContrast}
              className="text-xs font-semibold text-amber-300 hover:underline"
            >
              Auto-fix text contrast →
            </button>
          )}
        </div>

        {/* Color Pickers Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {colorFields.map(({ key, label }) => (
            <label
              key={key}
              className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 text-xs"
            >
              <div className="min-w-0">
                <span className="block font-semibold text-slate-200 truncate">{label}</span>
                <span className="block text-[11px] font-mono text-slate-400">{draft.colors[key]}</span>
              </div>
              <input
                type="color"
                aria-label={label}
                value={draft.colors[key]}
                onChange={(e) => updateColor(key, e.target.value)}
                className="w-9 h-7 rounded-lg bg-transparent border border-slate-700 cursor-pointer shrink-0"
              />
            </label>
          ))}
        </div>

        {/* Typography & Visual Style Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-slate-300">Base Mode</span>
            <select
              value={draft.baseMode}
              onChange={(e) => updateDraft({ baseMode: e.target.value as StudioThemeBaseMode })}
              className="w-full px-2.5 py-2 rounded-xl border text-xs"
            >
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-slate-300">App Font</span>
            <select
              value={draft.font}
              onChange={(e) => updateDraft({ font: e.target.value as StudioThemeFont })}
              className="w-full px-2.5 py-2 rounded-xl border text-xs"
            >
              <option value="system">System Default</option>
              <option value="sans">Clean Sans</option>
              <option value="rounded">Rounded</option>
              <option value="serif">Editorial Serif</option>
              <option value="mono">Monospace</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-slate-300">UI Text Size</span>
            <select
              value={draft.fontSize}
              onChange={(e) => updateDraft({ fontSize: e.target.value as StudioThemeFontSize })}
              className="w-full px-2.5 py-2 rounded-xl border text-xs"
            >
              <option value="compact">Compact</option>
              <option value="default">Default</option>
              <option value="comfortable">Comfortable</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-slate-300">Corners</span>
            <select
              value={draft.corners}
              onChange={(e) => updateDraft({ corners: e.target.value as StudioThemeCorners })}
              className="w-full px-2.5 py-2 rounded-xl border text-xs"
            >
              <option value="rounded">Rounded (Default)</option>
              <option value="sharp">Sharp</option>
              <option value="soft">Extra Soft</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-slate-300">Density</span>
            <select
              value={draft.density}
              onChange={(e) => updateDraft({ density: e.target.value as StudioThemeDensity })}
              className="w-full px-2.5 py-2 rounded-xl border text-xs"
            >
              <option value="balanced">Balanced</option>
              <option value="compact">Compact</option>
              <option value="spacious">Spacious</option>
            </select>
          </label>
        </div>

        {/* Save as New Theme Form */}
        <form
          onSubmit={handleSaveSubmit}
          className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
        >
          <div className="flex-1 space-y-1">
            <label htmlFor="studio-theme-save-name" className="block text-xs font-semibold text-slate-300">
              Save Customized Palette as New Studio Theme
            </label>
            <input
              id="studio-theme-save-name"
              type="text"
              required
              maxLength={60}
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="Theme name (e.g. Midnight Braid, High-Contrast Navy)"
              className="w-full px-3 py-2 rounded-xl border text-xs"
            />
          </div>
          <div className="flex-1 space-y-1">
            <label htmlFor="studio-theme-save-desc" className="block text-xs font-semibold text-slate-300">
              Description (optional)
            </label>
            <input
              id="studio-theme-save-desc"
              type="text"
              maxLength={180}
              value={saveDesc}
              onChange={(e) => setSaveDesc(e.target.value)}
              placeholder="Short note about this theme"
              className="w-full px-3 py-2 rounded-xl border text-xs"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shrink-0"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Save Theme</span>
          </button>
        </form>
      </section>
    </div>
  );
};
