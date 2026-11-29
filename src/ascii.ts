// Plain-text ("ASCII") guitar tab: export and import.
//
//     [Verse]
//        E5          G5
//     e|-------------------|
//     B|-------------------|
//     G|-------------------|
//     D|-------------------|
//     A|-2--2--2--5--5--5--|
//     E|-0--0--0--3--3--3--|
//
// ASCII tab has no rhythm, so import guesses note lengths from the spacing.
import {
  DURATIONS, beatLength, describeTuning, lengthOf, measureCapacity, restsBetween, tuningOf, TUNINGS, TUNING, noteName,
} from './model'
import type { Beat, Measure, Section, Song, TabPosition } from './song'

// --- Export ---------------------------------------------------------------------------

const LINE_WIDTH = 80
/** Columns per beat by length: longer notes get more room, roughly like the printed page. */
const COLUMNS: Record<string, number> = { '16': 2, '8': 3, q: 4, h: 6, w: 10 }

/** One string's text for a note: fret plus technique marks (5h, 7b9r7, 8/, x, 5~). */
function noteText(n: TabPosition, next: TabPosition | undefined, tied: boolean): string {
  if (tied) return ''
  if (n.muted) return 'x'
  let t = String(n.fret)
  if (n.bend) t += `b${n.fret + n.bend}${n.release ? `r${n.fret}` : ''}`
  if (n.vibrato) t += '~'
  if (n.legato && next) t += next.fret >= n.fret ? 'h' : 'p'
  if (n.slide && next) t += next.fret >= n.fret ? '/' : '\\'
  return t
}

interface Column {
  width: number
  strings: string[] // index 1..6
  chord?: string
  lyric?: string
}

/** The text columns for one measure. `nextBeat` is the beat after the measure (for h/p and slides). */
function measureColumns(m: Measure, nextBeat: Beat | undefined): Column[] {
  return m.beats.map((beat, i) => {
    const following = m.beats[i + 1] ?? nextBeat
    const strings = ['', '', '', '', '', '', '']
    for (const n of beat.notes) {
      strings[n.str] = noteText(n, following?.notes.find((f) => f.str === n.str), !!beat.tied)
    }
    const base = Math.round((COLUMNS[beat.duration] ?? 3) * (beat.dots ? 1.5 : 1))
    const longest = Math.max(...strings.map((s) => s.length), (beat.chord?.length ?? 0), (beat.lyric?.length ?? 0))
    return { width: Math.max(base, longest + 1), strings, chord: beat.chord, lyric: beat.lyric }
  })
}

export function songToAscii(song: Song): string {
  const tuning = tuningOf(song)
  const t = describeTuning(tuning)
  // High string first, like every tab site: e B G D A E (lowercase top e).
  const labels = [0, 1, 2, 3, 4, 5, 6].map((s) => (s === 0 ? '' : noteName(tuning[s])))
  if (labels[1] === labels[6]) labels[1] = labels[1].toLowerCase()
  const labelWidth = Math.max(...labels.map((l) => l.length))

  const out: string[] = [song.title]
  if (song.credits) out.push(song.credits)
  if (song.tuning) out.push(`${t.name ? `${t.name} tuning` : 'Tuning'}: ${t.strings}`)
  out.push('')

  const allMeasures = song.sections.flatMap((s) => s.measures)
  let flat = 0
  for (const section of song.sections) {
    const extras = [section.tempo, (section.repeat ?? 1) > 1 ? `x${section.repeat}` : ''].filter(Boolean)
    out.push(`[${section.name}]${extras.length ? ` (${extras.join(', ')})` : ''}`)

    // Pack measures into lines of at most LINE_WIDTH characters.
    let line: Column[][] = []
    let used = labelWidth + 1
    const flush = () => {
      if (line.length === 0) return
      const cols = line.flat()
      const pad = (s: string, w: number, fill: string) => s + fill.repeat(Math.max(0, w - s.length))
      const row = (pick: (c: Column) => string, fill: string, bar: string) =>
        line.map((m) => m.map((c) => pad(pick(c), c.width, fill)).join('')).join(bar)
      const lead = ' '.repeat(labelWidth + 1)
      if (cols.some((c) => c.chord)) out.push((lead + ' ' + row((c) => c.chord ?? '', ' ', ' ')).trimEnd())
      for (let s = 1; s <= 6; s++) {
        out.push(`${labels[s].padEnd(labelWidth)}|-${row((c) => c.strings[s], '-', '|-')}|`)
      }
      if (cols.some((c) => c.lyric)) out.push((lead + ' ' + row((c) => c.lyric ?? '', ' ', '  ')).trimEnd())
      out.push('')
      line = []
      used = labelWidth + 1
    }
    section.measures.forEach((m, i) => {
      const cols = measureColumns(m, allMeasures[flat + i + 1]?.beats[0])
      const width = cols.reduce((w, c) => w + c.width, 0) + 2
      if (line.length && used + width > LINE_WIDTH) flush()
      line.push(cols)
      used += width
    })
    flush()
    flat += section.measures.length
  }
  return out.join('\n').trimEnd() + '\n'
}

