import { app, BrowserWindow, ipcMain, shell, dialog } from 'electron';
import path from 'path';
import fs from 'fs';
import http from 'http';
import https from 'https';
import { execFile } from 'child_process';
import crypto from 'crypto';
import { URL } from 'url';
import {
  ensureYtdlp,
  exportSessionCookies,
  hasYoutubeCookies,
  downloadTrack,
} from './downloader';

// On WSL2 there is no Linux browser — open URLs in the Windows host browser instead.
// WSL2 also has no GPU, so hardware acceleration must be disabled before app.whenReady().
const IS_WSL = process.platform === 'linux' && !!process.env['WSL_DISTRO_NAME'];

if (IS_WSL) {
  // Electron 31 auto-detects Wayland when WAYLAND_DISPLAY is set, but WSLg's
  // Wayland compositor is incompatible with Electron's Ozone backend.
  // Force X11 so WSLg renders the window via its X11 bridge instead.
  app.commandLine.appendSwitch('ozone-platform-hint', 'x11');
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
}

function openExternal(url: string): void {
  if (IS_WSL) {
    execFile('cmd.exe', ['/c', 'start', '', url.replace(/&/g, '^&')]);
  } else {
    shell.openExternal(url);
  }
}

// ── Types ──────────────────────────────────────────────────────────────────────
interface DriveInfo {
  label: string;
  musicPath: string;
  mapsPath: string | null;
  root: string;
}

interface GpxSyncOptions {
  gpxFiles: string[];
  mapsPath: string;
}

interface SyncGroup {
  folder: string;
  trackUrls: string[];
}

interface GroupedSyncOptions {
  groups: SyncGroup[];
  musicPath: string;
}

// ── Globals ────────────────────────────────────────────────────────────────────
// Port 8888 matches Spotify's own documentation examples — easy to share across
// multiple projects by adding each app's redirect URI to the same Spotify dev app.
const CALLBACK_PORT = 8888;
const REDIRECT_URI = `http://127.0.0.1:${CALLBACK_PORT}/callback`;
const SCOPES = 'playlist-read-private playlist-read-collaborative user-library-read';

let mainWindow: BrowserWindow | null = null;
let codeVerifier = '';
let spotifyClientId = '';

// ── PKCE ───────────────────────────────────────────────────────────────────────
function generateCodeVerifier(): string {
  return crypto.randomBytes(64).toString('base64url');
}

function generateCodeChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

// ── Window ─────────────────────────────────────────────────────────────────────
function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 680,
    minWidth: 820,
    minHeight: 580,
    center: true,
    backgroundColor: '#0a0a0f',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    frame: false,
    // Removes the invisible 8px Windows resize border that shifts the click target
    thickFrame: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
    mainWindow.webContents.openDevTools({ mode: 'bottom' });
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

// ── App lifecycle ──────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ── Spotify Auth ───────────────────────────────────────────────────────────────
ipcMain.handle('spotify:auth', (_event, clientId: string) => {
  if (!clientId) throw new Error('No Spotify Client ID provided');
  spotifyClientId = clientId;

  codeVerifier = generateCodeVerifier();
  const codeChallenge = generateCodeChallenge(codeVerifier);
  const state = crypto.randomBytes(16).toString('hex');

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    scope: SCOPES,
    redirect_uri: REDIRECT_URI,
    state,
    code_challenge_method: 'S256',
    code_challenge: codeChallenge,
  });

  waitForCallback(state)
    .then((code) => exchangeCodeForToken(code))
    .then((token) => mainWindow?.webContents.send('spotify:auth-success', token))
    .catch((err: Error) => mainWindow?.webContents.send('spotify:auth-error', err.message));

  openExternal(`https://accounts.spotify.com/authorize?${params}`);
  return { started: true };
});

/**
 * Spins up a one-shot HTTP server on localhost:8888 to capture the OAuth callback.
 * Validates the CSRF state, then shuts itself down. Times out after 5 minutes.
 */
function waitForCallback(expectedState: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (!req.url) { res.end(); return; }

      const parsed = new URL(req.url, `http://localhost:${CALLBACK_PORT}`);
      if (parsed.pathname !== '/callback') { res.writeHead(404); res.end(); return; }

      const finish = (statusCode: number, html: string, action: () => void) => {
        res.writeHead(statusCode, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        server.close();
        clearTimeout(timer);
        action();
      };

      if (parsed.searchParams.get('state') !== expectedState) {
        finish(400, page('⚠️ Auth Failed', 'State mismatch — possible CSRF. Please try again.'),
          () => reject(new Error('OAuth state mismatch')));
        return;
      }

      const error = parsed.searchParams.get('error');
      if (error) {
        finish(400, page('⚠️ Auth Failed', `Spotify returned: ${error}`),
          () => reject(new Error(`Spotify auth error: ${error}`)));
        return;
      }

      const code = parsed.searchParams.get('code');
      if (!code) {
        finish(400, page('⚠️ Auth Failed', 'No authorization code received.'),
          () => reject(new Error('No authorization code in callback')));
        return;
      }

      finish(200, page('✓ Connected', 'You can close this tab and return to Coros Sync.'),
        () => resolve(code));
    });

    const timer = setTimeout(() => {
      server.close();
      reject(new Error('Authentication timed out after 5 minutes'));
    }, 5 * 60 * 1000);

    server.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (err.code === 'EADDRINUSE') {
        reject(new Error(`Port ${CALLBACK_PORT} is in use. Close any app using that port and try again.`));
      } else {
        reject(err);
      }
    });

    server.listen(CALLBACK_PORT, '127.0.0.1');
  });
}

