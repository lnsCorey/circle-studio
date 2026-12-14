import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BrowserWindow } from 'electron';

export const SANDBOX_DIR_PREFIX = 'webring-studio-sandbox-';

/**
 * Safety guard: returns true only when `candidateDir` is a direct child of `os.tmpdir()` whose
 * basename begins with `webring-studio-sandbox-`. Prevents accidental deletion of real userData.
 */
export function isSafeSandboxDir(candidateDir: string, tmpRoot = os.tmpdir()): boolean {
  if (!candidateDir) return false;
  const resolvedTmp = path.resolve(tmpRoot);
  const resolvedTarget = path.resolve(candidateDir);
  if (path.dirname(resolvedTarget) !== resolvedTmp) return false;
  return path.basename(resolvedTarget).startsWith(SANDBOX_DIR_PREFIX);
}

/** The splash's animation ends at 5.0 s (assets/splash.html); it closes just after. */
const SPLASH_MS = 5050;
/** If the splash can't be shown quickly, give up and let the main window appear. */
const SHOW_TIMEOUT_MS = 1500;
/** Marker written in userData once the first-launch Keychain & Setup welcome has been acknowledged. */
export const FIRST_LAUNCH_WELCOME_FILE = 'first-launch-welcome.json';

/**
 * Returns true on a brand-new install (no welcome marker and no existing personas.json) so we can
 * play the splash and explain the upcoming OS Keychain prompt before initServices() triggers it.
 */
export function shouldShowFirstLaunchWelcome(
  userDataDir: string,
  options: { force?: boolean } = {}
): boolean {
  if (options.force) return true;
  try {
    const markerPath = path.join(userDataDir, FIRST_LAUNCH_WELCOME_FILE);
    if (fs.existsSync(markerPath)) return false;
    const personasPath = path.join(userDataDir, 'personas.json');
    if (fs.existsSync(personasPath)) return false;
    return true;
  } catch {
    return false;
  }
}

export function markFirstLaunchWelcomeSeen(userDataDir: string): void {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(
      path.join(userDataDir, FIRST_LAUNCH_WELCOME_FILE),
      JSON.stringify({ seenAt: new Date().toISOString() }, null, 2),
      'utf8'
    );
  } catch {
    // Non-fatal: worst case the welcome is shown again next launch
  }
}

/**
 * Shows the start-up splash in a small frameless window and resolves when it has finished (or
 * couldn't be shown), so the main window can appear in its place. Its 3-second clock starts when
 * it's actually on screen, so the animation is never cut short.
 */
export function showSplash(htmlPath: string): Promise<void> {
  return new Promise((resolve) => {
    let splash: BrowserWindow | null = new BrowserWindow({
      width: 560,
      height: 470,
      frame: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      center: true,
      show: false,
      backgroundColor: '#090d16',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    const finish = () => {
      if (splash && !splash.isDestroyed()) splash.destroy();
      splash = null;
      resolve();
    };
    // Shown once the page is ready; the CSS animation is restarted then, so it plays in full
    const giveUp = setTimeout(finish, SHOW_TIMEOUT_MS);
    splash.once('ready-to-show', () => {
      clearTimeout(giveUp);
      if (!splash || splash.isDestroyed()) return;
      splash.webContents
        .executeJavaScript("document.body.classList.add('play')")
        .catch(() => undefined)
        .finally(() => {
          splash?.show();
          setTimeout(finish, SPLASH_MS);
        });
    });
    splash.webContents.on('will-navigate', (event) => event.preventDefault());
    splash.loadFile(htmlPath).catch(finish);
  });
}

/**
 * Shows the first-launch welcome view explaining the upcoming OS Keychain prompt, the Setup
 * Wizard for new personas, GitHub Pages hosting, and AI chatbot help. Resolves when the user
 * clicks Continue (or closes the window).
 */
export function showFirstLaunchWelcome(htmlPath: string): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let win: BrowserWindow | null = new BrowserWindow({
      width: 620,
      height: 585,
      frame: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      center: true,
      show: false,
      backgroundColor: '#090d16',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    const finish = () => {
      if (settled) return;
      settled = true;
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
      resolve();
    };
    const giveUp = setTimeout(finish, 3000);
    win.once('ready-to-show', () => {
      clearTimeout(giveUp);
      if (!win || win.isDestroyed()) return;
      win.show();
      win.focus();
      win.webContents
        .executeJavaScript("document.body.classList.add('visible')")
        .catch(() => undefined);
    });
    win.on('page-title-updated', (_event, title) => {
      if (title === 'webring-welcome:continue') finish();
    });
    win.webContents.on('page-title-updated', (_event, title) => {
      if (title === 'webring-welcome:continue') finish();
    });
    win.on('closed', finish);
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.loadFile(htmlPath).catch(finish);
  });
}
