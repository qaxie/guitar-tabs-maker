import {
  Curve, Renderer, StaveConnector, StaveLine, StaveTie, TabSlide, TabTie,
  type GhostNote, type RenderContext, type StaveNote, type TabNote,
} from 'vexflow'
import { DIAGRAM_ROW_HEIGHT, DIAGRAM_SLOT, collectChords, diagramRows, drawChordDiagram } from './chords'
import { COPYRIGHT_LINE, FOOTER_HEIGHT, PAGE, layoutSong, titleHeight, type System } from './layout'
import { describeTuning } from './model'
import { beatCenters, engraveMeasure } from './measure'
import { measureAt } from './model'
import { drawText } from './text'
import type { Beat, Song } from './song'

/** Where a drawn measure ended up on the page, for clicks and the cursor. */
export interface MeasureHit {
  index: number // measure number across the song
  page: HTMLDivElement
  x: number
  width: number
  top: number // top of the system (page coordinates)
  bottom: number
  beatXs: number[] // centre of each beat
  stringYs: number[] // stringYs[str] for str = 1..6 (index 0 unused)
}

function drawSystem(ctx: RenderContext, system: System, song: Song, page: HTMLDivElement) {
  const hits: MeasureHit[] = []
  const engraved = system.measures.map((pm) =>
    engraveMeasure(pm.flat.measure, pm.x, system.staveY, pm.width, pm.opts, song.timeSignature),
  )
  system.measures.forEach((pm, j) => {
    const e = engraved[j]
    e.stave.setContext(ctx).draw()
    e.tabStave.setContext(ctx).draw()
    if (pm.opts.clef) {
      new StaveConnector(e.stave, e.tabStave).setType('singleLeft').setContext(ctx).draw()
    }
    e.voices[0].draw(ctx, e.stave)
    e.voices[1].draw(ctx, e.tabStave)
    e.beams.forEach((b) => b.setContext(ctx).draw())

    // Text lines, all relative to the notation stave.
    const chordY = e.stave.getYForLine(0) - 16 - system.chordLift
    const lyricY = e.stave.getYForLine(4) + 52
    const xs = beatCenters(e)
    hits.push({
      index: pm.flat.index,
      page,
      x: pm.x,
      width: pm.width,
      top: system.y,
      bottom: e.tabStave.getBottomLineY() + 10,
      beatXs: xs,
      stringYs: [0, ...[0, 1, 2, 3, 4, 5].map((l) => e.tabStave.getYForLine(l))],
    })
    // Dynamics sit just above the tab staff.
    const dynamicY = e.tabStave.getYForLine(0) - 14
    pm.flat.measure.beats.forEach((beat, i) => {
      if (beat.chord) drawText(ctx, beat.chord, xs[i], chordY, { weight: 'bold' })
      if (beat.lyric) drawText(ctx, beat.lyric, xs[i], lyricY)
      if (beat.dynamic) {
        drawText(ctx, beat.dynamic, xs[i], dynamicY, {
          size: 17, weight: 'bold', style: 'italic', font: 'Georgia, "Times New Roman", serif',
        })
      }
    })
    if (pm.flat.section) {
      // Section labels sit above the tempo / repeat-text row so they never collide.
      // Leave room for a segno / coda sign drawn at the start of the measure.
      const sign = pm.flat.measure.marker === 'segno' || pm.flat.measure.marker === 'coda'
      drawText(ctx, pm.flat.section, pm.x + (sign ? 30 : 0), chordY - 34, {
        weight: 'bold', align: 'left', size: 15,
      })
    }
    if (pm.flat.tempo) {
      drawText(ctx, pm.flat.tempo, pm.x, chordY - 18, { weight: 'bold', align: 'left', size: 13 })
    }
    // Segno / coda signs (SMuFL glyphs from the music font) at the start of the measure.
    const marker = pm.flat.measure.marker
    if (marker === 'segno' || marker === 'coda') {
      drawText(ctx, marker === 'segno' ? '\uE047' : '\uE048', pm.x + 4, chordY - 24, {
        font: 'Bravura', size: 26, align: 'left',
      })
    }
    // Jumps go at the end of the measure.
    if (pm.flat.measure.jump) {
      drawText(ctx, pm.flat.measure.jump, pm.x + pm.width - 4, chordY - 18, {
        font: 'Georgia, "Times New Roman", serif', size: 14, weight: 'bold', style: 'italic', align: 'right',
      })
    }
    if (pm.flat.repeatText) {
      drawText(ctx, pm.flat.repeatText, pm.x + pm.width - 4, chordY - 18, {
        style: 'italic', align: 'right', size: 13,
      })
    }
  })
  drawConnections(ctx, system, engraved, song)
  return hits
}

/** One beat as drawn: its data plus its notation and tab notes (null if it's on another line). */
interface DrawnBeat {
  beat: Beat
  note: StaveNote | null
  tab: TabNote | GhostNote | null
}

/**
 * Everything that joins one beat to the next: ties, hammer-ons / pull-offs and
 * slides. A join whose two notes are on different lines is drawn as halves
 * (ties, hammer-ons) or left out (slides, which need both ends).
 */
