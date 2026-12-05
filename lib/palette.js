'use strict';

// Reads an Omarchy colors.toml and resolves it into a complete palette, using
// the same alias and fallback cascade as `omarchy-theme-color`, so a theme
// written with legacy color0..color15 names or missing optional keys resolves
// to the same colours every other Omarchy app is themed with.

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function parseToml(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    if (match) values[match[1]] = match[2] ?? match[3];
  }
  return values;
}

function normalizeHex(value) {
  if (typeof value !== 'string') return undefined;
  const match = value.trim().match(HEX);
  if (!match) return undefined;
  let hex = match[1].toLowerCase();
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  return '#' + hex.slice(0, 6);
}

function toRgb(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
}

// Linear sRGB blend, matching omarchy-theme-color's mix_color.
function mix(from, to, amount) {
  const a = toRgb(from);
  const b = toRgb(to);
  return toHex(a.map((v, i) => v + (b[i] - v) * amount));
}

function luminance(hex) {
  const [r, g, b] = toRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Some palettes pick a comment or accent colour that all but vanishes on their
// own background (matte-black's muted is #333333 on #121212). Nudge such a
// colour toward `toward` only as far as it takes to reach `ratio`.
function readable(color, background, ratio, toward) {
  if (contrast(color, background) >= ratio) return color;
  for (let step = 0.05; step <= 1; step += 0.05) {
    const candidate = mix(color, toward, step);
    if (contrast(candidate, background) >= ratio) return candidate;
  }
  return toward;
}

// Hex with an alpha channel, `opacity` from 0 to 1.
function alpha(hex, opacity) {
  return hex.slice(0, 7) + Math.round(opacity * 255).toString(16).padStart(2, '0');
}

function resolvePalette(raw) {
  const c = {};
  for (const [key, value] of Object.entries(raw)) {
    const hex = normalizeHex(value);
    if (hex) c[key] = hex;
  }
  const alias = (key, fallback) => {
    if (!c[key] && c[fallback]) c[key] = c[fallback];
  };

  alias('background', 'bg');
  alias('dark_background', 'dark_bg');
  alias('darker_background', 'darker_bg');
  alias('lighter_background', 'lighter_bg');
  alias('foreground', 'fg');
  alias('dark_foreground', 'dark_fg');
  alias('light_foreground', 'light_fg');
  alias('background', 'color0');
  alias('foreground', 'color7');

  const modeHint = (raw.mode || raw.theme_type || '').toLowerCase();
  c.background ??= modeHint === 'light' ? '#ffffff' : '#1e1e1e';
  const dark = modeHint ? modeHint !== 'light' : luminance(c.background) < 0.4;
  c.foreground ??= dark ? '#d4d4d4' : '#1e1e1e';

  const ansi = { red: 'color1', green: 'color2', yellow: 'color3', blue: 'color4', magenta: 'color5', cyan: 'color6' };
  for (const [name, legacy] of Object.entries(ansi)) alias(name, legacy);
  alias('magenta', 'purple');
  alias('bright_magenta', 'bright_purple');

  // A palette missing a hue entirely still needs something to colour code with.
  const defaults = dark
    ? { red: '#e06c75', green: '#98c379', yellow: '#e5c07b', blue: '#61afef', magenta: '#c678dd', cyan: '#56b6c2' }
    : { red: '#d20f39', green: '#40a02b', yellow: '#df8e1d', blue: '#1e66f5', magenta: '#8839ef', cyan: '#179299' };
  for (const [name, value] of Object.entries(defaults)) c[name] ??= value;

  c.light_foreground ??= c.color7 ?? c.foreground;
  c.bright_foreground ??= c.color15 ?? c.foreground;
  c.lighter_background ??= c.background;
  c.dark_foreground ??= c.color8 ?? c.foreground;
  c.muted ??= c.color8 ?? c.dark_foreground;
  c.selection ??= c.selection_background ?? c.color8 ?? c.background;
  c.orange ??= c.yellow;
  c.brown ??= mix(c.orange, '#000000', 0.5);
  c.dark_background ??= mix(c.background, '#000000', 0.25);
  c.darker_background ??= mix(c.background, '#000000', 0.5);
  for (const name of ['red', 'yellow', 'green', 'cyan', 'blue', 'magenta']) {
    c[`bright_${name}`] ??= c[`color${{ red: 9, green: 10, yellow: 11, blue: 12, magenta: 13, cyan: 14 }[name]}`] ?? mix(c[name], '#ffffff', 0.2);
  }
  c.accent ??= c.blue;
  c.mode = dark ? 'dark' : 'light';
  return c;
}

module.exports = { parseToml, resolvePalette, mix, alpha, contrast, luminance, readable };
