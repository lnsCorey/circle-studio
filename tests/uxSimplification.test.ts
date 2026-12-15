import { describe, expect, it } from 'vitest';
import {
  ADVANCED_ONLY_PUBLISH_SUBTABS,
  ADVANCED_ONLY_TABS,
  STUDIO_COPY,
  fallbackTabForSimpleMode,
  isTabVisibleInMode,
  tCopy,
} from '../src/shared/copy';
import { HOW_DO_I_GUIDES, HOW_IT_WORKS_CARDS } from '../src/studio/TaskFirstHelp';

describe('UX Simplification (Phase 0–2: copy, Simple/Advanced mode, Task-First Help)', () => {
  it('provides plain-language simple labels and explanations for every copy key', () => {
    for (const [key, entry] of Object.entries(STUDIO_COPY)) {
      expect(entry.simple.trim().length, `${key}.simple`).toBeGreaterThan(0);
      expect(entry.advanced.trim().length, `${key}.advanced`).toBeGreaterThan(0);
      expect(entry.explain.trim().length, `${key}.explain`).toBeGreaterThan(10);
      expect(tCopy(key as keyof typeof STUDIO_COPY, 'simple')).toBe(entry.simple);
      expect(tCopy(key as keyof typeof STUDIO_COPY, 'advanced')).toBe(entry.advanced);
    }
  });

  it('hides developer/agent-persona tabs in Simple mode while keeping Connect AI Assistant accessible', () => {
    for (const tab of ADVANCED_ONLY_TABS) {
      expect(isTabVisibleInMode(tab, 'simple')).toBe(false);
      expect(isTabVisibleInMode(tab, 'advanced')).toBe(true);
    }
    // Core everyday tabs + Connect AI Assistant (mcp) remain visible in Simple mode
    for (const tab of ['feed', 'items', 'albums', 'friends', 'communities', 'profile', 'preview', 'publish', 'help', 'mcp', 'data']) {
      expect(isTabVisibleInMode(tab, 'simple')).toBe(true);
    }
    expect(ADVANCED_ONLY_PUBLISH_SUBTABS.has('analytics')).toBe(true);
    expect(ADVANCED_ONLY_PUBLISH_SUBTABS.has('adsense')).toBe(true);
    expect(ADVANCED_ONLY_PUBLISH_SUBTABS.has('deploy')).toBe(false);
  });

  it('falls back cleanly when switching from Advanced to Simple mode on an Advanced-only tab', () => {
    expect(fallbackTabForSimpleMode('schemas')).toBe('preview');
    expect(fallbackTabForSimpleMode('memory')).toBe('items');
    expect(fallbackTabForSimpleMode('federation')).toBe('data');
    expect(fallbackTabForSimpleMode('advanced')).toBe('data');
    expect(fallbackTabForSimpleMode('feed')).toBe('feed');
  });

  it('ships complete Task-First Help guides and lay explainers', () => {
    expect(HOW_DO_I_GUIDES.length).toBeGreaterThanOrEqual(10);
    for (const g of HOW_DO_I_GUIDES) {
      expect(g.steps.length).toBeGreaterThanOrEqual(3);
      expect(g.steps.length).toBeLessThanOrEqual(6);
    }
    expect(HOW_IT_WORKS_CARDS.length).toBeGreaterThanOrEqual(6);
    for (const c of HOW_IT_WORKS_CARDS) {
      expect(c.body.length).toBeGreaterThan(40);
      expect(c.whyItMatters.length).toBeGreaterThan(20);
    }
  });
});
