// MusicXML import (.musicxml / .xml, and compressed .mxl).
// Reads one guitar part: notes with string/fret (or works them out from the
// pitches), lengths, dots, ties, chord symbols, lyrics, dynamics, tuning,
// rehearsal marks (sections), repeats, endings, segno/coda and techniques.
// Not supported: tuplets (approximated), several voices (only the first is read).
import {
  DURATIONS, TUNING, beatLength, lengthOf, measureCapacity, restsBetween, TUNINGS,
} from './model'
import { DYNAMICS, JUMPS, type Beat, type Dynamic, type Jump, type Measure, type Section, type Song, type TabPosition } from './song'

const TYPES: Record<string, string> = { whole: 'w', half: 'h', quarter: 'q', eighth: '8', '16th': '16', '32nd': '16', '64th': '16' }
const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const KIND: Record<string, string> = {
  major: '', minor: 'm', augmented: 'aug', diminished: 'dim', dominant: '7', 'major-seventh': 'maj7',
  'minor-seventh': 'm7', 'diminished-seventh': 'dim7', 'augmented-seventh': 'aug7', 'half-diminished': 'm7b5',
  'major-minor': 'm(maj7)', 'major-sixth': '6', 'minor-sixth': 'm6', 'dominant-ninth': '9', 'major-ninth': 'maj9',
  'minor-ninth': 'm9', 'dominant-11th': '11', 'dominant-13th': '13', 'suspended-second': 'sus2',
  'suspended-fourth': 'sus4', power: '5', none: '',
}

const text = (el: Element | null | undefined, sel: string) => el?.querySelector(sel)?.textContent?.trim() ?? ''
const children = (el: Element, tag: string) => [...el.children].filter((c) => c.tagName === tag)

function chordName(h: Element): string | undefined {
  const step = text(h, 'root > root-step')
  if (!step) return undefined
  const accidental = (alter: string) => (Number(alter) > 0 ? '#' : Number(alter) < 0 ? 'b' : '')
  const kindEl = h.querySelector('kind')
  const kind = kindEl?.getAttribute('text') ?? KIND[kindEl?.textContent?.trim() ?? 'major'] ?? ''
  const bass = text(h, 'bass > bass-step')
  return step + accidental(text(h, 'root > root-alter')) + kind +
    (bass ? `/${bass}${accidental(text(h, 'bass > bass-alter'))}` : '')
}

/** A beat length in quarter notes as a single note value (rounded to the nearest one). */
function nearestDuration(quarters: number): { duration: string; dots: number } {
  let best = { duration: 'q', dots: 0, diff: Infinity }
  for (const d of Object.keys(DURATIONS)) for (const dots of [0, 1]) {
    const diff = Math.abs(lengthOf(d, dots) - quarters)
    if (diff < best.diff) best = { duration: d, dots, diff }
  }
  return best
}

/** Pick strings and frets for pitches (lowest frets, one note per string). */
function placeOnStrings(midis: number[], tuning: number[]): TabPosition[] {
  const used = new Set<number>()
  const out: TabPosition[] = []
  for (const midi of [...midis].sort((a, b) => a - b)) {
    let best: TabPosition | undefined
    for (let s = 6; s >= 1; s--) {
      const fret = midi - tuning[s]
      if (fret < 0 || fret > 24 || used.has(s)) continue
      if (!best || fret < best.fret) best = { str: s, fret }
    }
    if (best) {
      used.add(best.str)
      out.push(best)
    }
  }
  return out
}

/** Make a measure add up exactly: pad with rests, or cut what runs past the barline. */
function fitMeasure(beats: Beat[], capacity: number): Beat[] {
  const out: Beat[] = []
  let pos = 0
  for (const b of beats) {
    const len = beatLength(b)
    if (pos + len <= capacity + 1e-9) {
      out.push(b)
      pos += len
    } else break
  }
  return [...out, ...restsBetween(pos, capacity)]
}

