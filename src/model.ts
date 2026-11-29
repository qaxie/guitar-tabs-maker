// Pure editing operations on the song model. They mutate in place; the
// editor snapshots the song beforehand for undo.
import type { Beat, Measure, Section, Song, TabPosition } from './song'

/** Standard tuning: sounding MIDI note of each open string (index 1 = high E ... 6 = low E). */
export const TUNING = [0, 64, 59, 55, 50, 45, 40]

/** Length of each VexFlow duration, in quarter notes. */
export const DURATIONS: Record<string, number> = { w: 4, h: 2, q: 1, '8': 0.5, '16': 0.25 }
const LONGEST_FIRST = ['w', 'h', 'q', '8', '16']

export function measureCapacity(song: Song): number {
  const [num, den] = song.timeSignature.split('/').map(Number)
  return (num * 4) / den
}

/** Length in quarter notes, counting a dot as half as much again. */
export const lengthOf = (duration: string, dots = 0) => (DURATIONS[duration] ?? 0) * (dots ? 1.5 : 1)
export const beatLength = (b: Beat) => lengthOf(b.duration, b.dots)

/** Rests that add up to `length` quarter notes, longest first. */
export function restsFor(length: number): Beat[] {
  const out: Beat[] = []
  let left = length
  for (const d of LONGEST_FIRST) {
    while (left >= DURATIONS[d] - 1e-9) {
      out.push({ duration: d, notes: [] })
      left -= DURATIONS[d]
    }
  }
  return out
}

/**
 * Rests filling [start, end) (quarter-note positions in a measure), each one
 * starting on a multiple of its own length, the way a musician writes them:
 * from 1.5 to 4 is an eighth rest then a half rest, not the other way round.
 */
export function restsBetween(start: number, end: number): Beat[] {
  const out: Beat[] = []
  let p = start
  while (end - p > 1e-9) {
    const fits = LONGEST_FIRST.find((d) => {
      const len = DURATIONS[d]
      const aligned = Math.abs(p / len - Math.round(p / len)) < 1e-9
      return aligned && p + len <= end + 1e-9
    })
    const d = fits ?? '16'
    out.push({ duration: d, notes: [] })
    p += DURATIONS[d]
  }
  return out
}

/** Merge each run of plain rests (no chord or lyric) and rewrite it on the beat grid. */
export function tidyRests(measure: Measure) {
  tidyRestsFrom(measure, 0)
}

/** tidyRests for a run of beats that starts `offset` quarter notes into the measure. */
function tidyRestsFrom(measure: Measure, offset: number) {
  const out: Beat[] = []
  let runStart = -1
  let pos = offset
  const plainRest = (b: Beat) => b.notes.length === 0 && !b.chord && !b.lyric && !b.tied
  measure.beats.forEach((b, i) => {
    if (plainRest(b)) {
      if (runStart < 0) runStart = pos
    } else {
      if (runStart >= 0) out.push(...restsBetween(runStart, pos))
      runStart = -1
      out.push(b)
    }
    pos += beatLength(b)
    if (i === measure.beats.length - 1 && runStart >= 0) out.push(...restsBetween(runStart, pos))
  })
  measure.beats = out
}

export function emptyMeasure(song: Song): Measure {
  return { beats: restsFor(measureCapacity(song)) }
}

export function emptySong(): Song {
  const song: Song = { title: 'Untitled', timeSignature: '4/4', sections: [] }
  song.sections.push({ name: 'Intro', measures: [emptyMeasure(song)] })
  return song
}

// --- Addressing measures across sections ---------------------------------

export interface MeasureRef {
  section: Section
  sectionIndex: number
  measureIndex: number // within the section
  measure: Measure
}

/** Measure number `flat` (0-based, counting through all sections). */
export function measureAt(song: Song, flat: number): MeasureRef | undefined {
  if (flat < 0) return undefined
  let i = flat
  for (let s = 0; s < song.sections.length; s++) {
    const section = song.sections[s]
    if (i < section.measures.length) {
      return { section, sectionIndex: s, measureIndex: i, measure: section.measures[i] }
    }
    i -= section.measures.length
  }
  return undefined
}

export function measureCount(song: Song): number {
  return song.sections.reduce((n, s) => n + s.measures.length, 0)
}

// --- Notes -----------------------------------------------------------------

/** Put `fret` on string `str` of a beat (replacing what was on that string). */
export function setFret(beat: Beat, str: number, fret: number) {
  // Keep the note's techniques when only its fret changes (but a fretted note isn't dead).
  const old = beat.notes.find((n) => n.str === str)
  const note: TabPosition = { ...old, str, fret }
  delete note.muted
  beat.notes = beat.notes.filter((n) => n.str !== str)
  beat.notes.push(note)
  beat.notes.sort((a, b) => b.str - a.str)
}