function page(title: string, body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<style>body{font-family:-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#0d0d14;color:#f0f0f5}
.box{text-align:center;padding:40px}h1{font-size:28px;margin-bottom:12px}p{color:#6b6b80;font-size:15px}</style>
</head><body><div class="box"><h1>${title}</h1><p>${body}</p></div></body></html>`;
}

function spotifyPost(body: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'accounts.spotify.com',
        path: '/api/token',
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            const json = JSON.parse(data) as Record<string, unknown>;
            if (json['error']) {
              reject(new Error(String(json['error_description'] ?? json['error'])));
            } else {
              resolve(json);
            }
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function exchangeCodeForToken(code: string): Promise<Record<string, unknown>> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    client_id: spotifyClientId,
    code_verifier: codeVerifier,
  }).toString();
  return spotifyPost(body);
}

ipcMain.handle('spotify:refresh', (_event, refreshToken: string, clientId: string) => {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId || spotifyClientId,
  }).toString();
  return spotifyPost(body);
});

ipcMain.handle('spotify:api', (_event, endpoint: string, accessToken: string) => {
  console.log('[spotify:api]', endpoint.split('?')[0]);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'api.spotify.com',
        path: endpoint,
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            const json = JSON.parse(data) as Record<string, unknown>;
            if (json['error']) {
              const msg = String((json['error'] as Record<string, unknown>)['message'] ?? json['error']);
              console.log('[spotify:api] FAIL', endpoint.split('?')[0], res.statusCode, msg);
              reject(new Error(msg));
            } else {
              resolve(json);
            }
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
});

// ── Drive detection ────────────────────────────────────────────────────────────
ipcMain.handle('drives:detect', async (): Promise<DriveInfo[]> => {
  const candidates: DriveInfo[] = [];

  if (process.platform === 'win32') {
    for (const l of 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('')) {
      const musicPath = `${l}:\\Music`;
      const mapsPath = `${l}:\\Maps`;
      if (fs.existsSync(musicPath) || fs.existsSync(mapsPath)) {
        candidates.push({
          label: `Coros (${l}:)`,
          musicPath,
          mapsPath: fs.existsSync(mapsPath) ? mapsPath : null,
          root: `${l}:\\`,
        });
      }
    }
  } else {
    const searchRoots = ['/media', '/run/media', '/Volumes', '/mnt'];
    for (const root of searchRoots) {
      if (!fs.existsSync(root)) continue;
      let children: string[];
      try { children = fs.readdirSync(root).map((u) => path.join(root, u)); } catch { continue; }
      for (const child of children) {
        // Single-level: root/{child}/Music — covers /Volumes/COROS and /mnt/e (WSL2)
        const directMusicPath = path.join(child, 'Music');
        const directMapsPath = path.join(child, 'Maps');
        if (fs.existsSync(directMusicPath) || fs.existsSync(directMapsPath)) {
          candidates.push({
            label: path.basename(child),
            musicPath: directMusicPath,
            mapsPath: fs.existsSync(directMapsPath) ? directMapsPath : null,
            root: child,
          });
        }

        // Double-level: root/{child}/{vol}/Music — covers /media/{user}/{volume}
        let entries: string[] = [];
        try { entries = fs.readdirSync(child); } catch { continue; }
        for (const vol of entries) {
          const volPath = path.join(child, vol);
          const musicPath = path.join(volPath, 'Music');
          const mapsPath = path.join(volPath, 'Maps');
          if (fs.existsSync(musicPath) || fs.existsSync(mapsPath)) {
            candidates.push({
              label: vol,
              musicPath,
              mapsPath: fs.existsSync(mapsPath) ? mapsPath : null,
              root: volPath,
            });
          }
        }
      }
    }
  }

  return candidates;
});

ipcMain.handle('drives:browse', async (): Promise<DriveInfo | null> => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Music folder on your Coros watch',
    properties: ['openDirectory'],
  });
  if (result.canceled) return null;
  const musicPath = result.filePaths[0];
  return {
    label: path.basename(path.dirname(musicPath)) || path.basename(musicPath),
    musicPath,
    mapsPath: null,
    root: path.dirname(musicPath),
  };
});

// ── YouTube auth ───────────────────────────────────────────────────────────────
ipcMain.handle('youtube:hasCookies', () => hasYoutubeCookies());

ipcMain.handle('youtube:openLogin', () => {
  return new Promise<void>((resolve) => {
    const loginWindow = new BrowserWindow({
      width: 900,
      height: 700,
      title: 'Connect YouTube — Coros Sync',
      parent: mainWindow ?? undefined,
      modal: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    loginWindow.loadURL(
      'https://accounts.google.com/signin/v2/identifier?service=youtube'
    );

    // Auto-close once the user lands on YouTube after sign-in
    loginWindow.webContents.on('did-navigate', (_, url) => {
      if (url.startsWith('https://www.youtube.com') || url.startsWith('https://youtube.com')) {
        setTimeout(() => {
          if (!loginWindow.isDestroyed()) loginWindow.close();
        }, 1200);
      }
    });

    loginWindow.on('closed', () => {
      mainWindow?.webContents.send('youtube:login-complete');
      resolve();
    });
  });
});

// ── Music sync ─────────────────────────────────────────────────────────────────
ipcMain.handle('sync:start', async (event, { groups, musicPath }: GroupedSyncOptions) => {
  console.log('[sync:start] musicPath:', musicPath);
  console.log('[sync:start] groups:', groups.map((g) => `${g.folder}(${g.trackUrls.length})`).join(', '));
  fs.mkdirSync(musicPath, { recursive: true });

  const send = (type: string, payload: Record<string, unknown>): void => {
    event.sender.send('sync:progress', { type, ...payload });
  };

  send('status', { message: 'Checking yt-dlp…' });
  const ytdlpPath = await ensureYtdlp((msg) => send('status', { message: msg }));

  send('status', { message: 'Preparing session cookies…' });
  const cookiesPath = await exportSessionCookies();
  if (cookiesPath) {
    send('status', { message: 'YouTube cookies loaded — using authenticated session' });
  }

  const totalTracks = groups.reduce((s, g) => s + g.trackUrls.length, 0);
  let totalDone = 0;
  let totalCopied = 0;
  const results: { folder: string; copied: number }[] = [];

  for (const group of groups) {
    const folderPath = group.folder ? path.join(musicPath, group.folder) : musicPath;
    fs.mkdirSync(folderPath, { recursive: true });

    let groupCopied = 0;
    send('group-start', { folder: group.folder, count: group.trackUrls.length });

    for (const query of group.trackUrls) {
      totalDone++;
      send('track-start', { trackName: query, current: totalDone, total: totalTracks });

      try {
        const result = await downloadTrack({
          query,
          outputDir: folderPath,
          ytdlpPath,
          cookiesPath,
          onProgress: (p) =>
            send('track-progress', { percent: p.percent, speed: p.speed, eta: p.eta }),
          onLog: (line) => send('log', { line }),
        });

        if (!result.skipped) groupCopied++;
        send('track-done', {
          trackName: query,
          skipped: result.skipped,
          current: totalDone,
          total: totalTracks,
        });
      } catch (err) {
        console.warn('[sync] track error:', (err as Error).message);
        send('track-error', { trackName: query, error: (err as Error).message });
        // Continue with remaining tracks — partial sync is better than stopping
        send('track-done', { trackName: query, skipped: false, current: totalDone, total: totalTracks });
      }
    }

    totalCopied += groupCopied;
    results.push({ folder: group.folder, copied: groupCopied });
    send('group-done', { folder: group.folder, copied: groupCopied });
  }

  const totalSkipped = totalTracks - totalCopied;
  send('done', { copied: totalCopied, skipped: totalSkipped, total: totalTracks, groups: results });
  return { copied: totalCopied, total: totalTracks, groups: results };
});

// ── GPX sync ───────────────────────────────────────────────────────────────────
ipcMain.handle('gpx:browse', async () => {
  if (!mainWindow) return [];
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select GPX Files',
    filters: [{ name: 'GPX Files', extensions: ['gpx'] }],
    properties: ['openFile', 'multiSelections'],
  });
  return result.canceled ? [] : result.filePaths;
});

ipcMain.handle('gpx:sync', async (event, { gpxFiles, mapsPath }: GpxSyncOptions) => {
  fs.mkdirSync(mapsPath, { recursive: true });
  const send = (type: string, payload: Record<string, unknown>): void => {
    event.sender.send('gpx:progress', { type, ...payload });
  };
  let copied = 0, skipped = 0;
  for (const src of gpxFiles) {
    const dest = path.join(mapsPath, path.basename(src));
    if (fs.existsSync(dest)) {
      skipped++;
    } else {
      fs.copyFileSync(src, dest);
      copied++;
    }
    send('progress', { current: copied + skipped, total: gpxFiles.length, copied, skipped });
  }
  send('done', { copied, skipped });
  return { copied, skipped };
});

// ── Window controls ────────────────────────────────────────────────────────────
ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:maximize', () =>
  mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow?.maximize()
);
ipcMain.on('window:close', () => mainWindow?.close());

ipcMain.handle('app:tempDir', () => path.join(app.getPath('temp'), 'coros-sync'));