export function musicXmlToSong(xml: string, fallbackTitle = 'Imported score'): Song {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error("that file isn't valid XML")
  const root = doc.documentElement
  if (root.tagName === 'score-timewise') throw new Error('timewise MusicXML is not supported')
  if (root.tagName !== 'score-partwise') throw new Error("that file isn't MusicXML")

  const parts = [...root.querySelectorAll(':scope > part')]
  if (parts.length === 0) throw new Error('the score has no parts')
  // The guitar part: one with frets, else one named guitar, else the first.
  const names = new Map([...root.querySelectorAll('part-list > score-part')].map((p) => [p.id, text(p, 'part-name')]))
  const part = parts.find((p) => p.querySelector('technical > fret')) ??
    parts.find((p) => /guitar|gtr/i.test(names.get(p.id) ?? '')) ?? parts[0]
  const looksLikeGuitar = !!part.querySelector('technical > fret') || /guitar|gtr/i.test(names.get(part.id) ?? '')

  const song: Song = {
    title: text(root, 'work > work-title') || text(root, 'movement-title') || fallbackTitle,
    timeSignature: '4/4',
    sections: [],
  }
  const composer = text(root, 'identification > creator[type="composer"]')
  const lyricist = text(root, 'identification > creator[type="lyricist"]')
  if (composer || lyricist) {
    song.credits = composer && lyricist && composer !== lyricist
      ? `Words by ${lyricist}, Music by ${composer}` : `Words and Music by ${composer || lyricist}`
  }

  let tuning = TUNING
  let divisions = 1
  let octaveShift: number | undefined // sounding = written + octaveShift * 12
  let timeSet = false
  let section: Section = { name: 'Song', measures: [] }
  song.sections.push(section)
  let ending: number[] | undefined
  // Follow one voice: the one carrying the frets if there is one (with notation and
  // tab written out as two staves, that's the tab staff), else the first voice.
  const fretNote = part.querySelector('note technical fret')?.closest('note')
  let firstVoice: string | undefined = fretNote ? text(fretNote, 'voice') || '1' : undefined

  for (const m of children(part, 'measure')) {
    const measure: Measure = { beats: [] }
    let pendingChord: string | undefined
    let pendingDynamic: Dynamic | undefined
    let current: Beat | undefined
    let currentMidis: number[] = []
    let newSection: string | undefined
    let repeatStart = false
    let repeatTimes = 0

    const finishBeat = () => {
      if (current && current.notes.length === 0 && currentMidis.length) current.notes = placeOnStrings(currentMidis, tuning)
      currentMidis = []
    }

    for (const el of [...m.children]) {
      switch (el.tagName) {
        case 'attributes': {
          const d = Number(text(el, 'divisions'))
          if (d) divisions = d
          const beats = text(el, 'time > beats')
          if (beats && !timeSet) {
            song.timeSignature = `${beats}/${text(el, 'time > beat-type') || 4}`
            timeSet = true
          }
          const tunings = [...el.querySelectorAll('staff-details > staff-tuning')]
          if (tunings.length === 6) {
            // line 1 is the lowest string
            const t = [0, 0, 0, 0, 0, 0, 0]
            for (const st of tunings) {
              const line = Number(st.getAttribute('line'))
              const midi = (Number(text(st, 'tuning-octave')) + 1) * 12 + STEP[text(st, 'tuning-step')] + Number(text(st, 'tuning-alter') || 0)
              t[7 - line] = midi
            }
            tuning = t
          }
          const change = text(el, 'transpose > octave-change') || text(el, 'clef > clef-octave-change')
          if (change) octaveShift = Number(change)
          break
        }
        case 'harmony':
          pendingChord = chordName(el)
          break
        case 'direction': {
          const rehearsal = text(el, 'direction-type > rehearsal')
          if (rehearsal) newSection = rehearsal
          if (el.querySelector('direction-type > segno')) measure.marker = 'segno'
          if (el.querySelector('direction-type > coda')) measure.marker = 'coda'
          const words = text(el, 'direction-type > words')
          if (/^to coda/i.test(words)) measure.marker = 'toCoda'
          else if (/^fine$/i.test(words)) measure.marker = 'fine'
          const jump = JUMPS.find((j) => j.toLowerCase() === words.toLowerCase())
          if (jump) measure.jump = jump as Jump
          const dyn = el.querySelector('direction-type > dynamics > *')?.tagName as Dynamic | undefined
          if (dyn && DYNAMICS.includes(dyn)) pendingDynamic = dyn
          break
        }
        case 'barline': {
          const repeat = el.querySelector('repeat')
          if (repeat?.getAttribute('direction') === 'forward') repeatStart = true
          if (repeat?.getAttribute('direction') === 'backward') repeatTimes = Number(repeat.getAttribute('times')) || 2
          const end = el.querySelector('ending')
          if (end?.getAttribute('type') === 'start') {
            ending = (end.getAttribute('number') ?? '1').split(/[,\s]+/).map(Number).filter((n) => n > 0)
          }
          if (end && end.getAttribute('type') !== 'start') {
            if (ending) measure.ending = ending
            ending = undefined
          }
          break
        }
        case 'note': {
          if (el.querySelector('grace, cue')) break
          const voice = text(el, 'voice') || '1'
          firstVoice ??= voice
          if (voice !== firstVoice) break

          const isChord = !!el.querySelector('chord')
          if (!isChord) {
            finishBeat()
            const type = TYPES[text(el, 'type')]
            const dots = el.querySelectorAll('dot').length ? 1 : 0
            const quarters = Number(text(el, 'duration')) / divisions
            const len = type ? { duration: type, dots } : nearestDuration(quarters || 1)
            current = { duration: len.duration, notes: [] }
            if (len.dots) current.dots = 1
            if (pendingChord) current.chord = pendingChord
            if (pendingDynamic) current.dynamic = pendingDynamic
            pendingChord = undefined
            pendingDynamic = undefined
            if (el.querySelector('rest')?.getAttribute('measure') === 'yes' || (el.querySelector('rest') && !type && quarters >= measureCapacity(song))) {
              measure.beats.push(...restsBetween(0, measureCapacity(song)))
              current = undefined
              break
            }
            measure.beats.push(current)
            const lyric = el.querySelector('lyric')
            if (lyric) {
              const syllabic = text(lyric, 'syllabic')
              current.lyric = text(lyric, 'text') + (syllabic === 'begin' || syllabic === 'middle' ? '-' : '')
            }
            if (el.querySelector('tie[type="stop"]') && !el.querySelector('tie[type="start"]')) current.tied = true
          }
          if (!current || el.querySelector('rest')) break

          const fret = text(el, 'technical > fret')
          const string = text(el, 'technical > string')
          if (fret && string) {
            const note: TabPosition = { str: Number(string), fret: Number(fret) }
            if (el.querySelector('technical > hammer-on[type="start"], technical > pull-off[type="start"]')) note.legato = true
            if (el.querySelector('notations > slide[type="start"], notations > glissando[type="start"]')) note.slide = true
            const bend = el.querySelector('technical > bend')
            if (bend) {
              note.bend = Math.max(1, Math.min(4, Math.round(Number(text(bend, 'bend-alter')) || 2)))
              if (bend.querySelector('release')) note.release = true
            }
            if (el.querySelector('ornaments > wavy-line, ornaments > vibrato')) note.vibrato = true
            if (text(el, 'notehead') === 'x') note.muted = true
            if (!current.notes.some((n) => n.str === note.str)) current.notes.push(note)
          } else if (el.querySelector('pitch')) {
            const written = (Number(text(el, 'pitch > octave')) + 1) * 12 + STEP[text(el, 'pitch > step')] + Number(text(el, 'pitch > alter') || 0)
            currentMidis.push(written + 12 * (octaveShift ?? (looksLikeGuitar ? -1 : 0)))
          }
          break
        }
      }
    }
    finishBeat()
    for (const b of measure.beats) b.notes.sort((a, z) => z.str - a.str)
    measure.beats = fitMeasure(measure.beats, measureCapacity(song))
    if (ending && !measure.ending) measure.ending = ending

    // Rehearsal marks and start-repeats begin new sections.
    if ((newSection || repeatStart) && section.measures.length) {
      section = { name: newSection ?? `Section ${song.sections.length + 1}`, measures: [] }
      song.sections.push(section)
    } else if (newSection) section.name = newSection
    section.measures.push(measure)
    if (repeatTimes) section.repeat = Math.max(section.repeat ?? 1, repeatTimes)
  }

  song.sections = song.sections.filter((s) => s.measures.length)
  if (tuning !== TUNING && !tuning.every((n, i) => n === TUNING[i])) {
    const preset = TUNINGS.find((t) => t.notes.every((n, i) => n === tuning[i]))
    song.tuning = preset ? [...preset.notes] : tuning
  }
  return song
}

