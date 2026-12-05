#!/usr/bin/env node
'use strict';

// Writes themes/omarchy-sync-{dark,light}.json from a colors.toml, by default
// the active Omarchy theme. These are what the packaged extension ships with;
// once running, the extension regenerates them from the live theme.
//
//   node scripts/generate.js [path/to/colors.toml]

const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseToml } = require('../lib/palette');
const { buildTheme } = require('../lib/theme');

const root = path.join(__dirname, '..');
const source = process.argv[2] || path.join(os.homedir(), '.local/state/omarchy/current/theme/colors.toml');

// Off Omarchy there is nothing to generate from; the committed theme files
// stand in until the extension runs on an Omarchy machine.
if (!fs.existsSync(source)) {
  console.warn(`No colors.toml at ${source}; keeping the existing theme files.`);
  process.exit(0);
}

const theme = buildTheme(parseToml(fs.readFileSync(source, 'utf8')));
const json = JSON.stringify(theme, null, 2) + '\n';
for (const variant of ['dark', 'light']) {
  fs.writeFileSync(path.join(root, 'themes', `omarchy-sync-${variant}.json`), json);
}
console.log(`Generated ${theme.type} theme from ${source}`);