export function clearFret(beat: Beat, str: number) {
  beat.notes = beat.notes.filter((n) => n.str !== str)
}

/**
 * Change the length of beat `index`, keeping the measure exactly full:
 * shortening leaves rests after it; lengthening swallows the beats after it.
 * Returns false (and changes nothing) if it would run past the barline.
 */
export function setDuration(
  song: Song, measure: Measure, index: number, duration: string, dots = 0,
): boolean {
  const beats = measure.beats
  const oldLen = beatLength(beats[index])
  const newLen = lengthOf(duration, dots)
  const startPos = beats.slice(0, index).reduce((t, b) => t + beatLength(b), 0)
  if (startPos + newLen > measureCapacity(song) + 1e-9) return false

  beats[index].duration = duration
  if (dots) beats[index].dots = dots
  else delete beats[index].dots
  if (newLen < oldLen) {
    beats.splice(index + 1, 0, ...restsBetween(startPos + newLen, startPos + oldLen))
  } else if (newLen > oldLen) {
    let need = newLen - oldLen
    while (need > 1e-9 && index + 1 < beats.length) {
      const next = beats[index + 1]
      const len = beatLength(next)
      beats.splice(index + 1, 1)
      if (len > need) beats.splice(index + 1, 0, ...restsBetween(startPos + newLen, startPos + newLen + len - need))
      need -= len
    }
  }
  // Only tidy rests after the edited beat, so the cursor's beat index stays put.
  const head = beats.slice(0, index + 1)
  const tail: Measure = { beats: beats.slice(index + 1) }
  const tailStart = startPos + newLen
  tidyRestsFrom(tail, tailStart)
  measure.beats = [...head, ...tail.beats]
  return true
}

// --- Measure ranges (copy / paste) --------------------------------------------

/** Deep copies of measures from..to (inclusive, flat indexes). */
export function copyMeasures(song: Song, from: number, to: number): Measure[] {
  const out: Measure[] = []
  for (let i = from; i <= to; i++) out.push(structuredClone(measureAt(song, i)!.measure))
  return out
}

/** Insert copies of `measures` right after flat measure `after`, in that measure's section. */
export function insertMeasuresAfter(song: Song, after: number, measures: Measure[]) {
  const ref = measureAt(song, after)!
  ref.section.measures.splice(ref.measureIndex + 1, 0, ...structuredClone(measures))
}

/** Delete measures from..to. Sections left empty are removed; the song keeps at least one measure. */
export function deleteMeasures(song: Song, from: number, to: number) {
  for (let i = to; i >= from; i--) {
    const ref = measureAt(song, i)!
    if (ref.section.measures.length > 1) ref.section.measures.splice(ref.measureIndex, 1)
    else if (song.sections.length > 1) song.sections.splice(ref.sectionIndex, 1)
    else ref.section.measures[0] = emptyMeasure(song)
  }
}

/** Check that pasted data looks like a list of measures. */
export function isMeasureList(data: unknown): data is Measure[] {
  return Array.isArray(data) && data.length > 0 && data.every((m) =>
    m && Array.isArray(m.beats) && m.beats.every((b: Beat) =>
      b && typeof b.duration === 'string' && b.duration in DURATIONS && Array.isArray(b.notes) &&
      (b.dots === undefined || b.dots === 0 || b.dots === 1) &&
      b.notes.every((n) => Number.isInteger(n.str) && n.str >= 1 && n.str <= 6 &&
        Number.isInteger(n.fret) && n.fret >= 0 && n.fret <= 30)))
}

// --- Beat ranges (column selection) --------------------------------------------

export interface BeatPos {
  measure: number // flat measure index
  beat: number
}

export const comparePos = (a: BeatPos, b: BeatPos) => a.measure - b.measure || a.beat - b.beat

/** Where beat `index` starts in its measure, in quarter notes. */
export function beatStart(measure: Measure, index: number): number {
  return measure.beats.slice(0, index).reduce((t, b) => t + beatLength(b), 0)
}

/** Visit every beat from..to (inclusive), across measures. */
function forEachBeat(song: Song, from: BeatPos, to: BeatPos, fn: (beat: Beat, m: Measure, i: number) => void) {
  for (let m = from.measure; m <= to.measure; m++) {
    const measure = measureAt(song, m)!.measure
    const first = m === from.measure ? from.beat : 0
    const last = m === to.measure ? to.beat : measure.beats.length - 1
    for (let i = first; i <= last; i++) fn(measure.beats[i], measure, i)
  }
}

