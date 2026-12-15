import { useState } from 'react';
import type { DriveState } from '../App';

interface Props {
  drive: DriveState | null;
  onDriveChange: (d: DriveState | null) => void;
}

export default function DriveSelector({ drive, onDriveChange }: Props) {
  const [detecting, setDetecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function detect() {
    setDetecting(true);
    setError(null);
    try {
      const drives = await window.api.detectDrives();
      if (drives.length === 0) {
        setError('No Coros drive detected. Connect your watch via USB and try again.');
      } else {
        onDriveChange(drives[0]);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDetecting(false);
    }
  }

  async function browse() {
    const result = await window.api.browseDrive();
    if (result) onDriveChange(result);
  }

  if (drive) {
    return (
      <div className="drive-chip">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <rect x="2" y="8" width="20" height="12" rx="2" />
          <circle cx="12" cy="14" r="2" />
        </svg>
        <div>
          <span>{drive.label}</span>
          <span className="muted">{drive.musicPath}</span>
        </div>
        <button
          className="btn-link"
          onClick={() => {
            setDetecting(false);
            setError(null);
            onDriveChange(null);
          }}
        >
          Change
        </button>
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button className="btn-secondary" onClick={detect} disabled={detecting}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <rect x="2" y="8" width="20" height="12" rx="2" />
            <path d="M6 8V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2" />
            <circle cx="12" cy="14" r="2" />
          </svg>
          {detecting ? 'Detecting…' : 'Detect Watch'}
        </button>
        <button className="btn-link" onClick={browse}>
          Browse manually
        </button>
      </div>
      {error && <p style={{ color: '#ff5f57', fontSize: 12, marginTop: 8 }}>{error}</p>}
    </div>
  );
}
