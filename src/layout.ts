// Turns a song into pages -> systems (lines) -> measures with x/width.
import { BarlineType, Repetition, VoltaType } from 'vexflow'
import { buildStaves, engraveMeasure, heightAboveStaff, minMeasureWidth, type MeasureOptions } from './measure'
import { DIAGRAM_ROW_HEIGHT, collectChords, diagramRows } from './chords'
import { repeatBackPoints } from './model'
import type { Measure, Song } from './song'

export const PAGE = { width: 816, height: 1056, margin: 48 } // US Letter @ 96dpi
export const TITLE_HEIGHT = 84 // title + credits on page 1
const TUNING_LINE = 18 // "Drop D tuning: D A D G B E" under the credits

/** Title, credits and (for a non-standard tuning) the tuning line. */
export function titleHeight(song: Song): number {
  return TITLE_HEIGHT + (song.tuning ? TUNING_LINE : 0)
}
export const FOOTER_HEIGHT = 16 // page number
export const COPYRIGHT_LINE = 12

/** Page-1 header: title, credits and (if any) a row of chord diagrams. */
export function headerHeight(song: Song): number {
  const rows = diagramRows(collectChords(song), PAGE.width - PAGE.margin * 2).length
  return titleHeight(song) + rows * DIAGRAM_ROW_HEIGHT
}

/** Page-1 footer: copyright lines above the page number. */
function firstPageFooter(song: Song): number {
  const lines = song.copyright?.length ?? 0
  return FOOTER_HEIGHT + (lines ? lines * COPYRIGHT_LINE + 12 : 0)
}
/** VexFlow puts a stave's top line this far below the stave's y. */
const STAVE_SPACE_ABOVE = 40
const SYSTEM_GAP = 4
/** Most extra space added between two systems when spreading a page out. */
const MAX_SPREAD = 48
const MIN_FILL_TO_JUSTIFY = 0.7 // don't stretch a short final line

/** A measure with the context it needs to be drawn. */
export interface FlatMeasure {
  index: number // measure number across the whole song (0-based)
  measure: Measure
  section?: string // section label starts here
  tempo?: string
  repeatText?: string // e.g. "Play 2 times", shown at the end of a repeat
  isFirst: boolean
  begBar: BarlineType
  endBar: BarlineType
  volta?: { type: VoltaType; label: string } // 1st / 2nd ending bracket
  repetitions: number[] // Repetition.type values: segno, coda, D.S. al Coda…
}

/** VexFlow draws "To Coda" and "Fine" well; segno, coda and jump texts are drawn in render.ts. */
const MARKER_SIGN: Partial<Record<string, number>> = {
  toCoda: Repetition.type.TO_CODA,
  fine: Repetition.type.FINE,
}

export interface PlacedMeasure {
  flat: FlatMeasure
  x: number
  width: number
  opts: MeasureOptions
}

export interface System {
  y: number
  height: number
  staveY: number // y of the notation stave (page coordinates)
  chordLift: number // chord names (and the rows above them) raised this much to clear high notes
  measures: PlacedMeasure[]
}

export interface Page {
  number: number
  systems: System[]
}

export function flatten(song: Song): FlatMeasure[] {
  const out: FlatMeasure[] = []
  song.sections.forEach((section, si) => {
    const isLastSection = si === song.sections.length - 1
    const repeats = (section.repeat ?? 1) > 1
    const backPoints = repeats ? repeatBackPoints(section) : new Set<number>()
    const hasEndings = section.measures.some((m) => m.ending)
    const endingKey = (i: number) => {
      const e = section.measures[i]?.ending
      return repeats && e ? e.join(',') : ''
    }
    section.measures.forEach((measure, mi) => {
      const first = mi === 0
      const last = mi === section.measures.length - 1
      let endBar = BarlineType.SINGLE
      if (backPoints.has(mi)) endBar = BarlineType.REPEAT_END
      else if (last && isLastSection) endBar = BarlineType.END
      else if (last) endBar = BarlineType.DOUBLE

      // Ending brackets span runs of measures with the same ending.
      let volta: FlatMeasure['volta']
      const key = endingKey(mi)
      if (key) {
        const startsRun = endingKey(mi - 1) !== key
        const endsRun = endingKey(mi + 1) !== key
        const type = startsRun && endsRun ? VoltaType.BEGIN_END
          : startsRun ? VoltaType.BEGIN : endsRun ? VoltaType.END : VoltaType.MID
        volta = { type, label: startsRun ? `${measure.ending!.join(', ')}.` : '' }
      }
      const repetitions: number[] = []
      const sign = measure.marker && MARKER_SIGN[measure.marker]
      if (sign) repetitions.push(sign)

      out.push({
        index: out.length,
        measure,
        section: first ? section.name : undefined,
        tempo: first ? section.tempo : undefined,
        // With endings the brackets say it all; otherwise spell out the count.
        repeatText: last && repeats && !hasEndings ? `Play ${section.repeat} times` : undefined,
        isFirst: out.length === 0,
        begBar: first && repeats ? BarlineType.REPEAT_BEGIN : BarlineType.SINGLE,
        endBar,
        volta,
        repetitions,
      })
    })
  })
  return out
}

function optionsFor(fm: FlatMeasure, lineStart: boolean, song: Song): MeasureOptions {
  return {
    clef: lineStart,
    timeSignature: fm.isFirst ? song.timeSignature : undefined,
    begBar: fm.begBar,
    endBar: fm.endBar,
    volta: fm.volta,
    repetitions: fm.repetitions,
    ...(song.tuning ? { tuning: song.tuning } : {}),
  }
}