export function copyBeats(song: Song, from: BeatPos, to: BeatPos): Beat[] {
  const out: Beat[] = []
  forEachBeat(song, from, to, (b) => out.push(structuredClone(b)))
  return out
}

/** Turn beats into rests of the same length (removing chord names and lyrics too). */
export function clearBeats(song: Song, from: BeatPos, to: BeatPos) {
  forEachBeat(song, from, to, (b, measure, i) => {
    measure.beats[i] = b.dots ? { duration: b.duration, dots: b.dots, notes: [] } : { duration: b.duration, notes: [] }
  })
}

/** The part of a beat that's left when it's cut to `length`: the note if that's a real length, else rests. */
function truncated(beat: Beat, from: number, to: number): Beat[] {
  const length = to - from
  for (const d of Object.keys(DURATIONS)) {
    for (const dots of [0, 1]) {
      if (Math.abs(lengthOf(d, dots) - length) < 1e-9) {
        const b: Beat = { ...beat, duration: d }
        if (dots) b.dots = 1
        else delete b.dots
        return [b]
      }
    }
  }
  return restsBetween(from, to)
}

/**
 * Replace the span [start, start + length of newBeats) of one measure with
 * newBeats. Beats cut by the span's edges are shortened or turned into rests.
 * Returns the index of the first new beat.
 */
function overwriteSpan(measure: Measure, start: number, newBeats: Beat[]): number {
  const end = start + newBeats.reduce((t, b) => t + beatLength(b), 0)
  const before: Beat[] = []
  const after: Beat[] = []
  let pos = 0
  for (const b of measure.beats) {
    const bs = pos
    const be = pos + beatLength(b)
    pos = be
    if (be <= start + 1e-9) before.push(b)
    else if (bs >= end - 1e-9) after.push(b)
    else {
      if (bs < start - 1e-9) before.push(...truncated(b, bs, start)) // cut at the start
      if (be > end + 1e-9) after.push(...restsBetween(end, be)) // tail sticking out past the end
    }
  }
  measure.beats = [...before, ...structuredClone(newBeats), ...after]
  return before.length
}

/**
 * Write `beats` over the music starting `pos` quarter notes into measure
 * `flat`, continuing into following measures (added at the end of the song if
 * needed). Returns the range written, or null if a beat would straddle a
 * barline (nothing is changed then).
 */
export function writeBeats(song: Song, flat: number, pos: number, beats: Beat[]): { from: BeatPos; to: BeatPos } | null {
  const cap = measureCapacity(song)
  // Plan first, so a misaligned paste changes nothing.
  const groups: { measure: number; start: number; beats: Beat[] }[] = []
  let m = flat
  let p = pos
  for (const b of beats) {
    const len = beatLength(b)
    if (p >= cap - 1e-9) {
      m++
      p = 0
    }
    if (p + len > cap + 1e-9) return null
    const g = groups[groups.length - 1]
    if (g && g.measure === m) g.beats.push(b)
    else groups.push({ measure: m, start: p, beats: [b] })
    p += len
  }
  if (groups.length === 0) return null

  const lastSection = song.sections[song.sections.length - 1]
  while (measureCount(song) <= groups[groups.length - 1].measure) lastSection.measures.push(emptyMeasure(song))

  let from: BeatPos | undefined
  let to: BeatPos = { measure: flat, beat: 0 }
  for (const g of groups) {
    const first = overwriteSpan(measureAt(song, g.measure)!.measure, g.start, g.beats)
    from ??= { measure: g.measure, beat: first }
    to = { measure: g.measure, beat: first + g.beats.length - 1 }
  }
  return { from: from!, to }
}

/** Check that pasted data looks like a list of beats. */
export function isBeatList(data: unknown): data is Beat[] {
  return isMeasureList([{ beats: data }])
}

// --- Ties ---------------------------------------------------------------------

/** All beats of the song in order, with the measure they're in. */
function* allBeats(song: Song) {
  for (const section of song.sections) {
    for (const measure of section.measures) {
      for (let i = 0; i < measure.beats.length; i++) yield measure.beats[i]
    }
  }
}

/** The beat before flat position (measure, beat), across barlines; undefined at the very start. */
export function previousBeat(song: Song, pos: BeatPos): Beat | undefined {
  if (pos.beat > 0) return measureAt(song, pos.measure)!.measure.beats[pos.beat - 1]
  if (pos.measure === 0) return undefined
  const prev = measureAt(song, pos.measure - 1)!.measure.beats
  return prev[prev.length - 1]
}

