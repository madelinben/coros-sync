import { app, session } from 'electron';
import path from 'path';
import fs from 'fs';
import https from 'https';
import { spawn } from 'child_process';
import type { IncomingMessage } from 'http';

export interface TrackProgress {
  percent: number;
  speed?: string;
  eta?: string;
}

export interface TrackResult {
  skipped: boolean;
}

export function getYtdlpBinaryPath(): string {
  const ext = process.platform === 'win32' ? '.exe' : '';
  return path.join(app.getPath('userData'), `yt-dlp${ext}`);
}

function probeYtdlp(exe: string): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn(exe, ['--version'], { stdio: 'ignore' });
    p.on('close', (c) => resolve(c === 0));
    p.on('error', () => resolve(false));
  });
}

function httpsFollow(url: string): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'User-Agent': 'coros-sync/1.0' } }, (res) => {
        if ((res.statusCode === 301 || res.statusCode === 302) && res.headers.location) {
          httpsFollow(res.headers.location).then(resolve).catch(reject);
        } else {
          resolve(res);
        }
      })
      .on('error', reject);
  });
}

function httpsJson<T>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    httpsFollow(url)
      .then((res) => {
        let data = '';
        res.on('data', (c: Buffer) => (data += c));
        res.on('end', () => {
          try { resolve(JSON.parse(data) as T); } catch (e) { reject(e); }
        });
        res.on('error', reject);
      })
      .catch(reject);
  });
}

function downloadFile(url: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    httpsFollow(url)
      .then((res) => {
        const file = fs.createWriteStream(dest);
        res.pipe(file);
        file.on('finish', () => file.close(() => resolve()));
        file.on('error', (err) => { fs.unlink(dest, () => {}); reject(err); });
        res.on('error', (err) => { fs.unlink(dest, () => {}); reject(err); });
      })
      .catch(reject);
  });
}

async function downloadYtdlpBinary(dest: string, onStatus: (s: string) => void): Promise<void> {
  interface GitHubAsset { name: string; browser_download_url: string; size: number }
  interface GitHubRelease { assets: GitHubAsset[] }

  const release = await httpsJson<GitHubRelease>(
    'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest'
  );

  const platform = process.platform;
  const arch = process.arch;
  let filename: string;
  if (platform === 'win32') {
    filename = 'yt-dlp.exe';
  } else if (platform === 'darwin') {
    filename = arch === 'arm64' ? 'yt-dlp_macos' : 'yt-dlp_macos_legacy';
  } else {
    // Linux — covers WSL2 (reports linux)
    filename = arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  }

  const asset = release.assets.find((a) => a.name === filename);
  if (!asset) throw new Error(`No yt-dlp binary for ${platform}/${arch}`);

  const mb = Math.round(asset.size / 1024 / 1024);
  onStatus(`Downloading yt-dlp (${mb} MB, one-time setup)…`);
  await downloadFile(asset.browser_download_url, dest);

  if (platform !== 'win32') fs.chmodSync(dest, 0o755);
}

export async function ensureYtdlp(onStatus: (s: string) => void): Promise<string> {
  if (await probeYtdlp('yt-dlp')) return 'yt-dlp';

  const binaryPath = getYtdlpBinaryPath();

  if (fs.existsSync(binaryPath) && (await probeYtdlp(binaryPath))) return binaryPath;

  onStatus('Checking yt-dlp…');
  await downloadYtdlpBinary(binaryPath, onStatus);

  if (!(await probeYtdlp(binaryPath))) {
    throw new Error('yt-dlp download failed — binary not executable');
  }

  return binaryPath;
}

export async function hasYoutubeCookies(): Promise<boolean> {
  try {
    const cookies = await session.defaultSession.cookies.get({ domain: '.youtube.com' });
    return cookies.some((c) => c.name === 'SID' || c.name === '__Secure-1PSID');
  } catch {
    return false;
  }
}

// Dumps Electron session YouTube cookies to Netscape format so yt-dlp can use them.
// This avoids the manual Chrome cookie export that CLI yt-dlp users must do.
export async function exportSessionCookies(): Promise<string | null> {
  try {
    const cookies = await session.defaultSession.cookies.get({ domain: '.youtube.com' });
    if (cookies.length === 0) return null;

    const lines = ['# Netscape HTTP Cookie File'];
    for (const c of cookies) {
      const domain = c.domain ?? '.youtube.com';
      const subdomains = domain.startsWith('.') ? 'TRUE' : 'FALSE';
      const secure = c.secure ? 'TRUE' : 'FALSE';
      const expiry = c.expirationDate != null ? Math.floor(c.expirationDate) : 0;
      lines.push(
        [domain, subdomains, c.path ?? '/', secure, expiry, c.name, c.value].join('\t')
      );
    }

    const cookiePath = path.join(app.getPath('temp'), 'coros-sync-yt-cookies.txt');
    fs.writeFileSync(cookiePath, lines.join('\n'));
    return cookiePath;
  } catch {
    return null;
  }
}

export interface DownloadTrackOptions {
  query: string;
  outputDir: string;
  ytdlpPath: string;
  cookiesPath: string | null;
  onProgress: (p: TrackProgress) => void;
  onLog: (line: string) => void;
}

const PROGRESS_RE =
  /\[download\]\s+([\d.]+)%\s+of\s+[\d.]+\S+\s+at\s+(\S+)\s+ETA\s+(\S+)/;
const SKIPPED_RE = /has already been downloaded/;

export function downloadTrack(opts: DownloadTrackOptions): Promise<TrackResult> {
  const { query, outputDir, ytdlpPath, cookiesPath, onProgress, onLog } = opts;

  return new Promise((resolve, reject) => {
    let skipped = false;

    const args = [
      `ytsearch1:${query}`,
      '--extract-audio',
      '--audio-format', 'mp3',
      '--audio-quality', '0',
      '--embed-thumbnail',
      '--add-metadata',
      '--output', path.join(outputDir, '%(title)s.%(ext)s'),
      '--no-playlist',
      '--no-overwrites',
      '--newline',
    ];
    if (cookiesPath) args.push('--cookies', cookiesPath);

    const proc = spawn(ytdlpPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });

    const handleLine = (line: string) => {
      const m = PROGRESS_RE.exec(line);
      if (m) {
        onProgress({
          percent: parseFloat(m[1]),
          speed: m[2] === 'Unknown' ? undefined : m[2],
          eta: m[3] === 'Unknown' ? undefined : m[3],
        });
      }
      if (SKIPPED_RE.test(line)) skipped = true;
      onLog(line);
    };

    proc.stdout?.on('data', (d: Buffer) =>
      String(d).split('\n').filter((l) => l.trim()).forEach(handleLine)
    );
    proc.stderr?.on('data', (d: Buffer) =>
      String(d).split('\n').filter((l) => l.trim()).forEach(handleLine)
    );

    proc.on('close', (code) => {
      if (code === 0 || skipped) resolve({ skipped });
      else reject(new Error(`yt-dlp exited ${code} for: ${query}`));
    });
    proc.on('error', reject);
  });
}
