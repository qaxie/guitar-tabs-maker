// Builds the VexFlow objects for one measure (notation + tab) at a given
// position and width. Used both for measuring (layout) and for drawing.
import {
  Accidental,
  BarlineType,
  Beam,
  Bend,
  Dot,
  Formatter,
  GhostNote,
  Stave,
  StaveNote,
  TabNote,
  TabStave,
  Vibrato,
  Voice,
} from 'vexflow'
import { BEND_TEXT, TUNING } from './model'
import type { Measure, TabPosition } from './song'

// Distance from notation stave to tab stave: more when lyrics / dynamics sit between them.
export const TAB_OFFSET = 86
export const TAB_OFFSET_NO_LYRICS = 66
export const DYNAMICS_ROW = 22
export const TEXT_FONT = 'Helvetica, Arial, sans-serif'
export const TEXT_SIZE = 14 // px
const END_PAD = 10
const TEXT_GAP = 8 // minimum space between neighbouring lyrics / chord names

export interface MeasureOptions {
  clef: boolean // first measure on a line
  timeSignature?: string // only on the very first measure
  begBar: BarlineType
  endBar: BarlineType
  lyrics?: boolean // does this line have lyrics? (leaves room under the notation)
  dynamics?: boolean // does this line have dynamics? (a row between lyrics and tab)
  volta?: { type: number; label: string } // ending bracket
  repetitions?: number[] // segno / coda / D.S. … signs
  rowLift?: number // how far the text rows above the staff are raised to clear high notes
  tuning?: number[] // the song's tuning, if not standard
}

export interface EngravedMeasure {
  stave: Stave
  tabStave: TabStave
  notes: StaveNote[]
  tabNotes: (TabNote | GhostNote)[]
  voices: [Voice, Voice]
  beams: Beam[]
  minNoteWidth: number // narrowest the notes can be squeezed
  noteAreaWidth: number // the width they were actually given
}

const NOTE_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b']

/** Guitar music is written an octave above where it sounds, so add 12. */
function toKey({ str, fret }: TabPosition, tuning: number[]): string {
  const midi = tuning[str] + fret + 12
  return `${NOTE_NAMES[midi % 12]}/${Math.floor(midi / 12) - 1}`
}

const canvas = document.createElement('canvas').getContext('2d')!
export function textWidth(text: string, weight: 'bold' | 'normal' = 'normal'): number {
  canvas.font = `${weight} ${TEXT_SIZE}px ${TEXT_FONT}`
  return canvas.measureText(text).width
}

/** The notation + tab staves for a measure, with notes aligned to start at the same x. */
export function buildStaves(x: number, y: number, width: number, opts: MeasureOptions) {
  const stave = new Stave(x, y, width)
  const offset = (opts.lyrics === false ? TAB_OFFSET_NO_LYRICS : TAB_OFFSET) + (opts.dynamics ? DYNAMICS_ROW : 0)
  const tabStave = new TabStave(x, y + offset, width)
  const lift = -(opts.rowLift ?? 0)
  if (opts.volta) stave.setVoltaType(opts.volta.type, opts.volta.label, lift)
  for (const r of opts.repetitions ?? []) stave.setRepetitionType(r, lift)
  if (opts.clef) {
    stave.addClef('treble')
    tabStave.addClef('tab')
  }
  if (opts.timeSignature) stave.addTimeSignature(opts.timeSignature)
  for (const s of [stave, tabStave]) {
    s.setBegBarType(opts.begBar)
    s.setEndBarType(opts.endBar)
  }
  // Clefs differ in width, so line both staves' note areas up.
  const noteStart = Math.max(stave.getNoteStartX(), tabStave.getNoteStartX())
  stave.setNoteStartX(noteStart)
  tabStave.setNoteStartX(noteStart)
  return { stave, tabStave }
}