// --- .mxl (zip) ---------------------------------------------------------------------------

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Read the files in a zip archive (stored or deflated entries). */
async function unzip(buf: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const view = new DataView(buf)
  const bytes = new Uint8Array(buf)
  let eocd = -1
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error("that .mxl file isn't a valid zip")
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  const files = new Map<string, Uint8Array>()
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) break
    const method = view.getUint16(p + 10, true)
    const size = view.getUint32(p + 20, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const local = view.getUint32(p + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen))
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const data = bytes.subarray(start, start + size)
    if (method === 0) files.set(name, data)
    else if (method === 8) files.set(name, await inflate(data))
    p += 46 + nameLen + extraLen + commentLen
  }
  return files
}

/** The MusicXML text inside an .mxl file. */
export async function mxlToXml(buf: ArrayBuffer): Promise<string> {
  const files = await unzip(buf)
  const decode = (b: Uint8Array) => new TextDecoder().decode(b)
  const container = files.get('META-INF/container.xml')
  const path = container
    ? new DOMParser().parseFromString(decode(container), 'application/xml').querySelector('rootfile')?.getAttribute('full-path')
    : undefined
  const main = (path && files.get(path)) ?? [...files.entries()].find(([n]) => /\.(xml|musicxml)$/i.test(n) && !n.startsWith('META-INF'))?.[1]
  if (!main) throw new Error('no score found inside the .mxl file')
  return decode(main)
}
