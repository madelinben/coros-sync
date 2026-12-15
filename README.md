# Coros Sync

Sync Spotify playlists and Strava GPX files to your Coros watch over USB.

## Prerequisites

| Tool | Version | Install |
|------|---------|---------|
| Node.js | 20+ | [nodejs.org](https://nodejs.org) |
| pnpm | 9+ | `npm i -g pnpm` |
| Python | 3.9+ | [python.org](https://python.org) |
| spotdl | latest | `pip install spotdl` |

> **WSL2 users:** run `spotdl` from your Linux environment. The app detects WSL2 automatically and disables GPU rendering.

## Setup

### 1. Clone and install

```bash
git clone <repo-url>
cd coros-sync
pnpm install
```

If pnpm skips the electron/esbuild download steps, run manually:

```bash
node node_modules/electron/install.js
node node_modules/esbuild/install.js
```

### 2. Create a Spotify app

1. Go to [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) and create an app
2. Under **Edit Settings → Redirect URIs**, add exactly:
   ```
   http://127.0.0.1:8888/callback
   ```
3. Set **App type** to `API/SDKs`
4. Copy your **Client ID**

### 3. Configure environment

Create a `.env` file in the project root:

```env
VITE_SPOTIFY_CLIENT_ID=your_client_id_here
```

> This file is gitignored. Never commit it.

### 4. Run

```bash
pnpm dev
```

## Build for distribution

```bash
pnpm dist
```

Output is in `dist/`. Targets: `.dmg` (macOS), `.exe` installer (Windows), `.AppImage` (Linux).

## Usage

1. **Connect Spotify** — click "Connect with Spotify", sign in, and allow access
2. **Select a playlist** — browse or search your playlists
3. **Plug in your Coros watch** via USB and select the drive
4. **Start Sync** — spotdl downloads missing tracks to a temp folder, then copies MP3s to the watch's `/Music` directory (existing files are skipped)

For GPX maps, use the **Maps** tab and select a `.gpx` file to copy to `/Maps`.

## Why spotdl?

Spotify's Web API provides playlist metadata (track names, artists, album art) but **not audio**. All audio is DRM-encrypted and cannot be downloaded directly via the API. spotdl works by matching each track to a YouTube source and downloading it as an MP3 — this is the only viable approach for a native desktop app without a paid audio licensing agreement.

## Project structure

```
src/
  main/       — Electron main process (OAuth server, drive detection, spotdl subprocess)
  preload/    — Typed IPC bridge (contextBridge)
  renderer/   — React frontend
    hooks/    — useSpotify (PKCE auth, token refresh, playlists)
    components/ — MusicTab, MapsTab, SettingsTab, DriveSelector
```
