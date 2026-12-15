import { useState, useEffect, useCallback } from 'react';

export interface SpotifyUser {
  id: string;
  display_name: string;
  images: { url: string }[];
}

export interface SpotifyTrack {
  id: string;
  name: string;
  artists: { id: string; name: string }[];
  external_urls: { spotify: string };
}

export interface AudioFeatures {
  id: string;
  tempo: number;
  energy: number;
  valence: number;
  danceability: number;
}

export interface SpotifyPlaylist {
  id: string;
  name: string;
  tracks: { total: number };
  images: { url: string }[];
  external_urls: { spotify: string };
}

interface TokenState {
  access_token: string;
  refresh_token: string;
  expires_at: number;
}

const STORAGE_KEY = 'coros_spotify_token';
const CLIENT_ID = import.meta.env['VITE_SPOTIFY_CLIENT_ID'] as string;

function loadToken(): TokenState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as TokenState) : null;
  } catch {
    return null;
  }
}

function saveToken(t: TokenState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
}

export function useSpotify() {
  const [token, setToken] = useState<TokenState | null>(loadToken);
  const [user, setUser] = useState<SpotifyUser | null>(null);
  const [playlists, setPlaylists] = useState<SpotifyPlaylist[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Register IPC listeners once
  useEffect(() => {
    window.api.onAuthSuccess((t) => {
      const state: TokenState = {
        access_token: t.access_token,
        refresh_token: t.refresh_token,
        expires_at: Date.now() + t.expires_in * 1000,
      };
      saveToken(state);
      setToken(state);
      setError(null);
    });
    window.api.onAuthError((msg) => {
      setError(msg);
      setLoading(false);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh token if expired
  const getValidToken = useCallback(async (): Promise<string> => {
    if (!token) throw new Error('Not authenticated');
    if (Date.now() < token.expires_at - 60_000) return token.access_token;

    try {
      const refreshed = (await window.api.spotifyRefresh(token.refresh_token, CLIENT_ID)) as {
        access_token: string;
        expires_in: number;
      };
      const updated: TokenState = {
        ...token,
        access_token: refreshed.access_token,
        expires_at: Date.now() + refreshed.expires_in * 1000,
      };
      saveToken(updated);
      setToken(updated);
      return updated.access_token;
    } catch (e) {
      // Token revoked or invalid — clear all auth state so user can re-authenticate
      localStorage.removeItem(STORAGE_KEY);
      setToken(null);
      setUser(null);
      setPlaylists([]);
      throw e;
    }
  }, [token]);

  // Load user + playlists when token changes
  useEffect(() => {
    if (!token) { setUser(null); setPlaylists([]); return; }

    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const at = await getValidToken();
        const me = (await window.api.spotifyApi('/v1/me', at)) as SpotifyUser;
        if (!cancelled) setUser(me);

        let url = '/v1/me/playlists?limit=50';
        const all: SpotifyPlaylist[] = [];
        while (url) {
          const path = url.startsWith('https://api.spotify.com')
            ? url.replace('https://api.spotify.com', '')
            : url;
          const page = (await window.api.spotifyApi(path, at)) as {
            items: SpotifyPlaylist[];
            next: string | null;
          };
          all.push(...page.items);
          url = page.next ? page.next.replace('https://api.spotify.com', '') : '';
        }
        if (!cancelled) setPlaylists(all);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = useCallback(async () => {
    if (!CLIENT_ID) { setError('VITE_SPOTIFY_CLIENT_ID is not set in .env'); return; }
    setLoading(true);
    setError(null);
    await window.api.spotifyAuth(CLIENT_ID);
  }, []);

  const disconnect = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setToken(null);
    setUser(null);
    setPlaylists([]);
    setError(null);
  }, []);

  return { token, user, playlists, loading, error, connect, disconnect, getValidToken, isConnected: !!token };
}

// ── Track/feature helpers ──────────────────────────────────────────────────────

export async function fetchPlaylistTracks(playlistId: string, at: string): Promise<SpotifyTrack[]> {
  const tracks: SpotifyTrack[] = [];
  let url: string | null = `/v1/playlists/${playlistId}/tracks?limit=50`;
  while (url) {
    const p = url.startsWith('https://api.spotify.com') ? url.replace('https://api.spotify.com', '') : url;
    const page = await window.api.spotifyApi(p, at) as {
      items: { track: SpotifyTrack | null }[];
      next: string | null;
    };
    for (const item of page.items) {
      if (item.track?.id && item.track.external_urls?.spotify) tracks.push(item.track);
    }
    url = page.next;
  }
  return tracks;
}

export async function fetchAudioFeaturesSafe(trackIds: string[], at: string): Promise<Map<string, AudioFeatures> | null> {
  const map = new Map<string, AudioFeatures>();
  try {
    for (let i = 0; i < trackIds.length; i += 100) {
      const batch = trackIds.slice(i, i + 100);
      const res = await window.api.spotifyApi(`/v1/audio-features?ids=${batch.join(',')}`, at) as {
        audio_features: (AudioFeatures | null)[];
      };
      res.audio_features.forEach((f) => { if (f) map.set(f.id, f); });
    }
    return map.size > 0 ? map : null;
  } catch {
    return null;
  }
}

export async function fetchArtistGenresSafe(artistIds: string[], at: string): Promise<Map<string, string[]> | null> {
  const map = new Map<string, string[]>();
  const unique = [...new Set(artistIds)];
  try {
    for (let i = 0; i < unique.length; i += 50) {
      const batch = unique.slice(i, i + 50);
      const res = await window.api.spotifyApi(`/v1/artists?ids=${batch.join(',')}`, at) as {
        artists: ({ id: string; genres: string[] } | null)[];
      };
      res.artists.forEach((a) => { if (a) map.set(a.id, a.genres); });
    }
    return map;
  } catch {
    return null;
  }
}

const ENERGY_GENRES = new Set([
  'hip-hop', 'rap', 'trap', 'hardstyle', 'drum and bass', 'dnb', 'dubstep',
  'techno', 'edm', 'hard rock', 'metal', 'heavy metal', 'punk', 'trance',
  'gabber', 'hard bass', 'breakbeat', 'workout', 'bass music',
]);

const MORNING_GENRES = new Set([
  'acoustic', 'folk', 'indie folk', 'singer-songwriter', 'soft rock', 'ambient',
  'jazz', 'bossa nova', 'reggae', 'soul', 'r&b', 'indie pop', 'lo-fi',
  'lofi', 'chillhop', 'chillout', 'chill', 'new age', 'easy listening',
]);

export function classifyTrack(
  track: SpotifyTrack,
  features?: AudioFeatures | null,
  genreMap?: Map<string, string[]> | null
): string {
  if (features) {
    const { tempo, energy, valence } = features;
    if ((energy >= 0.70 && tempo >= 128) || energy >= 0.85) return 'Energy';
    if (energy < 0.50 || (energy < 0.62 && valence > 0.55 && tempo < 118)) return 'Morning Good Vibes';
    return 'Motivational';
  }

  if (genreMap) {
    const genres = track.artists.flatMap((a) => (genreMap.get(a.id) ?? []).map((g) => g.toLowerCase()));
    if (genres.some((g) => ENERGY_GENRES.has(g) || [...ENERGY_GENRES].some((e) => g.includes(e)))) return 'Energy';
    if (genres.some((g) => MORNING_GENRES.has(g) || [...MORNING_GENRES].some((m) => g.includes(m)))) return 'Morning Good Vibes';
  }

  const text = track.name.toLowerCase();
  if (/\b(pump|power|beast|fire|rage|intense|workout|hard|sprint)\b/.test(text)) return 'Energy';
  if (/\b(chill|morning|relax|calm|easy|acoustic|gentle|sunrise)\b/.test(text)) return 'Morning Good Vibes';

  return 'Motivational';
}
