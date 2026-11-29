// Playback: turns the song into timed note events and plays them with a
// synthesised plucked string (Karplus-Strong), following guitar techniques.
import { beatLength, measureAt, measureCapacity, measurePlayOrder, tuningOf, type BeatPos } from './model'
import type { Beat, Dynamic, Song } from './song'

export const DEFAULT_BPM = 100

/** One beat in playing order. Times are in quarter notes from the start of playback. */
export interface PlayItem {
  measure: number
  beat: number
  start: number
  length: number
  posInMeasure: number // where the beat starts within its measure
  data: Beat
}

/**
 * The beats to play. With a range: just those beats, in order. Otherwise the
 * whole song (repeats, endings and D.S./D.C. jumps followed), starting at `from`.
 */
export function playOrder(song: Song, from: BeatPos, to?: BeatPos): PlayItem[] {
  const refs: { measure: number; beat: number; pos: number; data: Beat }[] = []
  const add = (m: number, first = 0, last = Infinity) => {
    const beats = measureAt(song, m)!.measure.beats
    let pos = 0
    beats.forEach((data, beat) => {
      if (beat >= first && beat <= last) refs.push({ measure: m, beat, pos, data })
      pos += beatLength(data)
    })
  }

  if (to) {
    for (let m = from.measure; m <= to.measure; m++) {
      add(m, m === from.measure ? from.beat : 0, m === to.measure ? to.beat : Infinity)
    }
  } else {
    for (const m of measurePlayOrder(song)) add(m)
    // Start at the first time the cursor's beat comes round.
    const startAt = refs.findIndex((r) => r.measure === from.measure && r.beat === from.beat)
    refs.splice(0, Math.max(0, startAt))
  }

  let t = 0
  return refs.map((r) => {
    const item = { measure: r.measure, beat: r.beat, start: t, length: beatLength(r.data), posInMeasure: r.pos, data: r.data }
    t += item.length
    return item
  })
}

/** A sounding note. Times in quarter notes. */
interface NoteEvent {
  midi: number
  start: number
  length: number
  soft: boolean // not picked: reached by hammer-on, pull-off or slide
  muted: boolean
  bend: number // half steps
  release: boolean
  vibrato: boolean
  glide: number // slide by this many half steps at the end of the note
  volume: number // from the dynamic marking in force
}

const DYNAMIC_VOLUME: Record<Dynamic, number> = { pp: 0.35, p: 0.5, mp: 0.7, mf: 0.85, f: 1, ff: 1.2 }

function noteEvents(items: PlayItem[], tuning: number[]): NoteEvent[] {
  const events: NoteEvent[] = []
  const ringing = new Map<number, NoteEvent>() // string -> its latest note
  let volume = DYNAMIC_VOLUME.mf
  items.forEach((item, k) => {
    const beat = item.data
    if (beat.dynamic) volume = DYNAMIC_VOLUME[beat.dynamic]
    if (beat.tied) {
      // Hold the notes instead of picking them again.
      for (const n of beat.notes) {
        const ev = ringing.get(n.str)
        if (ev) ev.length += item.length
      }
      return
    }
    const prev = items[k - 1]?.data
    for (const n of beat.notes) {
      const from = prev?.notes.find((p) => p.str === n.str && (p.legato || p.slide))
      if (from?.slide) {
        const ev = ringing.get(n.str)
        if (ev) ev.glide = n.fret - from.fret
      }
      const ev: NoteEvent = {
        midi: tuning[n.str] + n.fret,
        start: item.start,
        length: item.length,
        soft: !!from,
        muted: !!n.muted,
        bend: n.bend ?? 0,
        release: !!n.release,
        vibrato: !!n.vibrato,
        glide: 0,
        volume,
      }
      events.push(ev)
      ringing.set(n.str, ev)
    }
  })
  return events
}

// --- Sound ---------------------------------------------------------------------

