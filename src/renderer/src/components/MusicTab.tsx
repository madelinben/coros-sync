import { useState, useEffect, useRef, useMemo } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { DriveState } from '../App';
import type { SpotifyPlaylist } from '../hooks/useSpotify';
import {
  useSpotify,
  fetchPlaylistTracks,
  fetchAudioFeaturesSafe,
  fetchArtistGenresSafe,
  classifyTrack,
} from '../hooks/useSpotify';
import DriveSelector from './DriveSelector';

type SpotifyHook = ReturnType<typeof useSpotify>;

interface Props {
  spotify: SpotifyHook;
  drive: DriveState | null;
  onDriveChange: (d: DriveState | null) => void;
}

type SyncPhase = 'idle' | 'analyzing' | 'running' | 'done';

interface SyncResult { copied: number; skipped: number; total: number; errors: number }
interface GroupSummary { folder: string; count: number; copied: number }

const COLS = 5;
const ROW_H = 138;

const FOLDER_ICONS: Record<string, string> = {
  'Morning Good Vibes': '🌅',
  'Energy': '⚡',
  'Motivational': '🔥',
};

export default function MusicTab({ spotify, drive, onDriveChange }: Props) {
  const { user, playlists, loading, error, connect, disconnect, isConnected, getValidToken } = spotify;

  const [search, setSearch] = useState('');
  const [selectedPlaylist, setSelectedPlaylist] = useState<SpotifyPlaylist | null>(null);
  const [syncPhase, setSyncPhase] = useState<SyncPhase>('idle');
  const [overallProgress, setOverallProgress] = useState(0);
  const [currentTrack, setCurrentTrack] = useState<string | null>(null);
  const [trackPercent, setTrackPercent] = useState(0);
  const [trackSpeed, setTrackSpeed] = useState<string | undefined>();
  const [trackEta, setTrackEta] = useState<string | undefined>();
  const [doneTracks, setDoneTracks] = useState(0);
  const [totalTracks, setTotalTracks] = useState(0);
  const [statusLine, setStatusLine] = useState('');
  const [logLines, setLogLines] = useState<string[]>([]);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [syncGroups, setSyncGroups] = useState<GroupSummary[]>([]);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [errorCount, setErrorCount] = useState(0);
  const [ytConnected, setYtConnected] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Check YouTube cookies on mount and after login
  useEffect(() => {
    window.api.youtubeHasCookies().then(setYtConnected);
    const remove = window.api.onYoutubeLoginComplete(() => {
      window.api.youtubeHasCookies().then(setYtConnected);
    });
    return remove;
  }, []);

  useEffect(() => {
    const remove = window.api.onSyncProgress((data) => {
      if (data.type === 'status' && data.message) {
        setStatusLine(data.message);
      } else if (data.type === 'log' && data.line) {
        setLogLines((p) => [...p.slice(-200), data.line!]);
      } else if (data.type === 'track-start') {
        setCurrentTrack(data.trackName ?? null);
        setTrackPercent(0);
        setTrackSpeed(undefined);
        setTrackEta(undefined);
        if (data.current != null && data.total != null) {
          setDoneTracks(data.current - 1);
          setTotalTracks(data.total);
          setOverallProgress(data.total > 0 ? ((data.current - 1) / data.total) * 100 : 0);
        }
      } else if (data.type === 'track-progress') {
        if (data.percent != null) setTrackPercent(data.percent);
        setTrackSpeed(data.speed);
        setTrackEta(data.eta);
      } else if (data.type === 'track-done') {
        if (data.current != null && data.total != null) {
          setDoneTracks(data.current);
          setOverallProgress(data.total > 0 ? (data.current / data.total) * 100 : 100);
        }
      } else if (data.type === 'track-error') {
        setErrorCount((n) => n + 1);
      } else if (data.type === 'group-done' && data.folder !== undefined) {
        setSyncGroups((prev) =>
          prev.map((g) => (g.folder === data.folder ? { ...g, copied: data.copied as number ?? 0 } : g))
        );
      } else if (data.type === 'done') {
        setSyncPhase('done');
        setCurrentTrack(null);
        setResult({
          copied: data.copied as number ?? 0,
          skipped: (data.skipped as number) ?? 0,
          total: data.total ?? 0,
          errors: errorCount,
        });
      }
    });
    return remove;
  }, [errorCount]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logLines]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? playlists.filter((pl) => pl.name.toLowerCase().includes(q)) : playlists;
  }, [playlists, search]);

  const rows = useMemo(() => {
    const out: SpotifyPlaylist[][] = [];
    for (let i = 0; i < filtered.length; i += COLS) out.push(filtered.slice(i, i + COLS));
    return out;
  }, [filtered]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 3,
  });

  async function startSync() {
    if (!selectedPlaylist || !drive) return;

    setSyncPhase('analyzing');
    setOverallProgress(0);
    setTrackPercent(0);
    setCurrentTrack(null);
    setDoneTracks(0);
    setTotalTracks(0);
    setLogLines([]);
    setStatusLine('Fetching playlist tracks…');
    setResult(null);
    setSyncGroups([]);
    setSyncError(null);
    setErrorCount(0);

    try {
      const at = await getValidToken();
      let groups: { folder: string; trackUrls: string[] }[];

      try {
        console.log('[sync] fetching tracks for playlist', selectedPlaylist.id);
        const tracks = await fetchPlaylistTracks(selectedPlaylist.id, at);
        console.log('[sync] got', tracks.length, 'tracks');
        if (tracks.length === 0) throw new Error('empty');

        setStatusLine('Analyzing tracks…');
        const features = await fetchAudioFeaturesSafe(tracks.map((t) => t.id), at);
        console.log('[sync] audio features:', features ? `${features.size} tracks` : 'unavailable');

        let genreMap = null;
        if (!features) {
          const artistIds = tracks.flatMap((t) => t.artists.map((a) => a.id));
          genreMap = await fetchArtistGenresSafe(artistIds, at);
        }

        const groupMap = new Map<string, string[]>();
        for (const track of tracks) {
          const af = features?.get(track.id) ?? null;
          const folder = classifyTrack(track, af, genreMap);
          if (!groupMap.has(folder)) groupMap.set(folder, []);
          const query = `${track.name} - ${track.artists.map((a) => a.name).join(', ')}`;
          groupMap.get(folder)!.push(query);
        }
        groups = Array.from(groupMap.entries()).map(([folder, trackUrls]) => ({ folder, trackUrls }));
        console.log('[sync] classified:', groups.map((g) => `${g.folder}(${g.trackUrls.length})`).join(', '));
      } catch (apiErr) {
        // Spotify Web API blocked — pass playlist URL directly to yt-dlp search
        console.warn('[sync] API unavailable:', (apiErr as Error).message);
        groups = [{ folder: '', trackUrls: [selectedPlaylist.name] }];
      }

      console.log('[sync] musicPath:', drive.musicPath);
      setSyncGroups(groups.map((g) => ({
        folder: g.folder || selectedPlaylist.name,
        count: g.trackUrls.length,
        copied: 0,
      })));
      setSyncPhase('running');
      setStatusLine('Starting download…');
      await window.api.startSync({ groups, musicPath: drive.musicPath });
    } catch (e) {
      const msg = (e as Error).message;
      console.error('[sync] error:', msg);
      setSyncError(msg);
      setSyncPhase('idle');
    }
  }

  function reset() {
    setSyncPhase('idle');
    setOverallProgress(0);
    setTrackPercent(0);
    setCurrentTrack(null);
    setDoneTracks(0);
    setTotalTracks(0);
    setLogLines([]);
    setResult(null);
    setSyncGroups([]);
    setSyncError(null);
    setErrorCount(0);
  }

  const canSync = isConnected && !!selectedPlaylist && !!drive && syncPhase === 'idle';

  return (
    <div>
      <div className="tab-header">
        <h1>Music Sync</h1>
        <p className="subtitle">Download a Spotify playlist sorted into workout folders on your Coros watch</p>
      </div>

      {/* ── Step 1: Spotify + YouTube ── */}
      <div className="card step-card">
        <div className="step-number">01</div>
        <div className="step-body">
          <h2>Connect Accounts</h2>
          {!isConnected ? (
            <>
              {error && <p style={{ color: '#ff5f57', fontSize: 12, marginBottom: 8 }}>{error}</p>}
              <p className="muted">Sign in to Spotify to browse your playlists.</p>
              <button className="btn-primary" onClick={connect} disabled={loading}>
                <svg viewBox="0 0 24 24" fill="currentColor" style={{ width: 18, height: 18 }}>
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.65 14.24c-.19.29-.58.38-.86.19-2.36-1.44-5.33-1.77-8.83-.97-.34.08-.67-.13-.75-.46-.08-.34.13-.67.46-.75 3.83-.88 7.11-.5 9.75 1.13.29.19.38.57.23.86zm1.24-2.76c-.24.36-.73.48-1.09.24-2.7-1.66-6.82-2.14-10.02-1.17-.41.12-.85-.11-.97-.52-.12-.41.11-.85.52-.97 3.65-1.11 8.19-.57 11.32 1.33.37.23.48.72.24 1.09zm.11-2.87c-3.24-1.92-8.58-2.1-11.67-1.16-.5.15-1.02-.13-1.17-.62-.15-.5.13-1.02.62-1.17C9 7.4 14.96 7.6 18.69 9.82c.44.26.59.83.33 1.28-.26.44-.83.59-1.02.51z" />
                </svg>
                {loading ? 'Connecting…' : 'Connect with Spotify'}
              </button>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Spotify chip */}
              <div className="user-chip">
                {user?.images?.[0]?.url ? (
                  <img src={user.images[0].url} alt={user.display_name} />
                ) : (
                  <div style={{
                    width: 30, height: 30, borderRadius: '50%', background: 'var(--accent)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 14, fontWeight: 700,
                  }}>
                    {user?.display_name?.[0]?.toUpperCase()}
                  </div>
                )}
                <span>{user?.display_name ?? '…'}</span>
                <button className="btn-link" onClick={disconnect}>Disconnect</button>
              </div>

              {/* YouTube chip */}
              <div className="user-chip" style={{ opacity: ytConnected ? 1 : 0.7 }}>
                <div style={{
                  width: 30, height: 30, borderRadius: '50%',
                  background: ytConnected ? '#ff0000' : 'var(--surface-2)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  flexShrink: 0,
                }}>
                  <svg viewBox="0 0 24 24" fill="white" style={{ width: 14, height: 14 }}>
                    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
                  </svg>
                </div>
                <div style={{ flex: 1 }}>
                  <span>{ytConnected ? 'YouTube connected' : 'YouTube not connected'}</span>
                  {!ytConnected && (
                    <span className="muted" style={{ display: 'block', fontSize: 11 }}>
                      Optional — improves download reliability
                    </span>
                  )}
                </div>
                {ytConnected ? (
                  <span style={{ fontSize: 11, color: 'var(--accent)' }}>✓</span>
                ) : (
                  <button
                    className="btn-link"
                    onClick={() => window.api.youtubeOpenLogin()}
                  >
                    Connect
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
        <div className="step-arrow">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 18, height: 18 }}>
            <path d="M9 18l6-6-6-6" />
          </svg>
        </div>
      </div>

      {/* ── Step 2: Playlist ── */}
      <div className="card step-card">
        <div className="step-number">02</div>
        <div className="step-body">
          <h2>Select Playlist</h2>
          {!isConnected ? (
            <p className="muted">Connect Spotify to see your playlists.</p>
          ) : error ? (
            <p style={{ color: '#ff5f57', fontSize: 12 }}>{error}</p>
          ) : loading ? (
            <p className="muted">Loading playlists…</p>
          ) : (
            <>
              <div className="search-bar">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
                </svg>
                <input
                  type="text"
                  placeholder={`Search ${playlists.length} playlists…`}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  spellCheck={false}
                />
                {search && (
                  <button onClick={() => setSearch('')} className="search-clear">✕</button>
                )}
              </div>

              {filtered.length === 0 ? (
                <p className="muted" style={{ marginTop: 10 }}>No playlists match "{search}"</p>
              ) : (
                <div ref={scrollRef} className="playlist-virtual-scroll">
                  <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
                    {virtualizer.getVirtualItems().map((vRow) => (
                      <div
                        key={vRow.key}
                        style={{
                          position: 'absolute',
                          top: vRow.start,
                          left: 0,
                          right: 0,
                          display: 'grid',
                          gridTemplateColumns: `repeat(${COLS}, 1fr)`,
                          gap: 12,
                          paddingBottom: 12,
                        }}
                      >
                        {rows[vRow.index].map((pl) => (
                          <div
                            key={pl.id}
                            className={`playlist-item${selectedPlaylist?.id === pl.id ? ' selected' : ''}`}
                            onClick={() => setSelectedPlaylist(pl)}
                          >
                            {pl.images?.[0]?.url ? (
                              <img className="playlist-thumb" src={pl.images[0].url} alt={pl.name} />
                            ) : (
                              <div className="playlist-thumb-placeholder">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                                  <path d="M9 18V5l12-2v13" />
                                  <circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
                                </svg>
                              </div>
                            )}
                            <span className="playlist-name">{pl.name}</span>
                            <span className="playlist-count">{pl.tracks?.total ?? '?'} tracks</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        <div className="step-arrow">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 18, height: 18 }}>
            <path d="M9 18l6-6-6-6" />
          </svg>
        </div>
      </div>

      {/* ── Step 3: Drive ── */}
      <div className="card step-card">
        <div className="step-number">03</div>
        <div className="step-body">
          <h2>Coros Drive</h2>
          <DriveSelector drive={drive} onDriveChange={onDriveChange} />
        </div>
        <div className="step-arrow">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 18, height: 18 }}>
            <path d="M9 18l6-6-6-6" />
          </svg>
        </div>
      </div>

      {/* ── Step 4: Sync ── */}
      <div className="card step-card">
        <div className="step-number">04</div>
        <div className="step-body">
          <h2>Sync</h2>

          {syncPhase === 'idle' && (
            <>
              {selectedPlaylist && drive && (
                <div className="group-legend">
                  <span className="group-legend-item"><span>⚡</span> Energy</span>
                  <span className="group-legend-item"><span>🔥</span> Motivational</span>
                  <span className="group-legend-item"><span>🌅</span> Morning Good Vibes</span>
                  <span className="group-legend-hint">Tracks auto-sorted by BPM &amp; energy</span>
                </div>
              )}
              {syncError && (
                <p style={{ color: '#ff5f57', fontSize: 12, marginBottom: 8 }}>Error: {syncError}</p>
              )}
              <button className="btn-primary large" onClick={startSync} disabled={!canSync}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 18, height: 18 }}>
                  <polyline points="5 12 12 5 19 12" /><line x1="12" y1="5" x2="12" y2="19" />
                </svg>
                Start Sync
              </button>
            </>
          )}

          {syncPhase === 'analyzing' && (
            <div className="analyzing-wrap">
              <div className="spinner" />
              <p className="status-line">{statusLine}</p>
            </div>
          )}

          {(syncPhase === 'running' || syncPhase === 'done') && syncGroups.length > 0 && (
            <>
              {/* Overall progress */}
              {syncPhase === 'running' && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {totalTracks > 0 ? `${doneTracks} / ${totalTracks} tracks` : statusLine}
                    </span>
                    <span className="muted" style={{ fontSize: 11 }}>
                      {Math.round(overallProgress)}%
                    </span>
                  </div>
                  <div className="progress-bar-wrap">
                    <div className="progress-bar" style={{ width: `${overallProgress}%` }} />
                  </div>

                  {/* Current track */}
                  {currentTrack && (
                    <div style={{ marginTop: 10 }}>
                      <div style={{
                        fontSize: 12, color: 'var(--text-dim)',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                        marginBottom: 4,
                      }}>
                        {currentTrack}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div className="progress-bar-wrap" style={{ flex: 1, height: 3 }}>
                          <div
                            className="progress-bar"
                            style={{
                              width: `${trackPercent}%`,
                              background: 'var(--text-muted)',
                              transition: 'width 0.2s linear',
                            }}
                          />
                        </div>
                        <span style={{ fontSize: 10, color: 'var(--text-muted)', minWidth: 60, textAlign: 'right' }}>
                          {trackSpeed ?? ''}
                          {trackEta ? ` ETA ${trackEta}` : ''}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Group pills */}
              <div className="group-pills">
                {syncGroups.map((g) => (
                  <div key={g.folder} className="group-pill">
                    <span className="group-pill-icon">{FOLDER_ICONS[g.folder] ?? '📁'}</span>
                    <span className="group-pill-name">{g.folder}</span>
                    <span className="group-pill-count">
                      {syncPhase === 'done' ? `${g.copied} new` : `${g.count} tracks`}
                    </span>
                  </div>
                ))}
              </div>

              {/* Scrollable log */}
              {syncPhase === 'running' && logLines.length > 0 && (
                <pre className="log-box" ref={logRef}>{logLines.join('\n')}</pre>
              )}
            </>
          )}

          {syncPhase === 'done' && result && (
            <>
              <div className="result-chips" style={{ marginTop: 14 }}>
                <div className="chip green"><span>{result.copied}</span> new tracks</div>
                <div className="chip grey"><span>{result.skipped}</span> already exist</div>
                {result.errors > 0 && (
                  <div className="chip" style={{ background: 'rgba(255,95,87,0.12)', color: '#ff5f57' }}>
                    <span>{result.errors}</span> failed
                  </div>
                )}
              </div>
              <button className="btn-secondary" onClick={reset}>Sync Again</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
