/// <reference types="vite/client" />

// Renderer-side type declaration for the contextBridge API from src/preload/index.ts
// Keep in sync with src/preload/index.ts

type DriveInfo = {
  label: string;
  musicPath: string;
  mapsPath: string | null;
  root: string;
};

type SpotifyToken = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
};

type SyncGroup = {
  folder: string;
  trackUrls: string[];
};

type SyncProgress = {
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

declare interface Window {
  api: {
    // Spotify
    spotifyAuth: (clientId: string) => Promise<{ started: boolean }>;
    spotifyRefresh: (refreshToken: string, clientId: string) => Promise<unknown>;
    spotifyApi: (endpoint: string, accessToken: string) => Promise<unknown>;
    onAuthSuccess: (cb: (token: SpotifyToken) => void) => void;
    onAuthError: (cb: (err: string) => void) => void;
    // YouTube
    youtubeHasCookies: () => Promise<boolean>;
    youtubeOpenLogin: () => Promise<void>;
    onYoutubeLoginComplete: (cb: () => void) => () => void;
    // Drives
    detectDrives: () => Promise<DriveInfo[]>;
    browseDrive: () => Promise<DriveInfo | null>;
    // Music sync
    startSync: (opts: { groups: SyncGroup[]; musicPath: string }) => Promise<unknown>;
    onSyncProgress: (cb: (data: SyncProgress) => void) => () => void;
    // GPX
    browseGpx: () => Promise<string[]>;
    syncGpx: (opts: { gpxFiles: string[]; mapsPath: string }) => Promise<unknown>;
    onGpxProgress: (cb: (data: SyncProgress) => void) => () => void;
    // App
    getTempDir: () => Promise<string>;
    // Window
    minimize: () => void;
    maximize: () => void;
    close: () => void;
  };
}