/** Height of one system (section/chord text + notation + [lyrics] + tab). */
function systemHeight(song: Song, staveTop: number, lyrics: boolean, dynamics: boolean): number {
  const { tabStave } = buildStaves(0, staveTop, 200, {
    clef: true, timeSignature: song.timeSignature,
    begBar: BarlineType.SINGLE, endBar: BarlineType.SINGLE, lyrics, dynamics,
  })
  return tabStave.getBottomLineY() + 10 + SYSTEM_GAP
}

/** Chord names normally sit this far above the top staff line... */
const CHORD_CLEARANCE = 16
/** ...and at least this far above the highest note. */
const CHORD_NOTE_GAP = 12

/**
 * Space needed above a system's top staff line: enough to clear its highest
 * note, plus the text rows it actually uses: chord names; a middle row (tempo,
 * "Play N times", jumps, To Coda, Fine); and a top row (section names, segno /
 * coda signs, ending brackets). Returns that space and how far the chord row
 * had to be raised above its usual place.
 */
function headroom(measures: PlacedMeasure[], noteHeight: number): { space: number; lift: number } {
  const has = (f: (pm: PlacedMeasure) => unknown) => measures.some(f)
  const top = has((pm) => pm.flat.section || pm.flat.volta || pm.flat.measure.marker === 'segno' || pm.flat.measure.marker === 'coda')
  const middle = has((pm) => pm.flat.tempo || pm.flat.repeatText || pm.flat.measure.jump || pm.flat.measure.marker)
  const chords = has((pm) => pm.flat.measure.beats.some((b) => b.chord))
  if (!top && !middle && !chords) return { space: Math.max(22, noteHeight + 8), lift: 0 }
  const clearance = Math.max(CHORD_CLEARANCE, noteHeight + CHORD_NOTE_GAP)
  const rows = top ? 34 : middle ? 18 : 0
  return { space: clearance + 16 + rows, lift: clearance - CHORD_CLEARANCE }
}

/** The tallest the notation gets above the staff anywhere in a system. */
function systemNoteHeight(measures: PlacedMeasure[], song: Song): number {
  return Math.max(0, ...measures.map((pm) =>
    heightAboveStaff(engraveMeasure(pm.flat.measure, pm.x, 0, pm.width, pm.opts, song.timeSignature))))
}

export function layoutSong(song: Song): Page[] {
  const contentWidth = PAGE.width - PAGE.margin * 2
  const flat = flatten(song)

  // 1. Natural widths: with a clef (line start) and without.
  const widths = flat.map((fm) => ({
    start: minMeasureWidth(fm.measure, optionsFor(fm, true, song), song.timeSignature),
    mid: minMeasureWidth(fm.measure, optionsFor(fm, false, song), song.timeSignature),
  }))

  // 2. Greedy line breaking: fill each line until the next measure won't fit.
  const lines: number[][] = []
  let current: number[] = []
  let used = 0
  flat.forEach((_, i) => {
    const w = current.length === 0 ? widths[i].start : widths[i].mid
    if (current.length > 0 && used + w > contentWidth) {
      lines.push(current)
      current = []
      used = 0
    }
    used += current.length === 0 ? widths[i].start : widths[i].mid
    current.push(i)
  })
  if (current.length) lines.push(current)

  // 3. Justify: stretch each line's measures proportionally to fill the width.
  const systems: PlacedMeasure[][] = lines.map((line, li) => {
    const natural = line.map((idx, j) => (j === 0 ? widths[idx].start : widths[idx].mid))
    const total = natural.reduce((a, b) => a + b, 0)
    const isLastLine = li === lines.length - 1
    const scale = isLastLine && total / contentWidth < MIN_FILL_TO_JUSTIFY ? 1 : contentWidth / total
    const lyrics = line.some((idx) => flat[idx].measure.beats.some((b) => b.lyric))
    const dynamics = line.some((idx) => flat[idx].measure.beats.some((b) => b.dynamic))
    let x = PAGE.margin
    return line.map((idx, j) => {
      const width = natural[j] * scale
      const opts = { ...optionsFor(flat[idx], j === 0, song), lyrics, dynamics }
      const placed = { flat: flat[idx], x, width, opts }
      x += width
      return placed
    })
  })

  // 4. Paginate: stack systems until the page is full.
  const bottomOf = (p: Page) => PAGE.height - PAGE.margin - (p.number === 1 ? firstPageFooter(song) : FOOTER_HEIGHT)
  const pages: Page[] = []
  let page: Page = { number: 1, systems: [] }
  let y = PAGE.margin + headerHeight(song)
  for (const measures of systems) {
    const room = headroom(measures, systemNoteHeight(measures, song))
    for (const pm of measures) pm.opts.rowLift = room.lift
    const staveOffset = room.space - STAVE_SPACE_ABOVE // system top -> stave y
    const h = systemHeight(song, staveOffset, measures[0].opts.lyrics ?? true, measures[0].opts.dynamics ?? false)
    if (y + h > bottomOf(page) && page.systems.length > 0) {
      pages.push(page)
      page = { number: page.number + 1, systems: [] }
      y = PAGE.margin
    }
    page.systems.push({ y, height: h, staveY: y + staveOffset, chordLift: room.lift, measures })
    y += h
  }
  pages.push(page)

  // 5. Spread the systems of every full page (not the last) down to its bottom margin.
  for (const p of pages.slice(0, -1)) {
    const gaps = p.systems.length - 1
    if (gaps < 1) continue
    const last = p.systems[gaps]
    const spare = bottomOf(p) - (last.y + last.height)
    const extra = Math.min(MAX_SPREAD, spare / gaps)
    p.systems.forEach((s, i) => {
      s.y += extra * i
      s.staveY += extra * i
    })
  }
  return pages
}
