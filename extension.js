'use strict';

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseToml } = require('./lib/palette');
const { buildTheme } = require('./lib/theme');

const OMARCHY_STATE = path.join(os.homedir(), '.local/state/omarchy');
const DEFAULT_COLORS_FILE = path.join(OMARCHY_STATE, 'current/theme/colors.toml');
const TOGGLES_DIR = path.join(OMARCHY_STATE, 'toggles');

const VARIANTS = {
  dark: { id: 'Omarchy Sync Dark', file: 'themes/omarchy-sync-dark.json' },
  light: { id: 'Omarchy Sync Light', file: 'themes/omarchy-sync-light.json' },
};
const OUR_THEMES = new Set(Object.values(VARIANTS).map((variant) => variant.id));

// Omarchy's theme-set hook (omarchy-theme-set-vscode) rewrites each editor's
// workbench.colorTheme on every theme switch unless that editor's toggle is set.
const OMARCHY_TOGGLES = {
  'Visual Studio Code': 'skip-vscode-theme-changes',
  'Visual Studio Code - Insiders': 'skip-vscode-insiders-theme-changes',
  VSCodium: 'skip-codium-theme-changes',
  Cursor: 'skip-cursor-theme-changes',
};

let output;
let context;
let debounce;
let dirWatcher;
let polledFile;
let reportedError;

function activate(extensionContext) {
  context = extensionContext;
  output = vscode.window.createOutputChannel('Omarchy Theme Sync');

  context.subscriptions.push(
    output,
    vscode.commands.registerCommand('omarchyThemeSync.use', useTheme),
    vscode.commands.registerCommand('omarchyThemeSync.regenerate', () => sync({ announce: true })),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('omarchyThemeSync')) {
        watch();
        sync();
      }
      if (event.affectsConfiguration('workbench.colorTheme') && ourThemeActive()) {
        offerToStopOmarchyHook();
      }
    }),
    { dispose: unwatch },
  );

  watch();
  sync();

  if (ourThemeActive()) {
    offerToStopOmarchyHook();
  } else {
    offerThemeOnce();
  }
}

function deactivate() {
  unwatch();
}

function colorsFile() {
  const configured = vscode.workspace.getConfiguration('omarchyThemeSync').get('colorsFile');
  if (!configured) return DEFAULT_COLORS_FILE;
  return path.resolve(configured.replace(/^~(?=$|\/)/, os.homedir()));
}

function currentThemeName(file) {
  if (file !== DEFAULT_COLORS_FILE) return path.basename(path.dirname(file));
  try {
    return fs.readFileSync(path.join(OMARCHY_STATE, 'current/theme.name'), 'utf8').trim();
  } catch {
    return 'omarchy';
  }
}