/**
 * Make every tied beat hold exactly the notes of the beat before it (so ties
 * survive edits to the first note), and drop ties that have nothing to tie to.
 */
export function syncTies(song: Song) {
  let prev: Beat | undefined
  for (const beat of allBeats(song)) {
    if (beat.tied) {
      // Just the pitches: techniques belong to the note that was played.
      if (prev && prev.notes.length > 0) beat.notes = prev.notes.map(({ str, fret, muted }) => (muted ? { str, fret, muted } : { str, fret }))
      else delete beat.tied
    }
    prev = beat
  }
}

/** Toggle the tie from the previous beat into `pos`. Returns false if there's no note to tie from. */
export function toggleTie(song: Song, pos: BeatPos): boolean {
  const beat = measureAt(song, pos.measure)!.measure.beats[pos.beat]
  if (beat.tied) {
    delete beat.tied
    return true
  }
  const prev = previousBeat(song, pos)
  if (!prev || prev.notes.length === 0) return false
  beat.tied = true
  syncTies(song)
  return true
}

// --- Techniques ------------------------------------------------------------------

export type Technique = 'legato' | 'slide' | 'vibrato' | 'release'

/** The note on string `str` of a beat, if there is one. */
export const noteOn = (beat: Beat, str: number) => beat.notes.find((n) => n.str === str)

/** Toggle an on/off technique on a note. Release only makes sense on a bend. */
export function toggleTechnique(note: TabPosition, t: Technique): boolean {
  if (t === 'release' && !note.bend) return false
  if (note[t]) delete note[t]
  else note[t] = true
  // A note goes into the next one either by hammer/pull or by sliding, not both.
  if (t === 'legato' && note.legato) delete note.slide
  if (t === 'slide' && note.slide) delete note.legato
  return true
}

/** Bend amounts in the order B cycles through them (most common first). */
const BEND_CYCLE = [0, 2, 1, 3, 4]
export const BEND_TEXT: Record<number, string> = { 1: '½', 2: 'full', 3: '1½', 4: '2' }

export function cycleBend(note: TabPosition) {
  const next = BEND_CYCLE[(BEND_CYCLE.indexOf(note.bend ?? 0) + 1) % BEND_CYCLE.length]
  if (next) note.bend = next
  else {
    delete note.bend
    delete note.release
  }
}

/** Toggle a dead note on string `str` (adding one if the string is empty). */
export function toggleMuted(beat: Beat, str: number) {
  const note = noteOn(beat, str)
  if (!note) {
    beat.notes.push({ str, fret: 0, muted: true })
    beat.notes.sort((a, b) => b.str - a.str)
  } else if (note.muted) delete note.muted
  else note.muted = true
}

// --- Repeats, endings and jumps -------------------------------------------------------

/** Is this measure played on pass `pass` of its section (1-based)? */
export const playedOnPass = (m: Measure, pass: number) => !m.ending || m.ending.includes(pass)

/**
 * Indexes (within the section) where a repeat sign goes: the last measure
 * played on each pass that goes round again. Without endings that's just the
 * last measure; with endings it's the end of each ending except the final one.
 */
export function repeatBackPoints(section: Section): Set<number> {
  const out = new Set<number>()
  const passes = section.repeat ?? 1
  for (let p = 1; p < passes; p++) {
    for (let i = section.measures.length - 1; i >= 0; i--) {
      if (playedOnPass(section.measures[i], p)) {
        out.add(i)
        break
      }
    }
  }
  return out
}

/**
 * The order measures are played in, following section repeats, endings and
 * D.C. / D.S. jumps. After a jump, repeats are played once, taking the last ending.
 */
export function measurePlayOrder(song: Song): number[] {
  const count = measureCount(song)
  const flatIndex = (pred: (m: Measure) => boolean) => {
    for (let i = 0; i < count; i++) if (pred(measureAt(song, i)!.measure)) return i
    return -1
  }
  const segno = flatIndex((m) => m.marker === 'segno')
  const coda = flatIndex((m) => m.marker === 'coda')
  const sectionStart: number[] = []
  let f = 0
  for (const s of song.sections) {
    sectionStart.push(f)
    f += s.measures.length
  }

  const order: number[] = []
  const pass = song.sections.map(() => 1)
  let jump: string | undefined // the jump taken, once taken
  let pos = 0
  while (pos < count && order.length < 10000) {
    const ref = measureAt(song, pos)!
    const section = ref.section
    const passes = section.repeat ?? 1
    const p = jump ? passes : pass[ref.sectionIndex]
    if (!playedOnPass(ref.measure, p)) {
      pos++
      continue
    }
    order.push(pos)
    const m = ref.measure
    if (jump?.endsWith('al Fine') && m.marker === 'fine') break
    if (jump?.endsWith('al Coda') && m.marker === 'toCoda' && coda >= 0) {
      pos = coda
      continue
    }
    if (!jump && m.jump) {
      jump = m.jump
      pos = m.jump.startsWith('D.S.') && segno >= 0 ? segno : 0
      continue
    }
    // Go round the section again if this was the last measure played on this pass.
    if (!jump && p < passes) {
      const rest = section.measures.slice(ref.measureIndex + 1)
      if (!rest.some((later) => playedOnPass(later, p))) {
        pass[ref.sectionIndex]++
        pos = sectionStart[ref.sectionIndex]
        continue
      }
    }
    pos++
  }
  return order
}

