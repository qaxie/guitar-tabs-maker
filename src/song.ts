// The song model. Later this becomes the JSON your editor reads and writes.

/** One fretted note: string 1 = high E, string 6 = low E. */
export interface TabPosition {
  str: number
  fret: number
  /** Hammer-on (to a higher fret) or pull-off (to a lower one) into the next note on this string. */
  legato?: boolean
  /** Slide into the next note on this string. */
  slide?: boolean
  /** Bend up by this many half steps: 1 = ½, 2 = full, 3 = 1½, 4 = 2. */
  bend?: number
  /** Let the bend back down. */
  release?: boolean
  vibrato?: boolean
  /** Dead (muted) note, written as x. */
  muted?: boolean
}

export interface Beat {
  /** VexFlow duration: 'w', 'h', 'q', '8', '16' */
  duration: string
  /** 1 = dotted (1.5× as long) */
  dots?: number
  /** Tied from the previous beat: holds the previous beat's notes (kept in sync automatically). */
  tied?: boolean
  notes: TabPosition[]
  chord?: string // chord name shown above this beat
  lyric?: string // syllable shown under this beat
  /** Dynamic marking from this beat on. */
  dynamic?: Dynamic
}

export type Dynamic = 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff'
export const DYNAMICS: Dynamic[] = ['pp', 'p', 'mp', 'mf', 'f', 'ff']

/** Where playback goes back to (segno / start) and where it goes next time through. */
export type Jump = 'D.C.' | 'D.C. al Fine' | 'D.C. al Coda' | 'D.S.' | 'D.S. al Fine' | 'D.S. al Coda'
export const JUMPS: Jump[] = ['D.C.', 'D.C. al Fine', 'D.C. al Coda', 'D.S.', 'D.S. al Fine', 'D.S. al Coda']

/** segno: D.S. comes back here · coda: the coda starts here · toCoda: leave for the coda after this measure · fine: the end */
export type Marker = 'segno' | 'coda' | 'toCoda' | 'fine'
export const MARKERS: Marker[] = ['segno', 'coda', 'toCoda', 'fine']

export interface Measure {
  beats: Beat[]
  /** In a repeated section: the passes this measure is played on (1st / 2nd ending…). */
  ending?: number[]
  marker?: Marker
  /** Jump at the end of this measure. */
  jump?: Jump
}

export interface Section {
  name: string // "Intro", "Verse", ...
  tempo?: string // e.g. "Moderate Rock"
  repeat?: number // play the section this many times
  measures: Measure[]
}

/** A chord diagram. frets[0] is the low E string ... frets[5] the high E. */
export interface ChordShape {
  name: string
  frets: (number | 'x')[] // 0 = open, 'x' = not played
  fingers?: (number | null)[] // 1-4, shown under the diagram
}

export interface Song {
  title: string
  credits?: string
  timeSignature: string
  /** Playback speed in quarter notes per minute (default 100). */
  bpm?: number
  /** Sounding MIDI note of each open string, index 1 = high E … 6 = low E (index 0 unused). Default: standard. */
  tuning?: number[]
  /** Optional custom diagrams; any chord not listed is derived from the tab. */
  chordShapes?: ChordShape[]
  /** Small print at the bottom of page 1. */
  copyright?: string[]
  sections: Section[]
}

// --- Demo song ---------------------------------------------------------

const E5 = [{ str: 6, fret: 0 }, { str: 5, fret: 2 }]
const G5 = [{ str: 6, fret: 3 }, { str: 5, fret: 5 }]
const A5 = [{ str: 5, fret: 0 }, { str: 4, fret: 2 }]
const C5 = [{ str: 5, fret: 3 }, { str: 4, fret: 5 }]
const D5 = [{ str: 5, fret: 5 }, { str: 4, fret: 7 }]

/** Shorthand: n('8', E5, 'word', 'E5') */
const n = (duration: string, notes: TabPosition[], lyric?: string, chord?: string): Beat => ({
  duration, notes, lyric, chord,
})
const m = (...beats: Beat[]): Measure => ({ beats })

/** A bar of straight eighths: four of one chord, four of another. */
const eighths = (a: TabPosition[], an: string, b: TabPosition[], bn: string): Measure =>
  m(n('8', a, undefined, an), n('8', a), n('8', a), n('8', a),
    n('8', b, undefined, bn), n('8', b), n('8', b), n('8', b))

export const demoSong: Song = {
  title: 'Static Night',
  credits: 'Words and Music by Demo Writer',
  copyright: [
    '© 2026 Demo Writer. All Rights Reserved.',
    'Example arrangement created with Guitar Tabs Maker.',
  ],
  timeSignature: '4/4',
  sections: [
    {
      name: 'Intro',
      tempo: 'Moderate Rock',
      repeat: 2,
      measures: [eighths(E5, 'E5', G5, 'G5'), eighths(A5, 'A5', C5, 'C5'),
        eighths(E5, 'E5', G5, 'G5'), m(n('h', A5, undefined, 'A5'), n('h', C5, undefined, 'C5'))],
    },
    {
      name: 'Verse',
      measures: [
        m(n('8', E5, 'Wind', 'E5'), n('8', E5, 'it'), n('8', E5, 'up'), n('8', E5, 'and'),
          n('q', G5, 'let', 'G5'), n('q', G5, 'go,')),
        m(n('q', A5, 'turn', 'A5'), n('8', A5, 'the'), n('8', A5, 'dial'),
          n('8', C5, "'til", 'C5'), n('8', C5, 'it'), n('q', C5, 'glows.')),
        m(n('8', E5, 'Stat-', 'E5'), n('8', E5, 'ic'), n('8', E5, 'in'), n('8', E5, 'the'),
          n('q', G5, 'wires', 'G5'), n('q', G5, 'tonight,')),
        m(n('q', A5, 'sing', 'A5'), n('8', A5, 'a-'), n('8', A5, 'long'),
          n('h', C5, 'now.', 'C5')),
        m(n('8', E5, 'Neon', 'E5'), n('8', E5, 'hum'), n('8', E5, 'and'), n('8', E5, 'the'),
          n('q', G5, 'street', 'G5'), n('q', G5, 'lights')),
        m(n('q', A5, 'flick-', 'A5'), n('8', A5, 'er'), n('8', A5, 'on'),
          n('8', C5, 'the', 'C5'), n('8', C5, 'pave-'), n('q', C5, 'ment,')),
        m(n('8', E5, 'every', 'E5'), n('8', E5, 'sig-'), n('8', E5, 'nal'), n('8', E5, 'that'),
          n('q', G5, 'we', 'G5'), n('q', G5, 'lost')),
        m(n('q', A5, 'finds', 'A5'), n('8', A5, 'its'), n('8', A5, 'way'),
          n('h', D5, 'home.', 'D5')),
      ],
    },
    {
      name: 'Chorus',
      measures: [
        m(n('q', C5, 'Turn', 'C5'), n('q', C5, 'it'), n('h', D5, 'up,', 'D5')),
        m(n('q', E5, 'turn', 'E5'), n('q', E5, 'it'), n('h', G5, 'loud,', 'G5')),
        m(n('q', C5, "we're", 'C5'), n('q', C5, 'the'), n('h', D5, 'noise', 'D5')),
        m(n('w', E5, 'tonight.', 'E5')),
      ],
    },
  ],
}
