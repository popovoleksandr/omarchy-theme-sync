#!/usr/bin/env node
'use strict';

// Generates a theme from every installed Omarchy theme and checks that each
// colour is valid and that text stays legible on its background.
//
//   node scripts/check.js [themes-dir ...]

const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseToml, contrast } = require('../lib/palette');
const { buildTheme } = require('../lib/theme');

const dirs = process.argv.slice(2);
if (dirs.length === 0) dirs.push('/usr/share/omarchy/themes', path.join(os.homedir(), '.config/omarchy/themes'));

const COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;
const LEGIBLE = [
  ['editor.foreground', 'editor.background', 4.5],
  ['editorLineNumber.foreground', 'editor.background', 1.9],
  ['sideBar.foreground', 'sideBar.background', 3.5],
  ['statusBar.foreground', 'statusBar.background', 3.5],
  ['tab.inactiveForeground', 'tab.inactiveBackground', 2.2],
  ['button.foreground', 'button.background', 2.5],
  ['badge.foreground', 'badge.background', 2.5],
];

let failures = 0;
let count = 0;
for (const dir of dirs) {
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name, 'colors.toml');
    if (!fs.existsSync(file)) continue;
    count++;
    const problems = [];
    const theme = buildTheme(parseToml(fs.readFileSync(file, 'utf8')));

    for (const [key, value] of Object.entries(theme.colors)) {
      if (!COLOR.test(value)) problems.push(`${key} = ${value}`);
    }
    for (const token of theme.tokenColors) {
      const fg = token.settings.foreground;
      if (fg && !COLOR.test(fg)) problems.push(`token ${token.name} = ${fg}`);
      if (fg && contrast(fg, theme.colors['editor.background']) < 2.4) {
        problems.push(`token ${token.name} contrast ${contrast(fg, theme.colors['editor.background']).toFixed(2)}`);
      }
    }
    for (const [fgKey, bgKey, min] of LEGIBLE) {
      const ratio = contrast(theme.colors[fgKey], theme.colors[bgKey]);
      if (ratio < min) problems.push(`${fgKey} on ${bgKey}: ${ratio.toFixed(2)} < ${min}`);
    }

    failures += problems.length;
    console.log(`${problems.length ? '✗' : '✓'} ${name} (${theme.type})`);
    for (const problem of problems) console.log(`    ${problem}`);
  }
}

console.log(`\n${count} themes, ${failures} problems`);
process.exit(failures ? 1 : 0);