// --- Tunings ------------------------------------------------------------------------

export interface TuningPreset {
  name: string
  notes: number[] // like TUNING: index 1 = high string … 6 = low string
}

/** MIDI numbers, written high string first like TUNING. */
export const TUNINGS: TuningPreset[] = [
  { name: 'Standard', notes: TUNING },
  { name: 'Drop D', notes: [0, 64, 59, 55, 50, 45, 38] },
  { name: 'Half step down', notes: [0, 63, 58, 54, 49, 44, 39] },
  { name: 'Drop C#', notes: [0, 63, 58, 54, 49, 44, 37] },
  { name: 'D standard', notes: [0, 62, 57, 53, 48, 43, 38] },
  { name: 'Drop C', notes: [0, 62, 57, 53, 48, 43, 36] },
  { name: 'Open G', notes: [0, 62, 59, 55, 50, 43, 38] },
  { name: 'Open D', notes: [0, 62, 57, 54, 50, 45, 38] },
  { name: 'Open E', notes: [0, 64, 59, 56, 52, 47, 40] },
  { name: 'DADGAD', notes: [0, 62, 57, 55, 50, 45, 38] },
]

export const tuningOf = (song: Song) => song.tuning ?? TUNING

const NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
/** Note name of a MIDI number, e.g. 38 -> "D", 39 -> "Eb" (tunings are usually written with flats). */
export const noteName = (midi: number) => NAMES_FLAT[((midi % 12) + 12) % 12]

/** e.g. "Drop D" or, for a custom tuning, null; plus the strings low to high: "D A D G B E". */
export function describeTuning(notes: number[]): { name: string | null; strings: string } {
  const preset = TUNINGS.find((t) => t.notes.every((n, i) => n === notes[i]))
  return { name: preset?.name ?? null, strings: [6, 5, 4, 3, 2, 1].map((s) => noteName(notes[s])).join(' ') }
}

// --- Transposing ------------------------------------------------------------------------

/** Guitar-friendly spelling for each pitch class. */
const SPELLING = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const PITCH: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5, F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11, 'B#': 0,
}

/** Transpose a chord name: "Am7" +2 -> "Bm7", "D/F#" +1 -> "Eb/G". Names it can't read are left alone. */
export function transposeChordName(name: string, semitones: number): string {
  const shift = (note: string) => SPELLING[(((PITCH[note] + semitones) % 12) + 12) % 12]
  const m = name.match(/^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?$/)
  if (!m || PITCH[m[1]] === undefined) return name
  const [, root, quality, bass] = m
  return shift(root) + quality + (bass && PITCH[bass] !== undefined ? '/' + shift(bass) : '')
}

/**
 * Move every note in from..to (or the whole song) by `semitones`, keeping each
 * on its string, and rename the chords. Returns an error message (and changes
 * nothing) if a note would go off the fretboard.
 */
export function transpose(song: Song, semitones: number, range?: { from: BeatPos; to: BeatPos }): string | null {
  const beats: Beat[] = []
  if (range) forEachBeat(song, range.from, range.to, (b) => beats.push(b))
  else for (const b of allBeats(song)) beats.push(b)
  // A Set, so a note object shared between beats is only moved once.
  const played = [...new Set(beats.flatMap((b) => b.notes.filter((n) => !n.muted)))]
  if (played.some((n) => n.fret + semitones < 0)) return 'Some notes would go below the open string'
  if (played.some((n) => n.fret + semitones > 24)) return 'Some notes would go past the 24th fret'
  for (const n of played) n.fret += semitones
  for (const b of beats) if (b.chord) b.chord = transposeChordName(b.chord, semitones)
  if (!range) {
    for (const shape of song.chordShapes ?? []) {
      shape.name = transposeChordName(shape.name, semitones)
      shape.frets = shape.frets.map((f) => (f === 'x' ? f : Math.max(0, f + semitones)))
    }
  }
  return null
}