export function engraveMeasure(
  measure: Measure,
  x: number,
  y: number,
  width: number,
  opts: MeasureOptions,
  timeSignature: string,
): EngravedMeasure {
  const { stave, tabStave } = buildStaves(x, y, width, opts)
  const noteStart = stave.getNoteStartX()


  const notes: StaveNote[] = []
  const tabNotes: (TabNote | GhostNote)[] = []
  for (const beat of measure.beats) {
    if (beat.notes.length === 0) {
      // A rest: shown in the notation, invisible in the tab.
      const rest = new StaveNote({ keys: ['b/4'], duration: `${beat.duration}r`, dots: beat.dots ?? 0 })
      if (beat.dots) Dot.buildAndAttach([rest], { all: true })
      rest.setStave(stave)
      notes.push(rest)
      const ghost = new GhostNote({ duration: beat.duration, dots: beat.dots ?? 0 })
      ghost.setStave(tabStave)
      tabNotes.push(ghost)
      continue
    }
    // Dead notes get an x notehead.
    const tuning = opts.tuning ?? TUNING
    const keys = beat.notes.map((n) => (n.muted ? `${toKey(n, tuning)}/X` : toKey(n, tuning)))
    const note = new StaveNote({ keys, duration: beat.duration, dots: beat.dots ?? 0, autoStem: true })
    if (beat.dots) Dot.buildAndAttach([note], { all: true })
    keys.forEach((k, i) => {
      if (k.includes('#') && !k.endsWith('/X')) note.addModifier(new Accidental('#'), i)
    })
    if (beat.notes.some((n) => n.vibrato)) note.addModifier(new Vibrato())
    note.setStave(stave)
    notes.push(note)

    // Tied notes aren't picked again, so tab books show their fret in brackets.
    // Dead notes show as x.
    const positions = beat.notes.map((n) => ({
      str: n.str,
      fret: n.muted ? 'x' : beat.tied ? `(${n.fret})` : n.fret,
    }))
    const tabNote = new TabNote({ positions, duration: beat.duration, dots: beat.dots ?? 0 })
    beat.notes.forEach((n, i) => {
      if (n.bend) {
        const phrase = [{ type: Bend.UP, text: BEND_TEXT[n.bend] ?? 'full' }]
        if (n.release) phrase.push({ type: Bend.DOWN, text: '' })
        tabNote.addModifier(new Bend(phrase), i)
      }
      if (n.vibrato) tabNote.addModifier(new Vibrato(), i)
    })
    tabNote.setStave(tabStave)
    tabNotes.push(tabNote)
  }
  const beams = Beam.generateBeams(notes)

  const [num, den] = timeSignature.split('/').map(Number)
  // SOFT mode: an under-filled measure (e.g. from imported data) still draws.
  const voice = new Voice({ numBeats: num, beatValue: den }).setMode(Voice.Mode.SOFT).addTickables(notes)
  const tabVoice = new Voice({ numBeats: num, beatValue: den }).setMode(Voice.Mode.SOFT).addTickables(tabNotes)

  // Formatting both voices together lines each fret number up under its note.
  const formatter = new Formatter().joinVoices([voice]).joinVoices([tabVoice])
  const minNoteWidth = formatter.preCalculateMinTotalWidth([voice, tabVoice])
  const noteAreaWidth = x + width - noteStart - END_PAD
  formatter.format([voice, tabVoice], noteAreaWidth)

  return { stave, tabStave, notes, tabNotes, voices: [voice, tabVoice], beams, minNoteWidth, noteAreaWidth }
}

/** How far the notation reaches above the top staff line, in px (stems, beams, ledger lines, vibrato). */
export function heightAboveStaff(e: EngravedMeasure): number {
  e.beams.forEach((b) => b.postFormat()) // beamed stems take their final length
  const top = e.stave.getYForLine(0)
  let highest = top
  for (const n of e.notes) highest = Math.min(highest, n.getBoundingBox(true).getY())
  return Math.max(0, top - highest)
}

/** x centre of each beat, for placing chord names and lyrics. */
export function beatCenters(e: EngravedMeasure): number[] {
  return e.notes.map((n) => n.getAbsoluteX() + n.getGlyphWidth() / 2)
}

/** Do neighbouring texts (centred at xs) overlap? */
function textsCollide(xs: number[], texts: (string | undefined)[], weight: 'bold' | 'normal') {
  let prevRight = -Infinity
  for (let i = 0; i < xs.length; i++) {
    const t = texts[i]
    if (!t) continue
    const w = textWidth(t, weight)
    if (xs[i] - w / 2 < prevRight + TEXT_GAP) return true
    prevRight = xs[i] + w / 2
  }
  return false
}

/**
 * The narrowest width this measure can be drawn at: the notes must not be
 * squeezed and lyrics / chord names must not touch.
 */
const widthCache = new Map<string, number>()

export function minMeasureWidth(measure: Measure, opts: MeasureOptions, timeSignature: string) {
  // Re-rendering after every keystroke would re-measure everything; cache by content.
  const key = JSON.stringify([measure, opts, timeSignature])
  const cached = widthCache.get(key)
  if (cached !== undefined) return cached
  const width = computeMinWidth(measure, opts, timeSignature)
  if (widthCache.size > 5000) widthCache.clear()
  widthCache.set(key, width)
  return width
}

function computeMinWidth(measure: Measure, opts: MeasureOptions, timeSignature: string) {
  const lyrics = measure.beats.map((b) => b.lyric)
  const chords = measure.beats.map((b) => b.chord)
  for (let width = 80; width < 2000; width += 8) {
    const e = engraveMeasure(measure, 0, 0, width, opts, timeSignature)
    if (e.noteAreaWidth < e.minNoteWidth + 8 * e.notes.length) continue // a little air per note
    const xs = beatCenters(e)
    if (textsCollide(xs, lyrics, 'normal') || textsCollide(xs, chords, 'bold')) continue
    return width
  }
  return 2000
}
