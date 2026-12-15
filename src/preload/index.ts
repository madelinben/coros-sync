import { contextBridge, ipcRenderer } from 'electron';

export type DriveInfo = {
  label: string;
  musicPath: string;
  mapsPath: string | null;
  root: string;
};

export type SpotifyToken = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
};

export type SyncGroup = {
  folder: string;
  trackUrls: string[];
};

export type SyncProgress = {
  type:
    | 'status'
    | 'log'
    | 'done'
    | 'group-start'
    | 'group-done'
    | 'track-start'
    | 'track-progress'
    | 'track-done'
    | 'track-error';
  // Generic
  message?: string;
  line?: string;
  // Totals
  current?: number;
  total?: number;
  copied?: number;
  skipped?: boolean | number;
  // Group
  folder?: string;
  count?: number;
  groups?: { folder: string; copied: number }[];
  // Per-track
  trackName?: string;
  percent?: number;
  speed?: string;
  eta?: string;
  error?: string;
};

const api = {
  // Spotify
  spotifyAuth: (clientId: string) => ipcRenderer.invoke('spotify:auth', clientId),
  spotifyRefresh: (refreshToken: string, clientId: string) =>
    ipcRenderer.invoke('spotify:refresh', refreshToken, clientId),
  spotifyApi: (endpoint: string, accessToken: string) =>
    ipcRenderer.invoke('spotify:api', endpoint, accessToken),
  onAuthSuccess: (cb: (token: SpotifyToken) => void) =>
    ipcRenderer.on('spotify:auth-success', (_e, token) => cb(token)),
  onAuthError: (cb: (err: string) => void) =>
    ipcRenderer.on('spotify:auth-error', (_e, err) => cb(err)),

  // YouTube
  youtubeHasCookies: (): Promise<boolean> => ipcRenderer.invoke('youtube:hasCookies'),
  youtubeOpenLogin: (): Promise<void> => ipcRenderer.invoke('youtube:openLogin'),
  onYoutubeLoginComplete: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('youtube:login-complete', handler);
    return () => ipcRenderer.removeListener('youtube:login-complete', handler);
  },

  // Drives
  detectDrives: (): Promise<DriveInfo[]> => ipcRenderer.invoke('drives:detect'),
  browseDrive: (): Promise<DriveInfo | null> => ipcRenderer.invoke('drives:browse'),

  // Music sync
  startSync: (opts: { groups: { folder: string; trackUrls: string[] }[]; musicPath: string }) =>
    ipcRenderer.invoke('sync:start', opts),
  onSyncProgress: (cb: (data: SyncProgress) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: SyncProgress) => cb(data);
    ipcRenderer.on('sync:progress', handler);
    return () => ipcRenderer.removeListener('sync:progress', handler);
  },

  // GPX
  browseGpx: (): Promise<string[]> => ipcRenderer.invoke('gpx:browse'),
  syncGpx: (opts: { gpxFiles: string[]; mapsPath: string }) =>
    ipcRenderer.invoke('gpx:sync', opts),
  onGpxProgress: (cb: (data: SyncProgress) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: SyncProgress) => cb(data);
    ipcRenderer.on('gpx:progress', handler);
    return () => ipcRenderer.removeListener('gpx:progress', handler);
  },

  // App
  getTempDir: (): Promise<string> => ipcRenderer.invoke('app:tempDir'),

  // Window
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
};

contextBridge.exposeInMainWorld('api', api);

declare global {
  interface Window {
    api: typeof api;
  }
}
