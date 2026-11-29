// Fingering guesses and barre detection for chord diagrams.
// frets[0] is the low E string ... frets[5] the high E; 'x' = not played, 0 = open.

export type Frets = (number | 'x')[]

const fretted = (f: number | 'x'): f is number => f !== 'x' && f > 0

/** Can one finger lie flat across strings a..b (indexes) at `fret`? Everything between must be held at or above it. */
function canBarre(frets: Frets, a: number, b: number, fret: number): boolean {
  for (let i = a; i <= b; i++) {
    const f = frets[i]
    if (!fretted(f) || f < fret) return false
  }
  return true
}

/**
 * Guess which finger (1-4) holds each note, the way most players would:
 *  1. one finger per note, in order of fret (then low string to high), each at
 *     least one more than the last and leaving a gap for a skipped fret;
 *  2. if that needs a fifth finger, barre the lowest fret with finger 1;
 *  3. if it still does, neighbouring notes on the same fret share a finger.
 */
export function guessFingers(frets: Frets): (number | null)[] {
  const notes = frets
    .map((f, i) => ({ i, f }))
    .filter((n): n is { i: number; f: number } => fretted(n.f))
    .sort((a, b) => a.f - b.f || a.i - b.i)
  const empty: (number | null)[] = frets.map(() => null)
  if (notes.length === 0) return empty
  const low = notes[0].f

  const assign = (barre: boolean, shareRuns: boolean) => {
    const out = [...empty]
    let prev = 0
    if (barre) {
      for (const n of notes) if (n.f === low) out[n.i] = 1
      prev = 1
    }
    const rest = notes.filter((n) => !(barre && n.f === low))
    rest.forEach((n, k) => {
      const before = rest[k - 1]
      if (shareRuns && before && before.f === n.f && before.i === n.i - 1 && canBarre(frets, before.i, n.i, n.f)) {
        out[n.i] = out[before.i] // a partial barre
        return
      }
      prev = Math.max(prev + 1, 1 + n.f - low)
      out[n.i] = prev
    })
    return out
  }
  const fits = (f: (number | null)[]) => f.every((x) => x === null || x <= 4)

  const simple = assign(false, false)
  if (fits(simple)) return simple
  const lowNotes = notes.filter((n) => n.f === low)
  const canUseBarre = lowNotes.length >= 2 && canBarre(frets, lowNotes[0].i, lowNotes[lowNotes.length - 1].i, low)
  if (canUseBarre) {
    const barred = assign(true, false)
    if (fits(barred)) return barred
  }
  return assign(canUseBarre, true).map((f) => (f === null ? null : Math.min(4, f)))
}

export interface Barre {
  fret: number
  from: number // string index (0 = low E)
  to: number
  finger: number
}

/** Places where one finger holds the same fret on several strings it can lie across. */
export function findBarres(frets: Frets, fingers: (number | null)[] | undefined): Barre[] {
  if (!fingers) return []
  const out: Barre[] = []
  const seen = new Set<string>()
  frets.forEach((f, i) => {
    const finger = fingers[i]
    if (!fretted(f) || !finger) return
    const key = `${finger}:${f}`
    if (seen.has(key)) return
    seen.add(key)
    const same = frets
      .map((g, j) => (g === f && fingers[j] === finger ? j : -1))
      .filter((j) => j >= 0)
    if (same.length < 2) return
    const from = same[0]
    const to = same[same.length - 1]
    if (canBarre(frets, from, to, f)) out.push({ fret: f, from, to, finger })
  })
  return out
}
