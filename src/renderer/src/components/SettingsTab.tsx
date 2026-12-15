const CLIENT_ID = import.meta.env['VITE_SPOTIFY_CLIENT_ID'] as string | undefined;

export default function SettingsTab() {
  return (
    <div>
      <div className="tab-header">
        <h1>Settings</h1>
        <p className="subtitle">Configure your Spotify developer credentials</p>
      </div>

      <div className="card">
        <h2 style={{ marginBottom: 12 }}>Spotify App</h2>
        <p className="muted" style={{ marginBottom: 12, lineHeight: 1.6 }}>
          Set <code style={{ fontSize: 11 }}>VITE_SPOTIFY_CLIENT_ID</code> in your{' '}
          <code style={{ fontSize: 11 }}>.env</code> file. Register this Redirect URI in your
          Spotify app (App type: <strong style={{ color: 'var(--text-dim)' }}>API/SDKs</strong>):
        </p>
        <code className="code-block" style={{ marginBottom: 16 }}>http://127.0.0.1:8888/callback</code>

        <div className="drive-chip" style={{ marginBottom: 0 }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
            style={{ width: 20, height: 20, color: CLIENT_ID ? 'var(--accent)' : 'var(--text-muted)' }}>
            {CLIENT_ID
              ? <><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></>
              : <><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></>
            }
          </svg>
          <div>
            <span>{CLIENT_ID ? 'Client ID loaded' : 'Client ID not set'}</span>
            <span className="muted">
              {CLIENT_ID ? `${CLIENT_ID.slice(0, 8)}…` : 'Add VITE_SPOTIFY_CLIENT_ID to .env'}
            </span>
          </div>
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginBottom: 12 }}>Dependencies</h2>
        <p className="muted" style={{ lineHeight: 1.6 }}>
          <strong style={{ color: 'var(--text-dim)' }}>yt-dlp</strong> downloads audio from YouTube.
          Coros Sync downloads it automatically on first sync (~10 MB) — no installation needed.
        </p>
        <p className="muted" style={{ marginTop: 10, lineHeight: 1.6 }}>
          <strong style={{ color: 'var(--text-dim)' }}>YouTube account</strong> (optional) — connect
          via Music Sync → Step 01 to improve download reliability and bypass rate limits.
          Cookies are read from the in-app session; no manual export required.
        </p>
      </div>

      <div className="card">
        <h2 style={{ marginBottom: 12 }}>How it works</h2>
        <ol style={{ paddingLeft: 20, color: 'var(--text-muted)', fontSize: 13, lineHeight: 2 }}>
          <li>Authenticate via Spotify Web API with PKCE (no secret required)</li>
          <li>Select a playlist — Coros Sync reads the track list via the Spotify API</li>
          <li>Tracks are classified into workout folders by BPM &amp; energy level</li>
          <li>
            <strong style={{ color: 'var(--text-dim)' }}>yt-dlp</strong> searches YouTube for each
            track and downloads as MP3 with embedded artwork &amp; metadata
          </li>
          <li>New files are copied to your Coros <code style={{ fontSize: 11 }}>/Music</code> folder — existing files are skipped</li>
          <li>GPX map files can be similarly upserted into <code style={{ fontSize: 11 }}>/Maps</code></li>
        </ol>
      </div>
    </div>
  );
}
