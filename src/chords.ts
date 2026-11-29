// Chord diagrams for the page header.
import type { RenderContext } from 'vexflow'
import type { ChordShape, Song, TabPosition } from './song'
import { findBarres, guessFingers } from './fingering'
import { drawText } from './text'

const STRING_GAP = 9
const FRET_GAP = 11
const FRETS_SHOWN = 4
const GRID_W = STRING_GAP * 5
const GRID_H = FRET_GAP * FRETS_SHOWN
export const DIAGRAM_SLOT = 72 // horizontal space per diagram
export const DIAGRAM_ROW_HEIGHT = 96 // name + markers + grid + fingers + gap

/** Split diagrams into rows that fit `width`, as evenly as possible (10 + 2 becomes 6 + 6). */
export function diagramRows<T>(items: T[], width: number): T[][] {
  if (items.length === 0) return []
  const perRow = Math.max(1, Math.floor(width / DIAGRAM_SLOT))
  const rows = Math.ceil(items.length / perRow)
  const even = Math.ceil(items.length / rows)
  const out: T[][] = []
  for (let i = 0; i < items.length; i += even) out.push(items.slice(i, i + even))
  return out
}

/**
 * Every chord named in the song that has a shape to show, in order of first
 * appearance. Shapes come from song.chordShapes if given; otherwise from the
 * first beat with that name holding a real shape: at least two played (not
 * dead) notes. Tied beats only count if nothing else does, and a chord that
 * only ever sits over single notes or rests gets no diagram, since one dot
 * says nothing about the shape.
 */
export function collectChords(song: Song): ChordShape[] {
  const out = new Map<string, ChordShape>()
  for (const shape of song.chordShapes ?? []) out.set(shape.name, shape)
  const seen: string[] = []
  const derive = (name: string, notes: TabPosition[]) => {
    const frets: (number | 'x')[] = ['x', 'x', 'x', 'x', 'x', 'x']
    for (const p of notes) frets[6 - p.str] = p.fret
    out.set(name, { name, frets, fingers: guessFingers(frets) })
  }
  const fallback = new Map<string, TabPosition[]>() // shapes from tied beats
  for (const section of song.sections) {
    for (const measure of section.measures) {
      for (const beat of measure.beats) {
        if (!beat.chord) continue
        if (!seen.includes(beat.chord)) seen.push(beat.chord)
        if (out.has(beat.chord)) continue
        const played = beat.notes.filter((n) => !n.muted)
        if (played.length < 2) continue
        if (beat.tied) {
          if (!fallback.has(beat.chord)) fallback.set(beat.chord, played)
        } else derive(beat.chord, played)
      }
    }
  }
  for (const [name, notes] of fallback) if (!out.has(name)) derive(name, notes)
  return seen.filter((name) => out.has(name)).map((name) => out.get(name)!)
}

function baseFret(frets: (number | 'x')[]): number {
  const fretted = frets.filter((f): f is number => f !== 'x' && f > 0)
  if (fretted.length === 0 || Math.max(...fretted) <= FRETS_SHOWN) return 1
  return Math.min(...fretted)
}

/** Draw one diagram; (cx, top) is the centre-top of the whole diagram including its name. */
export function drawChordDiagram(ctx: RenderContext, shape: ChordShape, cx: number, top: number) {
  const x = cx - GRID_W / 2
  const y = top + 30 // grid top, below name and x/o markers
  const base = baseFret(shape.frets)
  const stringX = (i: number) => x + i * STRING_GAP // i = 0 is low E

  drawText(ctx, shape.name, cx, top + 12, { weight: 'bold', size: 14 })

  ctx.save()
  ctx.setLineWidth(1)
  // Strings
  for (let i = 0; i < 6; i++) {
    ctx.beginPath().moveTo(stringX(i), y).lineTo(stringX(i), y + GRID_H).stroke()
  }
  // Frets
  for (let f = 0; f <= FRETS_SHOWN; f++) {
    ctx.beginPath().moveTo(x, y + f * FRET_GAP).lineTo(x + GRID_W, y + f * FRET_GAP).stroke()
  }
  // Nut (or the starting fret number)
  if (base === 1) ctx.fillRect(x - 0.5, y - 3, GRID_W + 1, 3.5)
  else drawText(ctx, `${base}fr`, x - 8, y + FRET_GAP * 0.5 + 4, { size: 10, align: 'right' })

  // Barres: one finger lying across several strings, drawn as a rounded bar.
  const fretY = (fret: number) => y + (fret - base + 0.5) * FRET_GAP
  for (const b of findBarres(shape.frets, shape.fingers)) {
    if (b.fret - base + 1 > FRETS_SHOWN) continue
    const left = stringX(b.from)
    const right = stringX(b.to)
    const cy = fretY(b.fret)
    ctx.fillRect(left, cy - 3.5, right - left, 7)
    ctx.beginPath().arc(left, cy, 3.5, 0, Math.PI * 2, false).fill()
    ctx.beginPath().arc(right, cy, 3.5, 0, Math.PI * 2, false).fill()
  }

  shape.frets.forEach((fret, i) => {
    const sx = stringX(i)
    if (fret === 'x' || fret === 0) {
      drawText(ctx, fret === 'x' ? '×' : '○', sx, y - 6, { size: 9 })
      return
    }
    const rel = fret - base + 1
    if (rel > FRETS_SHOWN) return // shape too wide to show in a 4-fret box
    ctx.beginPath().arc(sx, fretY(fret), 3.5, 0, Math.PI * 2, false).fill()
    const finger = shape.fingers?.[i]
    if (finger) drawText(ctx, String(finger), sx, y + GRID_H + 12, { size: 10 })
  })
  ctx.restore()
}