function drawConnections(
  ctx: RenderContext,
  system: System,
  engraved: ReturnType<typeof engraveMeasure>[],
  song: Song,
) {
  const beats: DrawnBeat[] = []
  // The beat just before this line, and the one just after it, take part as "off-page" ends.
  const firstIndex = system.measures[0].flat.index
  const before = measureAt(song, firstIndex - 1)?.measure.beats.at(-1)
  if (before) beats.push({ beat: before, note: null, tab: null })
  system.measures.forEach((pm, j) => {
    pm.flat.measure.beats.forEach((beat, i) => {
      beats.push({ beat, note: engraved[j].notes[i], tab: engraved[j].tabNotes[i] })
    })
  })
  const after = measureAt(song, system.measures.at(-1)!.flat.index + 1)?.measure.beats[0]
  if (after) beats.push({ beat: after, note: null, tab: null })

  for (let k = 0; k + 1 < beats.length; k++) {
    const a = beats[k]
    const b = beats[k + 1]
    if (!a.note && !b.note) continue

    if (b.beat.tied) {
      const idx = [...Array(b.beat.notes.length).keys()]
      new StaveTie({ firstNote: a.note, lastNote: b.note, firstIndexes: idx, lastIndexes: idx })
        .setContext(ctx).draw()
    }

    a.beat.notes.forEach((from, ia) => {
      if (!from.legato && !from.slide) return
      const ib = b.beat.notes.findIndex((n) => n.str === from.str)
      if (ib < 0) return // nothing on that string to go to
      const to = b.beat.notes[ib]
      const tabNotes = {
        firstNote: a.tab as TabNote | null, lastNote: b.tab as TabNote | null,
        firstIndexes: [ia], lastIndexes: [ib],
      }
      if (from.legato) {
        // The label goes on the half that has the first note.
        const label = !a.tab ? '' : to.fret > from.fret ? 'H' : to.fret < from.fret ? 'P' : ''
        new TabTie(tabNotes, label).setContext(ctx).draw()
        if (a.note && b.note) new Curve(a.note, b.note, {}).setContext(ctx).draw()
      } else if (a.tab && b.tab) {
        const slide = to.fret >= from.fret ? TabSlide.createSlideUp(tabNotes) : TabSlide.createSlideDown(tabNotes)
        slide.setContext(ctx).draw()
        new StaveLine({ firstNote: a.note!, lastNote: b.note!, firstIndexes: [ia], lastIndexes: [ib] })
          .setContext(ctx).draw()
      }
    })
  }
}

/** Chord diagrams under the title: centred rows, wrapping when they don't fit across the page. */
function drawHeaderChords(ctx: RenderContext, song: Song, top: number) {
  diagramRows(collectChords(song), PAGE.width - PAGE.margin * 2).forEach((row, r) => {
    const rowWidth = row.length * DIAGRAM_SLOT
    row.forEach((shape, i) => {
      const cx = PAGE.width / 2 - rowWidth / 2 + DIAGRAM_SLOT * (i + 0.5)
      drawChordDiagram(ctx, shape, cx, top + r * DIAGRAM_ROW_HEIGHT)
    })
  })
}

function drawCopyright(ctx: RenderContext, song: Song) {
  const lines = song.copyright ?? []
  const bottom = PAGE.height - PAGE.margin - FOOTER_HEIGHT - 4
  lines.forEach((line, i) => {
    const y = bottom - (lines.length - 1 - i) * COPYRIGHT_LINE
    drawText(ctx, line, PAGE.width / 2, y, { size: 10 })
  })
}

/** Draw the whole song into `container`, one .page per page. */
export function renderSong(song: Song, container: HTMLElement): MeasureHit[] {
  container.innerHTML = ''
  const hits: MeasureHit[] = []
  for (const page of layoutSong(song)) {
    const div = document.createElement('div')
    div.className = 'page'
    container.appendChild(div)

    const renderer = new Renderer(div as HTMLDivElement, Renderer.Backends.SVG)
    renderer.resize(PAGE.width, PAGE.height)
    const ctx = renderer.getContext()

    if (page.number === 1) {
      const top = PAGE.margin
      drawText(ctx, song.title, PAGE.width / 2, top + 30, { size: 34, weight: 'bold' })
      if (song.credits) drawText(ctx, song.credits, PAGE.width / 2, top + 58)
      if (song.tuning) {
        // Printed like tab books do: "Drop D tuning: D A D G B E" (low to high).
        const t = describeTuning(song.tuning)
        drawText(ctx, `${t.name ? `${t.name} tuning` : 'Tuning'}: ${t.strings}`, PAGE.margin, top + 80, {
          size: 12, weight: 'bold', align: 'left',
        })
      }
      drawHeaderChords(ctx, song, top + titleHeight(song) - 8)
      drawCopyright(ctx, song)
    }
    for (const system of page.systems) hits.push(...drawSystem(ctx, system, song, div))
    drawText(ctx, String(page.number), PAGE.margin, PAGE.height - PAGE.margin / 2, {
      weight: 'bold', align: 'left',
    })
  }
  return hits
}
