// A library of common chord shapes (standard tuning), low E string first.
import type { Frets } from './fingering'
import type { TabPosition } from './song'

/** Shapes written low E to high E; x = not played. */
const SHAPES: Record<string, string> = {
  // Major
  C: 'x32010', 'C#': 'x46664', D: 'xx0232', Eb: 'xx1343', E: '022100', F: '133211',
  'F#': '244322', G: '320003', Ab: '466544', A: 'x02220', Bb: 'x13331', B: 'x24442',
  // Minor
  Cm: 'x35543', 'C#m': 'x46654', Dm: 'xx0231', Ebm: 'xx1342', Em: '022000', Fm: '133111',
  'F#m': '244222', Gm: '355333', Abm: '466444', Am: 'x02210', Bbm: 'x13321', Bm: 'x24432',
  // Dominant 7th
  C7: 'x32310', D7: 'xx0212', E7: '020100', F7: '131211', G7: '320001', A7: 'x02020', B7: 'x21202',
  // Minor 7th
  Cm7: 'x35343', Dm7: 'xx0211', Em7: '020000', 'F#m7': '242222', Gm7: '353333', Am7: 'x02010', Bm7: 'x20202',
  // Major 7th
  Cmaj7: 'x32000', Dmaj7: 'xx0222', Emaj7: '021100', Fmaj7: 'xx3210', Gmaj7: '320002', Amaj7: 'x02120',
  // Suspended / added
  Dsus2: 'xx0230', Dsus4: 'xx0233', Esus4: '022200', Asus2: 'x02200', Asus4: 'x02230', Cadd9: 'x32030',
}

const ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const PITCH: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8,
  A: 9, 'A#': 10, Bb: 10, B: 11,
}

const parse = (s: string): Frets => [...s].map((c) => (c === 'x' ? 'x' : Number(c)))

const LIBRARY = new Map<string, Frets>(Object.entries(SHAPES).map(([k, v]) => [k, parse(v)]))
// Power chords for every root, in the lowest position: root on the low E or the A string.
ROOTS.forEach((root, pc) => {
  const onE = (pc - 4 + 12) % 12
  const onA = (pc - 9 + 12) % 12
  LIBRARY.set(`${root}5`, onE <= onA ? [onE, onE + 2, 'x', 'x', 'x', 'x'] : ['x', onA, onA + 2, 'x', 'x', 'x'])
})

/** All chord names, for autocomplete. */
export const chordNames = () => [...LIBRARY.keys()]

/** The shape for a chord name, accepting other spellings of the root (Db = C#, A#m = Bbm…). */
export function findChord(name: string): Frets | undefined {
  const exact = LIBRARY.get(name.trim())
  if (exact) return exact
  const m = name.trim().match(/^([A-G][#b]?)(.*)$/)
  if (!m || PITCH[m[1]] === undefined) return undefined
  return LIBRARY.get(ROOTS[PITCH[m[1]]] + m[2])
}

/** The shape as tab notes (string 6 = low E). */
export function shapeNotes(frets: Frets): TabPosition[] {
  return frets.flatMap((f, i) => (f === 'x' ? [] : [{ str: 6 - i, fret: f }]))
}
