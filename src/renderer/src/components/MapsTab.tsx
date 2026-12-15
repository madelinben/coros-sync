import { useState, useEffect } from 'react';
import type { DriveState } from '../App';
import DriveSelector from './DriveSelector';

interface Props {
  drive: DriveState | null;
  onDriveChange: (d: DriveState | null) => void;
}

export default function MapsTab({ drive, onDriveChange }: Props) {
  const [gpxFiles, setGpxFiles] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [skipped, setSkipped] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const remove = window.api.onGpxProgress((data) => {
      if (data.type === 'done') {
        setCopied(data.copied ?? 0);
        setSkipped(data.skipped ?? 0);
        setSyncing(false);
      }
    });
    return remove;
  }, []);

  async function browseGpx() {
    const files = await window.api.browseGpx();
    if (files.length > 0) setGpxFiles((prev) => [...new Set([...prev, ...files])]);
  }

  function removeFile(path: string) {
    setGpxFiles((prev) => prev.filter((f) => f !== path));
  }

  async function syncGpx() {
    if (!drive?.mapsPath || gpxFiles.length === 0) return;
    setSyncing(true);
    setError(null);
    setCopied(null);
    setSkipped(null);
    try {
      await window.api.syncGpx({ gpxFiles, mapsPath: drive.mapsPath });
    } catch (e) {
      setError((e as Error).message);
      setSyncing(false);
    }
  }

  const canSync = !!drive && gpxFiles.length > 0 && !syncing;
  const mapsPath = drive?.mapsPath ?? (drive ? `${drive.root}/Maps` : null);

  return (
    <div>
      <div className="tab-header">
        <h1>GPX Maps</h1>
        <p className="subtitle">Copy Strava route GPX files to your Coros watch</p>
      </div>

      {/* ── Step 1: GPX files ── */}
      <div className="card step-card">
        <div className="step-number">01</div>
        <div className="step-body">
          <h2>Select GPX Files</h2>
          <button className="btn-secondary" onClick={browseGpx}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" style={{ width: 16, height: 16 }}>
              <path d="M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3V7z" />
              <path d="M9 4v13M15 7v13" />
            </svg>
            Browse GPX Files
          </button>

          {gpxFiles.length > 0 && (
            <ul className="file-list" style={{ marginTop: 12 }}>
              {gpxFiles.map((f) => (
                <li key={f}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3V7z" />
                  </svg>
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {f.split(/[\\/]/).pop()}
                  </span>
                  <button
                    className="btn-link"
                    style={{ fontSize: 11, color: 'var(--text-muted)' }}
                    onClick={() => removeFile(f)}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="step-arrow">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 18, height: 18 }}>
            <path d="M9 18l6-6-6-6" />
          </svg>
        </div>
      </div>

      {/* ── Step 2: Drive ── */}
      <div className="card step-card">
        <div className="step-number">02</div>
        <div className="step-body">
          <h2>Coros Drive</h2>
          {drive && !drive.mapsPath && (
            <p style={{ color: '#ff5f57', fontSize: 12, marginBottom: 8 }}>
              No Maps folder found on this drive — it will be created automatically.
            </p>
          )}
          {mapsPath && drive && (
            <p className="muted" style={{ marginBottom: 8 }}>Maps folder: {mapsPath}</p>
          )}
          <DriveSelector drive={drive} onDriveChange={onDriveChange} />
        </div>
        <div className="step-arrow">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 18, height: 18 }}>
            <path d="M9 18l6-6-6-6" />
          </svg>
        </div>
      </div>

      {/* ── Step 3: Copy ── */}
      <div className="card step-card">
        <div className="step-number">03</div>
        <div className="step-body">
          <h2>Copy Maps</h2>
          {error && <p style={{ color: '#ff5f57', fontSize: 12, marginBottom: 8 }}>{error}</p>}

          {copied == null ? (
            <button className="btn-primary large" onClick={syncGpx} disabled={!canSync}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 18, height: 18 }}>
                <polyline points="5 12 12 5 19 12" />
                <line x1="12" y1="5" x2="12" y2="19" />
              </svg>
              {syncing ? 'Copying…' : 'Copy to Watch'}
            </button>
          ) : (
            <>
              <div className="result-chips">
                <div className="chip green"><span>{copied}</span> copied</div>
                <div className="chip grey"><span>{skipped}</span> already exist</div>
              </div>
              <button
                className="btn-secondary"
                onClick={() => { setCopied(null); setSkipped(null); setGpxFiles([]); }}
              >
                Copy More
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
