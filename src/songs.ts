// Several songs in the browser's storage: an index of titles plus one entry per song.
import type { Song } from './song'

const INDEX_KEY = 'guitar-tabs-maker:library'
const SONG_KEY = (id: string) => `guitar-tabs-maker:song:${id}`
const OLD_KEY = 'guitar-tabs-maker:song' // the single song saved before there was a list

export interface SongInfo {
  id: string
  title: string
  updated: number // ms since epoch
}

interface Index {
  current: string | null
  songs: SongInfo[]
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)

function readIndex(): Index {
  try {
    const raw = localStorage.getItem(INDEX_KEY)
    if (raw) return JSON.parse(raw)
  } catch { /* start fresh */ }
  const index: Index = { current: null, songs: [] }
  // Bring over a song saved by an older version.
  const old = localStorage.getItem(OLD_KEY)
  if (old) {
    try {
      const song: Song = JSON.parse(old)
      const id = newId()
      localStorage.setItem(SONG_KEY(id), old)
      index.songs.push({ id, title: song.title, updated: Date.now() })
      index.current = id
      localStorage.removeItem(OLD_KEY)
    } catch { /* ignore a broken old save */ }
  }
  writeIndex(index)
  return index
}

const writeIndex = (index: Index) => localStorage.setItem(INDEX_KEY, JSON.stringify(index))

/** Songs, most recently changed first. */
export function listSongs(): SongInfo[] {
  return [...readIndex().songs].sort((a, b) => b.updated - a.updated)
}

export function loadSong(id: string): Song | undefined {
  const raw = localStorage.getItem(SONG_KEY(id))
  return raw ? JSON.parse(raw) : undefined
}

/** The song that was open last time, if any. */
export function currentSong(): { id: string; song: Song } | undefined {
  const { current } = readIndex()
  const song = current ? loadSong(current) : undefined
  return current && song ? { id: current, song } : undefined
}

export function saveSong(id: string, song: Song) {
  localStorage.setItem(SONG_KEY(id), JSON.stringify(song))
  const index = readIndex()
  const info = index.songs.find((s) => s.id === id)
  if (info) {
    info.title = song.title
    info.updated = Date.now()
  } else index.songs.push({ id, title: song.title, updated: Date.now() })
  index.current = id
  writeIndex(index)
}

/** Store a new song and make it the current one. */
export function addSong(song: Song): string {
  const id = newId()
  saveSong(id, song)
  return id
}

export function deleteSong(id: string) {
  localStorage.removeItem(SONG_KEY(id))
  const index = readIndex()
  index.songs = index.songs.filter((s) => s.id !== id)
  if (index.current === id) index.current = null
  writeIndex(index)
}

// --- Backups: every song in one file ---------------------------------------------------

const BACKUP_TYPE = 'guitar-tabs-maker/library'

export interface Backup {
  type: typeof BACKUP_TYPE
  version: 1
  exported: string // ISO date
  songs: Song[]
}

/** Does this look like a song (enough to open and draw)? */
export function isSong(data: unknown): data is Song {
  const s = data as Song
  return !!s && typeof s === 'object' && typeof s.timeSignature === 'string' &&
    Array.isArray(s.sections) && s.sections.every((sec) => sec && Array.isArray(sec.measures))
}

export const isBackup = (data: unknown): data is Backup =>
  !!data && (data as Backup).type === BACKUP_TYPE && Array.isArray((data as Backup).songs)

/** Every song, most recently changed first. */
export function exportAll(): Backup {
  const songs = listSongs().map((s) => loadSong(s.id)).filter((s): s is Song => !!s)
  return { type: BACKUP_TYPE, version: 1, exported: new Date().toISOString(), songs }
}

/**
 * Add the songs from a backup. Nothing is replaced, and songs identical to one
 * already in the list are skipped, so importing the same backup twice is harmless.
 */
export function importAll(backup: Backup): { added: number; skipped: number; invalid: number } {
  const current = readIndex().current
  const existing = new Set(listSongs().map((s) => localStorage.getItem(SONG_KEY(s.id))))
  const result = { added: 0, skipped: 0, invalid: 0 }
  // Oldest first, so the list keeps the backup's order (newest at the top).
  for (const song of [...backup.songs].reverse()) {
    if (!isSong(song)) result.invalid++
    else if (existing.has(JSON.stringify(song))) result.skipped++
    else {
      addSong(song)
      existing.add(JSON.stringify(song))
      result.added++
    }
  }
  // Adding songs makes each the current one; put back the song that was open.
  const index = readIndex()
  index.current = current
  writeIndex(index)
  return result
}
