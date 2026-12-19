import type { CSSProperties } from 'react';

export const APPEARANCE_ROLES = [
  'added', 'removed', 'changed', 'inline-added', 'inline-removed', 'moved-from', 'moved-to',
] as const;

export type AppearanceRole = (typeof APPEARANCE_ROLES)[number];
export type AppearanceTheme = 'light' | 'dark';
export type AppearanceDecoration = 'none' | 'single' | 'double';

export interface AppearanceColors {
  foreground: string;
  background: string;
}

export interface AppearanceStyle {
  colors?: AppearanceColors;
  bold?: true;
  italic?: true;
  underline?: AppearanceDecoration;
  strike?: AppearanceDecoration;
}

export type AppearancePalette = Partial<Record<AppearanceRole, AppearanceStyle>>;
export interface DiffAppearance {
  version: 1;
  light: AppearancePalette;
  dark: AppearancePalette;
}

const STORAGE_KEY = 'difflens:text-appearance:v1';
export const DEFAULT_DIFF_APPEARANCE: DiffAppearance = { version: 1, light: {}, dark: {} };

type AppearanceCSSProperties = CSSProperties & Record<`--dla-${string}`, string>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function hex(value: unknown): string | null {
  if (typeof value !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) return null;
  const lower = value.toLowerCase();
  return lower.length === 4 ? '#' + [...lower.slice(1)].map(char => char.repeat(2)).join('') : lower;
}

export function contrastRatio(foreground: string, background: string): number {
  const first = hex(foreground);
  const second = hex(background);
  if (!first || !second) return 0;

  function luminance(color: string): number {
    const channels = [1, 3, 5].map(offset => {
      const value = parseInt(color.slice(offset, offset + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function validateAppearanceColors(colors: AppearanceColors): string | null {
  if (!hex(colors.foreground) || !hex(colors.background)) {
    return 'Enter 3- or 6-digit hex colors, such as #fff or #123456.';
  }
  if (contrastRatio(colors.foreground, colors.background) < 4.5) {
    return 'Raise text and background contrast to at least 4.5:1.';
  }
  return null;
}

// Tokens are defined in proofDeskShell.css and shared with the actual rows.
// Read the selected palette rather than the current UI palette when enabling
// custom colors; the editor allows editing dark while the UI is light (and vice versa).
const DEFAULT_ROLE_COLORS: Record<AppearanceRole, readonly [string, string]> = {
  added: ['text', 'add-bg'],
  removed: ['text', 'del-bg'],
  changed: ['text', 'mod-bg'],
  'inline-added': ['add-text', 'add-bg-strong'],
  'inline-removed': ['del-text', 'del-bg-strong'],
  'moved-from': ['text', 'del-bg'],
  'moved-to': ['text', 'add-bg'],
};

export function appearanceDefaultColorTokens(theme: AppearanceTheme, role: AppearanceRole) {
  const [foreground, background] = DEFAULT_ROLE_COLORS[role];
  return { foreground: `--proof-${theme}-${foreground}`, background: `--proof-${theme}-${background}` };
}

export function readAppearanceDefaultColors(
  theme: AppearanceTheme,
  role: AppearanceRole,
  readToken: (token: string) => string,
): AppearanceColors | undefined {
  const tokens = appearanceDefaultColorTokens(theme, role);
  const foreground = hex(readToken(tokens.foreground).trim());
  const background = hex(readToken(tokens.background).trim());
  if (!foreground || !background) return undefined;
  const colors = { foreground, background };
  return validateAppearanceColors(colors) ? undefined : colors;
}

function normalizePalette(value: unknown): AppearancePalette {
  const input = record(value);
  const palette: AppearancePalette = {};
  for (const role of APPEARANCE_ROLES) {
    const raw = record(input[role]);
    const colors = record(raw.colors);
    const foreground = hex(colors.foreground);
    const background = hex(colors.background);
    const entry: AppearanceStyle = {};
    if (foreground && background && !validateAppearanceColors({ foreground, background })) {
      entry.colors = { foreground, background };
    }
    if (raw.bold === true) entry.bold = true;
    if (raw.italic === true) entry.italic = true;
    for (const property of ['underline', 'strike'] as const) {
      const v = raw[property];
      if (v === 'none' || v === 'single' || v === 'double') entry[property] = v;
    }
    if (Object.keys(entry).length) palette[role] = entry;
  }
  return palette;
}

export function normalizeDiffAppearance(value: unknown): DiffAppearance {
  const raw = record(value);
  return raw.version === 1
    ? { version: 1, light: normalizePalette(raw.light), dark: normalizePalette(raw.dark) }
    : DEFAULT_DIFF_APPEARANCE;
}

export function loadDiffAppearance(): DiffAppearance {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored && stored.length <= 8192
      ? normalizeDiffAppearance(JSON.parse(stored))
      : DEFAULT_DIFF_APPEARANCE;
  } catch {
    return DEFAULT_DIFF_APPEARANCE;
  }
}

export function saveDiffAppearance(appearance: DiffAppearance): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeDiffAppearance(appearance)));
  } catch {
    // Storage blocked or unavailable: customization remains session-local.
  }
}

export function appearanceDecorations(role: AppearanceRole, style: AppearanceStyle) {
  if (style.underline === undefined && style.strike === undefined) return null;
  const underline = style.underline ?? 'none';
  const strike = style.strike ?? (role === 'inline-removed' ? 'single' : 'none');
  return {
    line: [
      underline === 'none' ? '' : 'underline',
      strike === 'none' ? '' : 'line-through',
    ].filter(Boolean).join(' ') || 'none',
    style: underline === 'double' || strike === 'double' ? 'double' : 'solid',
  };
}

export function diffAppearanceStyle(
  value: DiffAppearance,
  theme: AppearanceTheme = 'light',
): AppearanceCSSProperties {
  const appearance = normalizeDiffAppearance(value);
  const result: AppearanceCSSProperties = {};
  for (const [prefix, palette] of [['', appearance[theme]], ['print-', appearance.light]] as const) {
    for (const role of APPEARANCE_ROLES) {
      const entry = palette[role];
      if (!entry) continue;
      const key = `--dla-${prefix}${role}` as const;
      if (entry.colors) {
        result[`${key}-fg`] = entry.colors.foreground;
        result[`${key}-bg`] = entry.colors.background;
        result[`${key}-gradient`] = 'none';
      }
      if (entry.bold) result[`${key}-weight`] = '700';
      if (entry.italic) result[`${key}-italic`] = 'italic';
      const decorations = appearanceDecorations(role, entry);
      if (decorations) {
        result[`${key}-decoration`] = decorations.line;
        result[`${key}-decoration-style`] = decorations.style;
      }
    }
  }
  return result;
}