// Regenerates both theme files from the current colors.toml. VS Code reloads a
// theme contributed with `_watch` when its file is rewritten in place, so the
// active theme recolors without a window reload.
function sync({ announce = false } = {}) {
  const file = colorsFile();
  let raw;
  try {
    raw = parseToml(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    // Mid-switch, Omarchy briefly removes the theme directory before moving the
    // new one into place; the watcher fires again once it lands.
    output.appendLine(`Could not read ${file}: ${error.message}`);
    if (announce) vscode.window.showWarningMessage(`Omarchy Theme Sync: could not read ${file}.`);
    return;
  }

  const settings = vscode.workspace.getConfiguration('omarchyThemeSync');
  const name = currentThemeName(file);
  const theme = buildTheme(raw, {
    italicComments: settings.get('italicComments', true),
    italicKeywords: settings.get('italicKeywords', false),
    flat: settings.get('flat', false),
  });
  theme.name = `Omarchy Sync (${name})`;
  const json = JSON.stringify(theme, null, 2) + '\n';

  let changed = false;
  for (const variant of Object.values(VARIANTS)) {
    const target = path.join(context.extensionPath, variant.file);
    try {
      if (readOrEmpty(target) === json) continue;
      // writeFileSync truncates and rewrites the same file, which is what
      // VS Code's theme watcher listens for; a rename would not reload it.
      fs.writeFileSync(target, json);
      changed = true;
    } catch (error) {
      output.appendLine(`Could not write ${target}: ${error.message}`);
      if (!reportedError) {
        reportedError = true;
        vscode.window.showErrorMessage(`Omarchy Theme Sync cannot write its theme files: ${error.message}`);
      }
      return;
    }
  }

  if (changed) output.appendLine(`Synced with Omarchy theme "${name}" (${theme.type}).`);
  if (announce) vscode.window.showInformationMessage(`Omarchy Theme Sync: regenerated from "${name}".`);

  // Switch variants only when Omarchy's mode changes, so a variant picked by
  // hand stays picked until the next dark/light flip.
  const previousMode = context.globalState.get('mode');
  if (previousMode !== theme.type) {
    context.globalState.update('mode', theme.type);
    if (settings.get('autoSwitchVariant', true)) matchVariant(theme.type);
  }
}

function readOrEmpty(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function ourThemeActive() {
  return OUR_THEMES.has(vscode.workspace.getConfiguration('workbench').get('colorTheme'));
}

function matchVariant(mode) {
  if (!ourThemeActive() || vscode.workspace.getConfiguration('window').get('autoDetectColorScheme')) return;
  const workbench = vscode.workspace.getConfiguration('workbench');
  const wanted = VARIANTS[mode].id;
  if (workbench.get('colorTheme') === wanted) return;
  const target =
    workbench.inspect('colorTheme')?.workspaceValue !== undefined
      ? vscode.ConfigurationTarget.Workspace
      : vscode.ConfigurationTarget.Global;
  workbench.update('colorTheme', wanted, target);
}

async function useTheme() {
  sync();
  const mode = context.globalState.get('mode') === 'light' ? 'light' : 'dark';
  const workbench = vscode.workspace.getConfiguration('workbench');
  if (vscode.workspace.getConfiguration('window').get('autoDetectColorScheme')) {
    await workbench.update('preferredDarkColorTheme', VARIANTS.dark.id, vscode.ConfigurationTarget.Global);
    await workbench.update('preferredLightColorTheme', VARIANTS.light.id, vscode.ConfigurationTarget.Global);
  }
  await workbench.update('colorTheme', VARIANTS[mode].id, vscode.ConfigurationTarget.Global);
}

async function offerThemeOnce() {
  if (context.globalState.get('offeredTheme')) return;
  await context.globalState.update('offeredTheme', true);
  const choice = await vscode.window.showInformationMessage(
    'Omarchy Theme Sync is installed. Switch to the color theme that follows your Omarchy theme?',
    'Use It',
  );
  if (choice) await useTheme();
}

async function offerToStopOmarchyHook() {
  const toggle = OMARCHY_TOGGLES[vscode.env.appName];
  if (!toggle || !fs.existsSync(OMARCHY_STATE)) return;
  if (fs.existsSync(path.join(TOGGLES_DIR, toggle))) return;
  if (context.globalState.get('hookPromptDismissed')) return;

  const choice = await vscode.window.showInformationMessage(
    `Omarchy also sets ${vscode.env.appName}'s color theme whenever you switch Omarchy themes, which would replace Omarchy Sync. Turn that off?`,
    'Turn Off',
    "Don't Ask Again",
  );
  if (choice === 'Turn Off') {
    fs.mkdirSync(TOGGLES_DIR, { recursive: true });
    fs.writeFileSync(path.join(TOGGLES_DIR, toggle), '');
    output.appendLine(`Created ${path.join(TOGGLES_DIR, toggle)}; Omarchy no longer changes this editor's theme.`);
  } else if (choice) {
    context.globalState.update('hookPromptDismissed', true);
  }
}

function schedule() {
  clearTimeout(debounce);
  debounce = setTimeout(sync, 150);
}

// `omarchy theme set` builds the next theme beside the current one, then
// replaces current/theme wholesale and writes current/theme.name, so the
// directory above the theme sees every switch. Polling the file itself also
// catches a colors.toml edited in place.
function watch() {
  unwatch();
  const file = colorsFile();
  const dir = file === DEFAULT_COLORS_FILE ? path.dirname(path.dirname(file)) : path.dirname(file);

  try {
    const watcher = fs.watch(dir, schedule);
    watcher.on('error', () => {});
    dirWatcher = watcher;
  } catch {
    // Not on Omarchy, or the directory is missing; polling still covers it.
  }

  polledFile = file;
  fs.watchFile(polledFile, { interval: 1500 }, schedule);
}

function unwatch() {
  clearTimeout(debounce);
  dirWatcher?.close();
  dirWatcher = undefined;
  if (polledFile) fs.unwatchFile(polledFile, schedule);
  polledFile = undefined;
}

module.exports = { activate, deactivate };