// --- Import ----------------------------------------------------------------------------

/** A line of tab: optional string name, then mostly dashes, frets and barlines. */
const TAB_LINE = /^\s*([A-Ga-g][#b]?)?\s*[|:]?[-0-9xXhpbr\/\\~|()<>.* ]*-[-0-9xXhpbr\/\\~|()<>.* ]*$/
const CHORD_TOKEN = /^[A-G][#b]?(m|maj|min|dim|aug|sus|add|M)?[0-9]*(sus[24]?|add[0-9]+|b5|#5|b9|#9|#11|b13)*(\/[A-G][#b]?)?$/
const SECTION_LINE = /^\s*\[([^\]]+)\]|^\s*(intro|verse|pre-?chorus|chorus|bridge|solo|outro|interlude|riff|coda|ending)\b[^-|]*$/i

const PITCH: Record<string, number> = {
  C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, F: 5, 'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11,
}

/** Guess the tuning from the string labels (high string first). Unknown → standard. */
function tuningFromLabels(labels: string[]): number[] | undefined {
  if (labels.some((l) => !l)) return undefined
  const pcs = labels.map((l) => PITCH[l.toUpperCase()])
  if (pcs.some((p) => p === undefined)) return undefined
  const preset = TUNINGS.find((t) => [1, 2, 3, 4, 5, 6].every((s, i) => t.notes[s] % 12 === pcs[i]))
  return preset && preset.notes !== TUNING ? [...preset.notes] : undefined
}

/** Lengths in 16ths that a single note can have (with or without a dot). */
const NOTE_16THS: [number, string, number][] = Object.keys(DURATIONS).flatMap((d) =>
  [0, 1].map((dots) => [Math.round(lengthOf(d, dots) * 4), d, dots] as [number, string, number]))

/** A beat of `len16` 16ths: the longest note that fits, then rests for any remainder. */
function beatsFor(notes: TabPosition[], chord: string | undefined, start16: number, len16: number): Beat[] {
  const fit = NOTE_16THS.filter(([l]) => l <= len16).sort((a, b) => b[0] - a[0])[0]
  const beat: Beat = { duration: fit[1], notes }
  if (fit[2]) beat.dots = 1
  if (chord) beat.chord = chord
  return [beat, ...restsBetween((start16 + fit[0]) / 4, (start16 + len16) / 4)]
}

interface RawBeat {
  col: number
  notes: TabPosition[]
  chord?: string
}

/** Read notes (with techniques) from six aligned tab lines, split at barlines. */
function readBlock(lines: string[], chordLine: string | undefined): { measures: RawBeat[][]; widths: number[]; bars: boolean } {
  const width = Math.max(...lines.map((l) => l.length))
  const rows = lines.map((l) => l.padEnd(width, ' '))
  const measures: RawBeat[][] = [[]]
  const widths: number[] = []
  let measureStart = 0
  let bars = false
  const beatsAt = new Map<number, RawBeat>()
  for (let col = 0; col < width; col++) {
    // A barline: most strings have | here.
    if (rows.filter((r) => r[col] === '|').length >= 4) {
      if (col > measureStart) {
        widths.push(col - measureStart)
        measures.push([])
        bars = true
      }
      measureStart = col + 1
      continue
    }
    rows.forEach((r, i) => {
      const ch = r[col]
      const prev = r[col - 1] ?? ''
      // Digits right after b / r are a bend's target or release fret, not a new note.
      const isStart = (/[0-9]/.test(ch) && !/[0-9br]/.test(prev)) || /[xX]/.test(ch)
      if (!isStart) return
      const str = i + 1 // first line is the high string
      let fret = 0
      let j = col
      let muted = false
      if (/[xX]/.test(ch)) {
        muted = true
        j++
      } else {
        while (j < width && /[0-9]/.test(r[j]) && j < col + 2) fret = fret * 10 + Number(r[j++])
      }
      const note: TabPosition = { str, fret }
      if (muted) note.muted = true
      // Technique marks right after the fret.
      const after = r[j]
      if (after === 'h' || after === 'p') note.legato = true
      else if (after === '/' || after === '\\' || after === 's') note.slide = true
      else if (after === '~') note.vibrato = true
      else if (after === 'b') {
        let target = 0
        let k = j + 1
        while (k < width && /[0-9]/.test(r[k]) && k < j + 3) target = target * 10 + Number(r[k++])
        note.bend = Math.max(1, Math.min(4, target ? target - fret : 2))
        if (r[k] === 'r') note.release = true
      }
      // Notes starting in the same column (or one apart, for 2-digit frets) are one beat.
      const key = beatsAt.has(col - 1) && !beatsAt.get(col - 1)!.notes.some((n) => n.str === str) ? col - 1 : col
      let beat = beatsAt.get(key)
      if (!beat) {
        beat = { col: key - measureStart, notes: [] }
        beatsAt.set(key, beat)
        measures[measures.length - 1].push(beat)
      }
      if (!beat.notes.some((n) => n.str === str)) beat.notes.push(note)
    })
  }
  if (width > measureStart) widths.push(width - measureStart)
  // Chord names above: each goes on the first beat at or after its column.
  if (chordLine) {
    for (const m of chordLine.matchAll(/\S+/g)) {
      if (!CHORD_TOKEN.test(m[0])) continue
      const target = [...beatsAt.entries()].sort((a, b) => a[0] - b[0]).find(([c]) => c >= m.index! - 1)
      if (target && !target[1].chord) target[1].chord = m[0]
    }
  }
  return { measures: measures.filter((m, i) => m.length || i < widths.length), widths, bars }
}

/** Eighth notes, `capacity × 2` to a measure: for tab without barlines (no way to tell where measures end). */
function asEighths(raw: RawBeat[], capacity: number): Measure[] {
  const out: Measure[] = []
  const perMeasure = Math.round(capacity * 2)
  for (let i = 0; i < raw.length; i += perMeasure) {
    const chunk = raw.slice(i, i + perMeasure)
    const beats: Beat[] = chunk.map((b) => ({ duration: '8', notes: b.notes, ...(b.chord ? { chord: b.chord } : {}) }))
    beats.push(...restsBetween(chunk.length / 2, capacity))
    out.push({ beats })
  }
  return out
}

/**
 * Turn one measure's beats into a full measure, guessing lengths from the spacing.
 * Tab is usually spaced evenly per note value, so the smallest gap between notes is
 * taken as one grid step; the grid (half, quarter, eighth or 16th notes) chosen is the
 * one that best fills the measure. The last note takes whatever is left.
 */
function toMeasure(raw: RawBeat[], width: number, capacity: number): Measure {
  const slots = Math.round(capacity * 4) // 16ths in a measure
  if (raw.length === 0) return { beats: restsBetween(0, capacity) }
  const cols = raw.map((b) => b.col)
  const gaps = cols.slice(1).map((c, i) => c - cols[i])
  const trailing = Math.max(1, width - cols[cols.length - 1])
  const unit = Math.max(1, Math.min(...gaps, trailing))
  const steps = [...gaps, trailing].map((g) => Math.max(1, Math.round(g / unit)))
  const totalSteps = steps.reduce((a, b) => a + b, 0)
  const grid = [8, 4, 2, 1].reduce((best, g) =>
    Math.abs(totalSteps * g - slots) < Math.abs(totalSteps * best - slots) ? g : best)
  const lens = steps.map((n) => n * grid)
  // Squeeze or stretch the last note so the measure is exactly full.
  const before = lens.slice(0, -1).reduce((a, b) => a + b, 0)
  if (before >= slots) {
    // Even the grid is too wide for this many notes: fall back to equal 16ths/8ths.
    const each = Math.max(1, Math.floor(slots / raw.length))
    lens.fill(each)
    lens[lens.length - 1] = slots - each * (raw.length - 1)
  } else lens[lens.length - 1] = slots - before
  const beats: Beat[] = []
  let start = 0
  raw.forEach((b, i) => {
    beats.push(...beatsFor(b.notes, b.chord, start, lens[i]))
    start += lens[i]
  })
  return { beats }
}

/**
 * Read ASCII tab into a song. Returns null if no tab (six string lines in a row) is found.
 * The first plain line becomes the title; [Section] headers start sections.
 */
export function asciiToSong(text: string, fallbackTitle = 'Imported tab'): Song | null {
  const lines = text.replace(/\t/g, '    ').split(/\r?\n/)
  const song: Song = { title: '', timeSignature: '4/4', sections: [] }
  const capacity = measureCapacity(song)
  let section: Section | undefined
  let found = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const block = lines.slice(i, i + 6)
    if (block.length === 6 && block.every((l) => TAB_LINE.test(l) && l.includes('-'))) {
      found = true
      const labels = block.map((l) => l.match(/^\s*([A-Ga-g][#b]?)\s*[|:]/)?.[1] ?? '')
      if (!song.tuning) {
        const tuning = tuningFromLabels(labels)
        if (tuning) song.tuning = tuning
      }
      // Drop each line's label so columns line up from the first barline.
      const bodies = block.map((l) => l.replace(/^\s*([A-Ga-g][#b]?)?\s*[|:]?/, ''))
      const offset = block[0].length - bodies[0].length
      const above = lines[i - 1]
      const chordLine = above && !TAB_LINE.test(above) && above.trim().split(/\s+/).every((t) => CHORD_TOKEN.test(t))
        ? above.slice(offset) : undefined
      const { measures, widths, bars } = readBlock(bodies, chordLine)
      if (!section) {
        section = { name: 'Riff', measures: [] }
        song.sections.push(section)
      }
      for (const m of measures) for (const b of m) b.notes.sort((x, y) => y.str - x.str)
      if (!bars) section.measures.push(...asEighths(measures.flat(), capacity))
      else measures.forEach((m, k) => section!.measures.push(toMeasure(m, widths[k] ?? 1, capacity)))
      i += 5
      continue
    }
    const header = line.match(SECTION_LINE)
    if (header) {
      const name = (header[1] ?? header[2]).trim()
      const repeat = line.match(/x\s*(\d+)/i)
      section = { name: name[0].toUpperCase() + name.slice(1), measures: [] }
      if (repeat && Number(repeat[1]) > 1) section.repeat = Number(repeat[1])
      song.sections.push(section)
    } else if (!found && !song.title && line.trim() && !line.includes('|')) {
      song.title = line.trim()
    }
  }
  if (!found) return null
  song.sections = song.sections.filter((s) => s.measures.length > 0)
  if (!song.title) song.title = fallbackTitle
  // Every measure must add up exactly (spacing guesses are rounded).
  for (const s of song.sections) for (const m of s.measures) {
    const total = m.beats.reduce((t, b) => t + beatLength(b), 0)
    if (total < capacity - 1e-9) m.beats.push(...restsBetween(total, capacity))
  }
  return song
}