/**
 * Karplus-Strong plucked string: a burst of noise fed through a short delay
 * line with a gentle low-pass, which rings at the delay's pitch and decays.
 */
function pluck(ctx: BaseAudioContext, midi: number, cache: Map<string, AudioBuffer>): AudioBuffer {
  const key = `${ctx.sampleRate}:${midi}`
  const cached = cache.get(key)
  if (cached) return cached
  const sr = ctx.sampleRate
  const freq = 440 * 2 ** ((midi - 69) / 12)
  const buffer = ctx.createBuffer(1, Math.floor(sr * 3), sr)
  const data = buffer.getChannelData(0)
  const period = Math.max(2, Math.round(sr / freq))
  let last = 0
  for (let i = 0; i < period; i++) {
    last = 0.5 * last + 0.5 * (Math.random() * 2 - 1) // softened pick noise
    data[i] = last
  }
  for (let i = period; i < data.length; i++) {
    data[i] = 0.4985 * (data[i - period] + data[i - period + 1])
  }
  cache.set(key, buffer)
  return buffer
}

export interface PlayOptions {
  bpm: number
  loop: boolean
  metronome: boolean
  timeSignature: string
  onBeat: (item: PlayItem) => void // the beat now sounding (for the cursor)
  onEnd: () => void
}

export class Player {
  private ctx?: AudioContext
  private master?: GainNode
  private buffers = new Map<string, AudioBuffer>()
  private sources = new Set<AudioScheduledSourceNode>()
  private frame = 0
  playing = false

  private audio() {
    if (!this.ctx) {
      this.ctx = new AudioContext()
      const comp = this.ctx.createDynamicsCompressor()
      const tone = this.ctx.createBiquadFilter()
      tone.type = 'lowpass'
      tone.frequency.value = 5000
      this.master = this.ctx.createGain()
      this.master.gain.value = 0.7
      this.master.connect(tone).connect(comp).connect(this.ctx.destination)
    }
    return { ctx: this.ctx, master: this.master! }
  }

  play(song: Song, items: PlayItem[], opts: PlayOptions) {
    this.stop()
    if (items.length === 0) return
    const { ctx, master } = this.audio()
    void ctx.resume()
    this.playing = true

    const q = 60 / opts.bpm // seconds per quarter note
    const total = items.at(-1)!.start + items.at(-1)!.length
    const events = noteEvents(items, tuningOf(song))
    const passLength = total * q
    let passStart = ctx.currentTime + 0.1
    let nextQueued = false

    const schedulePass = (t0: number) => {
      for (const ev of events) this.scheduleNote(ctx, master, ev, t0, q)
      if (opts.metronome) this.scheduleClicks(ctx, master, items, t0, q, measureCapacity(song))
    }
    schedulePass(passStart)

    let current = -1
    const tick = () => {
      if (!this.playing) return
      const now = ctx.currentTime
      // Looping: queue the next time round shortly before this one ends.
      if (opts.loop && !nextQueued && now > passStart + passLength - 0.5) {
        schedulePass(passStart + passLength)
        nextQueued = true
      }
      if (now >= passStart + passLength) {
        if (!opts.loop) {
          this.stop()
          opts.onEnd()
          return
        }
        passStart += passLength
        nextQueued = false
      }
      const t = (now - passStart) / q
      const idx = items.findIndex((it) => t >= it.start && t < it.start + it.length)
      if (idx >= 0 && idx !== current) {
        current = idx
        opts.onBeat(items[idx])
      }
      this.frame = requestAnimationFrame(tick)
    }
    this.frame = requestAnimationFrame(tick)
  }

  /** Render the beats to audio without playing them (used by tests; handy for audio export later). */
  async render(items: PlayItem[], bpm: number, tuning: number[], sampleRate = 44100): Promise<AudioBuffer> {
    const q = 60 / bpm
    const total = items.at(-1)!.start + items.at(-1)!.length
    const ctx = new OfflineAudioContext(1, Math.ceil((total * q + 0.5) * sampleRate), sampleRate)
    const out = ctx.createGain()
    out.connect(ctx.destination)
    for (const ev of noteEvents(items, tuning)) this.scheduleNote(ctx, out, ev, 0, q)
    this.sources.clear()
    return ctx.startRendering()
  }

  stop() {
    this.playing = false
    cancelAnimationFrame(this.frame)
    const now = this.ctx?.currentTime ?? 0
    for (const s of this.sources) {
      try {
        s.stop(now)
      } catch { /* already stopped */ }
    }
    this.sources.clear()
  }

  /** Remember a scheduled sound so Stop can silence it; forget it once it has finished. */
  private track(node: AudioScheduledSourceNode) {
    this.sources.add(node)
    node.onended = () => this.sources.delete(node)
  }

  private scheduleNote(ctx: BaseAudioContext, out: AudioNode, ev: NoteEvent, t0: number, q: number) {
    const start = t0 + ev.start * q
    const dur = ev.length * q
    const end = start + dur
    const src = ctx.createBufferSource()
    src.buffer = pluck(ctx, ev.midi, this.buffers)
    const gain = ctx.createGain()
    src.connect(gain).connect(out)

    const peak = (ev.soft ? 0.22 : 0.35) * ev.volume
    gain.gain.setValueAtTime(peak, start)
    if (ev.muted) {
      gain.gain.setTargetAtTime(0, start + 0.01, 0.015) // a short thud
      src.start(start)
      src.stop(start + 0.15)
      this.track(src)
      return
    }
    gain.gain.setTargetAtTime(0, end, 0.03) // string damped when the note ends

    // Pitch changes go through detune (in cents).
    const d = src.detune
    d.setValueAtTime(0, start)
    if (ev.bend) {
      d.linearRampToValueAtTime(ev.bend * 100, start + Math.min(0.25, dur * 0.4))
      if (ev.release) {
        d.setValueAtTime(ev.bend * 100, end - Math.min(0.2, dur * 0.3))
        d.linearRampToValueAtTime(0, end)
      }
    }
    if (ev.glide) {
      const from = ev.bend && !ev.release ? ev.bend * 100 : 0
      d.setValueAtTime(from, end - Math.min(0.15, dur * 0.4))
      d.linearRampToValueAtTime(from + ev.glide * 100, end)
    }
    if (ev.vibrato) {
      const lfo = ctx.createOscillator()
      const depth = ctx.createGain()
      lfo.frequency.value = 5.5
      depth.gain.value = 30 // cents
      lfo.connect(depth).connect(d)
      lfo.start(start + Math.min(0.15, dur * 0.3))
      lfo.stop(end)
      this.track(lfo)
    }
    src.start(start)
    src.stop(end + 0.2)
    this.track(src)
  }

  /** A click on every quarter note; the first beat of each measure is higher. */
  private scheduleClicks(ctx: BaseAudioContext, out: AudioNode, items: PlayItem[], t0: number, q: number, cap: number) {
    const total = items.at(-1)!.start + items.at(-1)!.length
    for (const it of items) {
      if (it !== items[0] && it.posInMeasure !== 0) continue
      const measureStart = it.start - it.posInMeasure
      for (let k = 0; k < cap; k++) {
        const t = measureStart + k
        if (t < -1e-9 || t >= total - 1e-9) continue
        if (it === items[0] && k < it.posInMeasure - 1e-9) continue
        const osc = ctx.createOscillator()
        const g = ctx.createGain()
        osc.frequency.value = k === 0 ? 1600 : 1000
        const at = t0 + t * q
        g.gain.setValueAtTime(0.15, at)
        g.gain.exponentialRampToValueAtTime(0.001, at + 0.04)
        osc.connect(g).connect(out)
        osc.start(at)
        osc.stop(at + 0.05)
        this.track(osc)
      }
    }
  }
}

