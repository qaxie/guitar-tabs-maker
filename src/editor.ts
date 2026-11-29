// The interactive editor: cursor, keyboard, toolbar, undo/redo, persistence.
import {
  beatLength, beatStart, clearBeats, clearFret, comparePos, copyBeats, copyMeasures,
  deleteMeasures, emptyMeasure, emptySong, insertMeasuresAfter, isBeatList, isMeasureList,
  measureAt, measureCount, setDuration, setFret, syncTies, toggleTie, writeBeats, type BeatPos,
  BEND_TEXT, cycleBend, noteOn, toggleMuted, toggleTechnique, type Technique,
  TUNINGS, describeTuning, transpose,
} from './model'
import { chordNames, findChord, shapeNotes } from './chordlib'
import {
  addSong, currentSong, deleteSong, exportAll, importAll, isBackup, isSong, listSongs, loadSong, saveSong,
} from './songs'
import { DEFAULT_BPM, Player, playOrder, type PlayItem } from './playback'
import { renderSong, type MeasureHit } from './render'
import { PAGE } from './layout'
import { pagesToPdf } from './pdf'
import { asciiToSong, songToAscii } from './ascii'
import { musicXmlToSong, mxlToXml } from './musicxml'
import { DYNAMICS, JUMPS, MARKERS, demoSong, type Beat, type Dynamic, type Jump, type Marker, type Measure, type Song } from './song'

/** Clipboard wrapper so we only paste our own data. */
const CLIP_TYPE = 'guitar-tabs-maker/measures'
const MAX_FRET = 24
const DURATION_KEYS: Record<string, string> = { w: 'w', h: 'h', q: 'q', e: '8', s: '16' }

interface Cursor {
  measure: number // across the whole song
  beat: number
  str: number // 1 = high E ... 6 = low E
}

const TOOLBAR = `
<header class="toolbar">
  <div class="row">
    <input id="title" class="wide" placeholder="Song title" />
    <input id="credits" class="wide" placeholder="Words and Music by…" />
    <span class="spacer"></span>
    <button id="undo" title="Ctrl+Z">Undo</button>
    <button id="redo" title="Ctrl+Shift+Z">Redo</button>
    <button id="songs" title="Open, duplicate or delete your songs">Songs…</button>
    <button id="new" title="Start a new song (your current one is kept in Songs…)">New</button>
    <details class="menu">
      <summary>Import ▾</summary>
      <div class="menu-items">
        <button id="import" title="A song or backup (.json), ASCII tab (.txt) or MusicXML (.musicxml, .xml, .mxl)">Open file…</button>
        <button id="paste-tab">Paste ASCII tab…</button>
      </div>
    </details>
    <details class="menu">
      <summary>Export ▾</summary>
      <div class="menu-items">
        <button id="export">Song file (.json)</button>
        <button id="export-txt">ASCII tab (.txt)</button>
        <button id="pdf">PDF</button>
      </div>
    </details>
    <button id="print">Print</button>
    <input id="file" type="file" accept=".json,.txt,.tab,.musicxml,.xml,.mxl" hidden />
  </div>
  <div class="row">
    <span class="group" id="durations">
      <button data-dur="w" title="W">Whole</button>
      <button data-dur="h" title="H">Half</button>
      <button data-dur="q" title="Q">Quarter</button>
      <button data-dur="8" title="E">8th</button>
      <button data-dur="16" title="S">16th</button>
    </span>
    <span class="group">
      <button id="dot" title=". (full stop)">Dotted</button>
      <button id="tie" title="T: tie from the previous beat">Tie</button>
    </span>
    <span class="group" id="techniques" title="Techniques apply to the note under the cursor">
      <button data-tech="legato" title="P: hammer-on / pull-off into the next note on this string">H/P</button>
      <button data-tech="slide" title="/: slide into the next note on this string">Slide</button>
      <button id="bend" title="B: bend (press again for ½, 1½, 2, off)">Bend</button>
      <button data-tech="release" title="R: release the bend">Release</button>
      <button data-tech="vibrato" title="V">Vibrato</button>
      <button id="muted" title="X: dead note">Dead ×</button>
    </span>
    <button id="dup-measure" title="Ctrl+D: copy the selection straight after itself">Duplicate</button>
  </div>
  <div class="row">
    <label>Chord <input id="chord" size="6" placeholder="C" list="chord-names" /></label>
    <datalist id="chord-names"></datalist>
    <button id="shape" title="I: put this chord's shape from the library on the beat">Shape</button>
    <label>Lyric <input id="lyric" size="8" placeholder="L" /></label>
    <label>Section <input id="section-name" size="8" /></label>
    <label>Tempo <input id="section-tempo" size="10" placeholder="Moderate Rock" /></label>
    <label>Play × <input id="section-repeat" type="number" min="1" max="99" style="width:3.5em" /></label>
    <button id="add-measure">+ Measure</button>
    <button id="del-measure" title="Deletes every measure the selection touches">− Measure</button>
    <button id="add-section">+ Section</button>
    <span class="spacer"></span>
    <span id="status"></span>
  </div>
  <div class="row">
    <label title="Dynamic from this beat on">Dynamic <select id="dynamic"></select></label>
    <label title="In a repeated section: which time(s) through this measure is played, e.g. 1 or 1, 2">Ending
      <input id="ending" placeholder="1, 2" /></label>
    <label title="Segno, coda, To Coda or Fine on this measure">Mark <select id="marker"></select></label>
    <label title="Go back at the end of this measure">Jump <select id="jump"></select></label>
    <label title="The song's tuning (frets stay where they are)">Tuning <select id="tuning"></select></label>
    <span class="group" title="Ctrl+↑/↓: the selection, or the whole song if nothing is selected">
      <button id="transpose-down">Transpose −</button><button id="transpose-up">+</button>
    </span>
  </div>
  <div class="row">
    <button id="play" class="play" title="Space">▶ Play</button>
    <button id="loop" title="Keep repeating (the selection, or from the cursor to the end)">Loop</button>
    <button id="metronome" title="Click on every beat">Metronome</button>
    <label>♩ = <input id="bpm" type="number" min="30" max="300" /></label>
    <span class="hint">Plays from the cursor, or just the selected beats.</span>
  </div>
  <details class="help">
    <summary>Keyboard shortcuts</summary>
    <div><b>Space</b> play / stop · <b>←/→</b> beat (Ctrl: measure) · <b>↑/↓</b> string · <b>0–9</b> fret · <b>Del</b> clear note · click to place the cursor</div>
    <div><b>W H Q E S</b> whole … 16th · <b>.</b> dotted · <b>T</b> tie · <b>C</b> chord · <b>L</b> lyric (Space/Tab = next beat)</div>
    <div><b>Ctrl+↑/↓</b> transpose (selection, or whole song) · <b>I</b> insert the chord's shape from the library</div>
    <div><b>P</b> hammer-on/pull-off · <b>/</b> slide · <b>B</b> bend (repeat: ½, 1½, 2, off) · <b>R</b> release · <b>V</b> vibrato · <b>X</b> dead note</div>
    <div>Select: <b>drag</b> / <b>Shift+click</b> / <b>Shift+←→</b> beats · <b>double-click</b> / <b>Ctrl+Shift+←→</b> measures ·
      <b>Ctrl+C X V</b> copy/cut/paste · <b>Ctrl+D</b> duplicate · <b>Del</b> → rests · <b>Esc</b> deselect · <b>Ctrl+Z</b> undo</div>
  </details>
</header>
<main id="score"></main>
<dialog id="paste-dialog">
  <h3>Paste ASCII tab</h3>
  <p class="dialog-hint">Paste a tab from a website or text file: six string lines (e|-----|), with
    optional chord names above and [Section] headers. Note lengths are guessed from the spacing.</p>
  <textarea id="paste-text" spellcheck="false" placeholder="e|-----0-----|&#10;B|---1---1---|&#10;G|-2-------2-|&#10;D|-----------|&#10;A|-----------|&#10;E|-----------|"></textarea>
  <p id="paste-status"></p>
  <div class="dialog-buttons">
    <span class="spacer"></span>
    <button id="paste-cancel">Cancel</button>
    <button id="paste-import">Import</button>
  </div>
</dialog>
<dialog id="songs-dialog">
  <h3>Your songs</h3>
  <ul id="song-list"></ul>
  <p id="dialog-status"></p>
  <div class="dialog-buttons">
    <button id="dialog-new">New song</button>
    <button id="export-all" title="Save every song in one backup file">Export all</button>
    <button id="import-all" title="Add the songs from a backup file (nothing is replaced)">Import all…</button>
    <input id="file-all" type="file" accept=".json,application/json" hidden />
    <span class="spacer"></span>
    <button id="dialog-close">Close</button>
  </div>
</dialog>
`

export function startEditor(app: HTMLElement) {
  app.innerHTML = TOOLBAR
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
  const score = $('score')
  const inputs = {
    title: $<HTMLInputElement>('title'),
    credits: $<HTMLInputElement>('credits'),
    chord: $<HTMLInputElement>('chord'),
    lyric: $<HTMLInputElement>('lyric'),
    sectionName: $<HTMLInputElement>('section-name'),
    sectionTempo: $<HTMLInputElement>('section-tempo'),
    sectionRepeat: $<HTMLInputElement>('section-repeat'),
    bpm: $<HTMLInputElement>('bpm'),
    ending: $<HTMLInputElement>('ending'),
  }
  const selects = {
    dynamic: $<HTMLSelectElement>('dynamic'),
    marker: $<HTMLSelectElement>('marker'),
    jump: $<HTMLSelectElement>('jump'),
    tuning: $<HTMLSelectElement>('tuning'),
  }
  const MARKER_LABEL: Record<Marker, string> = { segno: 'Segno 𝄋', coda: 'Coda 𝄌', toCoda: 'To Coda', fine: 'Fine' }
  const fill = (el: HTMLSelectElement, values: string[], label = (v: string) => v) => {
    el.innerHTML = '<option value="">–</option>' + values.map((v) => `<option value="${v}">${label(v)}</option>`).join('')
  }
  fill(selects.dynamic, DYNAMICS)
  fill(selects.marker, MARKERS, (v) => MARKER_LABEL[v as Marker])
  fill(selects.jump, JUMPS)
  selects.tuning.innerHTML = TUNINGS.map((t, i) =>
    `<option value="${i}">${t.name} (${describeTuning(t.notes).strings})</option>`).join('') +
    '<option value="custom" hidden>Custom</option>'
  $('chord-names').innerHTML = chordNames().map((n) => `<option value="${n}"></option>`).join('')

  let songId = ''
  let song: Song = load()
  let cursor: Cursor = { measure: 0, beat: 0, str: 6 }
  /** Beat where a selection started; null = no selection (just the cursor's beat). */
  let anchor: BeatPos | null = null
  let hits: MeasureHit[] = []
  const undoStack: string[] = []
  const redoStack: string[] = []
  let lastDigit: { at: number; key: string; value: number } | undefined

  const column = document.createElement('div')
  column.className = 'cursor-column'
  const box = document.createElement('div')
  box.className = 'cursor-box'
  let selectionBoxes: HTMLDivElement[] = []
  const playhead = document.createElement('div')
  playhead.className = 'playhead'

  const player = new Player()
  let loop = false
  let metronome = false

  // --- State helpers ---------------------------------------------------------

  /** The song open last time, or the demo on a first visit. */
  function load(): Song {
    const saved = currentSong()
    if (saved) {
      songId = saved.id
      return saved.song
    }
    // Through JSON, not structuredClone: the demo reuses note objects between beats,
    // and structuredClone would keep them shared (editing one would edit them all).
    const demo: Song = JSON.parse(JSON.stringify(demoSong))
    songId = addSong(demo)
    return demo
  }

  /** Open another song: fresh cursor, and undo history doesn't carry across songs. */
  function openSong(id: string, data: Song) {
    stopPlayback()
    songId = id
    song = data
    cursor = { measure: 0, beat: 0, str: 6 }
    anchor = null
    undoStack.length = 0
    redoStack.length = 0
    render()
  }

  /** Call before every change so it can be undone. */
  function snapshot() {
    stopPlayback() // the music is about to change
    undoStack.push(JSON.stringify(song))
    if (undoStack.length > 200) undoStack.shift()
    redoStack.length = 0
  }

  function restore(from: string[], to: string[]) {
    const state = from.pop()
    if (!state) return
    to.push(JSON.stringify(song))
    song = JSON.parse(state)
    anchor = null
    render()
  }

  const current = () => measureAt(song, cursor.measure)!

  /** Selected beat range (inclusive); just the cursor's beat when nothing is selected. */
  function selection(): { from: BeatPos; to: BeatPos } {
    const here = { measure: cursor.measure, beat: cursor.beat }
    const a = anchor ?? here
    return comparePos(a, here) <= 0 ? { from: a, to: here } : { from: here, to: a }
  }

  const beatsIn = (flat: number) => measureAt(song, flat)!.measure.beats.length

  /** Does the selection cover whole measures (first beat to last beat)? */
  function selectsWholeMeasures(): boolean {
    const { from, to } = selection()
    return from.beat === 0 && to.beat === beatsIn(to.measure) - 1
  }
  const currentBeat = () => current().measure.beats[cursor.beat]

  function status(text: string) {
    // The Songs dialog covers the floating message, so show it there too.
    const inDialog = document.getElementById('dialog-status')
    if (inDialog) inDialog.textContent = text
    const el = $('status')
    el.textContent = text
    el.classList.add('flash')
    setTimeout(() => el.classList.remove('flash'), 1500)
  }

  // --- Rendering --------------------------------------------------------------

  let renderQueued = false
  /** Re-engrave on the next frame (coalesces bursts of typing). */
  function render() {
    if (renderQueued) return
    renderQueued = true
    requestAnimationFrame(flush)
  }

  /** Re-engrave right now. */
  function flush() {
    renderQueued = false
    syncTies(song) // tied beats follow the note they're tied from
    saveSong(songId, song)
    try {
      hits = renderSong(song, score)
    } catch (err) {
      // Keep the editor usable (Undo still works) and say what went wrong.
      console.error(err)
      status(`Couldn't draw the score: ${(err as Error).message}`)
      return
    }
    clampCursor()
    drawCursor()
    updatePanel()
  }

  function clampCursor() {
    const last = measureCount(song) - 1
    cursor.measure = Math.max(0, Math.min(cursor.measure, last))
    if (anchor !== null) {
      anchor.measure = Math.max(0, Math.min(anchor.measure, last))
      anchor.beat = Math.max(0, Math.min(anchor.beat, beatsIn(anchor.measure) - 1))
    }
    cursor.beat = Math.max(0, Math.min(cursor.beat, current().measure.beats.length - 1))
  }

  function drawCursor(scroll = false) {
    // Selection highlight (only when a range is actively selected).
    selectionBoxes.forEach((b) => b.remove())
    selectionBoxes = []
    if (anchor !== null) {
      const { from, to } = selection()
      for (const h of hits) {
        if (h.index < from.measure || h.index > to.measure) continue
        // Each beat owns the column halfway to its neighbours; the outer beats reach the barlines.
        const xs = h.beatXs
        const first = h.index === from.measure ? from.beat : 0
        const last = h.index === to.measure ? to.beat : xs.length - 1
        const left = first === 0 ? h.x : (xs[first - 1] + xs[first]) / 2
        const right = last === xs.length - 1 ? h.x + h.width : (xs[last] + xs[last + 1]) / 2
        const el = document.createElement('div')
        el.className = 'selection'
        Object.assign(el.style, {
          left: `${left}px`, top: `${h.top + 8}px`,
          width: `${right - left}px`, height: `${h.bottom - h.top - 8}px`,
        })
        h.page.append(el)
        selectionBoxes.push(el)
      }
    }

    const hit = hits.find((h) => h.index === cursor.measure)
    if (!hit) return
    if (box.parentElement !== hit.page) hit.page.append(column, box)
    const x = hit.beatXs[cursor.beat]
    Object.assign(column.style, {
      left: `${x - 13}px`, top: `${hit.top + 8}px`, height: `${hit.bottom - hit.top - 8}px`,
    })
    Object.assign(box.style, { left: `${x - 10}px`, top: `${hit.stringYs[cursor.str] - 8}px` })
    if (scroll) box.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  /** Show the selected beat / section in the toolbar. */
  function updatePanel() {
    const ref = current()
    const beat = currentBeat()
    const set = (el: HTMLInputElement, v: string) => {
      if (document.activeElement !== el) el.value = v
    }
    set(inputs.title, song.title)
    set(inputs.credits, song.credits ?? '')
    set(inputs.chord, beat.chord ?? '')
    set(inputs.lyric, beat.lyric ?? '')
    set(inputs.sectionName, ref.section.name)
    set(inputs.sectionTempo, ref.section.tempo ?? '')
    set(inputs.sectionRepeat, String(ref.section.repeat ?? 1))
    set(inputs.bpm, String(song.bpm ?? DEFAULT_BPM))
    set(inputs.ending, ref.measure.ending?.join(', ') ?? '')
    selects.dynamic.value = beat.dynamic ?? ''
    selects.marker.value = ref.measure.marker ?? ''
    selects.jump.value = ref.measure.jump ?? ''
    const preset = TUNINGS.findIndex((t) => t.notes.every((n, i) => n === (song.tuning ?? TUNINGS[0].notes)[i]))
    selects.tuning.value = preset >= 0 ? String(preset) : 'custom'
    document.querySelectorAll<HTMLButtonElement>('#durations button').forEach((b) => {
      b.classList.toggle('active', b.dataset.dur === beat.duration)
    })
    $('dot').classList.toggle('active', !!beat.dots)
    $('tie').classList.toggle('active', !!beat.tied)
    const note = noteOn(beat, cursor.str)
    document.querySelectorAll<HTMLButtonElement>('#techniques [data-tech]').forEach((b) => {
      b.classList.toggle('active', !!note?.[b.dataset.tech as Technique])
    })
    $('bend').classList.toggle('active', !!note?.bend)
    $('bend').textContent = note?.bend ? `Bend ${BEND_TEXT[note.bend]}` : 'Bend'
    $('muted').classList.toggle('active', !!note?.muted)
  }

  /** Move the cursor; with `extend`, grow the selection instead of clearing it. */
  function moveTo(c: Partial<Cursor>, extend = false) {
    if (extend) anchor ??= { measure: cursor.measure, beat: cursor.beat }
    else anchor = null
    cursor = { ...cursor, ...c }
    clampCursor()
    lastDigit = undefined
    drawCursor(true)
    updatePanel()
  }

  // --- Navigation ---------------------------------------------------------------

  function nextBeat(extend = false) {
    if (cursor.beat < current().measure.beats.length - 1) return moveTo({ beat: cursor.beat + 1 }, extend)
    if (cursor.measure < measureCount(song) - 1) return moveTo({ measure: cursor.measure + 1, beat: 0 }, extend)
    if (extend) return
    // Past the end of the song: add a fresh measure to the last section.
    snapshot()
    song.sections[song.sections.length - 1].measures.push(emptyMeasure(song))
    anchor = null
    cursor = { ...cursor, measure: cursor.measure + 1, beat: 0 }
    render()
  }

  function prevBeat(extend = false) {
    if (cursor.beat > 0) return moveTo({ beat: cursor.beat - 1 }, extend)
    if (cursor.measure > 0) {
      moveTo({ measure: cursor.measure - 1, beat: beatsIn(cursor.measure - 1) - 1 }, extend)
    }
  }

  /** Ctrl+Shift+arrow: select whole measures, one more per press. */
  function extendByMeasure(step: 1 | -1) {
    if (anchor === null) {
      // First press selects the cursor's own measure.
      anchor = { measure: cursor.measure, beat: step === 1 ? 0 : beatsIn(cursor.measure) - 1 }
      cursor.beat = step === 1 ? beatsIn(cursor.measure) - 1 : 0
    } else {
      const m = Math.max(0, Math.min(cursor.measure + step, measureCount(song) - 1))
      cursor = { ...cursor, measure: m, beat: step === 1 ? beatsIn(m) - 1 : 0 }
    }
    lastDigit = undefined
    drawCursor(true)
    updatePanel()
  }

  /** Select one whole measure. */
  function selectMeasure(m: number) {
    anchor = { measure: m, beat: 0 }
    cursor = { ...cursor, measure: m, beat: beatsIn(m) - 1 }
    drawCursor()
    updatePanel()
  }

  // --- Editing --------------------------------------------------------------

  function typeDigit(d: number) {
    const key = `${cursor.measure}:${cursor.beat}:${cursor.str}`
    const now = Date.now()
    // Two digits typed quickly on the same spot make one fret, e.g. "1" "2" = 12.
    if (lastDigit && lastDigit.key === key && now - lastDigit.at < 800) {
      const combined = lastDigit.value * 10 + d
      if (combined <= MAX_FRET) {
        delete currentBeat().tied
        setFret(currentBeat(), cursor.str, combined)
        lastDigit = undefined
        return render()
      }
    }
    snapshot()
    delete currentBeat().tied // a new fret is a new note, not a held one
    setFret(currentBeat(), cursor.str, d)
    lastDigit = { at: now, key, value: d }
    render()
  }

  /** Set the current beat's length (clears any dot). */
  function changeDuration(dur: string, dots = 0) {
    snapshot()
    if (!setDuration(song, current().measure, cursor.beat, dur, dots)) {
      undoStack.pop()
      return status("That length doesn't fit before the barline")
    }
    render()
  }

  function toggleDot() {
    const beat = currentBeat()
    changeDuration(beat.duration, beat.dots ? 0 : 1)
  }

  /** Change the note under the cursor; says so if there isn't one. */
  function editNote(change: (note: NonNullable<ReturnType<typeof noteOn>>) => boolean | void) {
    const note = noteOn(currentBeat(), cursor.str)
    if (!note) return status('Put a note on this string first')
    if (currentBeat().tied) return status('This note is tied: add techniques to the note it is tied from')
    snapshot()
    if (change(note) === false) {
      undoStack.pop()
      return status('Add a bend before a release')
    }
    render()
  }

  const technique = (t: Technique) => editNote((n) => toggleTechnique(n, t))
  const bend = () => editNote((n) => cycleBend(n))

  function muted() {
    snapshot()
    delete currentBeat().tied
    toggleMuted(currentBeat(), cursor.str)
    render()
  }

  // --- Playback ------------------------------------------------------------------

  function showPlayhead(item: PlayItem) {
    const hit = hits.find((h) => h.index === item.measure)
    if (!hit) return
    if (playhead.parentElement !== hit.page) hit.page.append(playhead)
    const x = hit.beatXs[item.beat]
    Object.assign(playhead.style, {
      left: `${x - 13}px`, top: `${hit.top + 8}px`, height: `${hit.bottom - hit.top - 8}px`,
    })
    playhead.scrollIntoView({ block: 'nearest' })
  }

  function stopPlayback() {
    if (!player.playing) return
    player.stop()
    playhead.remove()
    $('play').textContent = '▶ Play'
  }

  function togglePlay() {
    if (player.playing) return stopPlayback()
    const sel = anchor !== null ? selection() : undefined
    const items = sel
      ? playOrder(song, sel.from, sel.to)
      : playOrder(song, { measure: cursor.measure, beat: cursor.beat })
    player.play(song, items, {
      bpm: song.bpm ?? DEFAULT_BPM,
      loop,
      metronome,
      timeSignature: song.timeSignature,
      onBeat: showPlayhead,
      onEnd: () => {
        playhead.remove()
        $('play').textContent = '▶ Play'
      },
    })
    $('play').textContent = '■ Stop'
  }

  /** Loop / metronome changes apply straight away by restarting playback. */
  function toggleOption(id: 'loop' | 'metronome') {
    if (id === 'loop') loop = !loop
    else metronome = !metronome
    $(id).classList.toggle('active', id === 'loop' ? loop : metronome)
    if (player.playing) {
      stopPlayback()
      togglePlay()
    }
  }

  function doTranspose(semitones: number) {
    snapshot()
    const range = anchor !== null ? selection() : undefined
    const problem = transpose(song, semitones, range)
    if (problem) {
      undoStack.pop()
      return status(`Can't transpose: ${problem.toLowerCase()}`)
    }
    status(`Transposed ${range ? 'the selection' : 'the whole song'} ${semitones > 0 ? 'up' : 'down'} a semitone`)
    render()
  }

  /** Put the library shape for the beat's chord name on the beat. */
  function insertShape() {
    const name = currentBeat().chord
    if (!name) return status('Type a chord name first (C), then insert its shape')
    const frets = findChord(name)
    if (!frets) return status(`"${name}" isn't in the chord library`)
    snapshot()
    const beat = currentBeat()
    beat.notes = shapeNotes(frets)
    delete beat.tied
    render()
    if (song.tuning) status('Library shapes are for standard tuning')
  }

  function tie() {
    snapshot()
    if (!toggleTie(song, { measure: cursor.measure, beat: cursor.beat })) {
      undoStack.pop()
      return status('Nothing to tie from: the beat before this one is a rest')
    }
    render()
  }

  function addMeasure() {
    snapshot()
    const ref = current()
    ref.section.measures.splice(ref.measureIndex + 1, 0, emptyMeasure(song))
    anchor = null
    cursor = { ...cursor, measure: cursor.measure + 1, beat: 0 }
    render()
  }

  /** Delete every measure the selection touches. */
  function deleteMeasure() {
    snapshot()
    const { from, to } = selection()
    deleteMeasures(song, from.measure, to.measure)
    anchor = null
    cursor = { ...cursor, measure: from.measure, beat: 0 }
    render()
  }

  /** Turn the selected beats into rests. */
  function clearSelection() {
    snapshot()
    const { from, to } = selection()
    clearBeats(song, from, to)
    render()
  }

  // --- Copy / paste -----------------------------------------------------------

  type Clip = { type: string; measures?: Measure[]; beats?: Beat[] }

  /** Whole measures copy as measures; anything else copies as beats. */
  function copySelection(): Clip {
    const { from, to } = selection()
    return selectsWholeMeasures()
      ? { type: CLIP_TYPE, measures: copyMeasures(song, from.measure, to.measure) }
      : { type: CLIP_TYPE, beats: copyBeats(song, from, to) }
  }

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

  /** Insert measures after the selection, then select what was inserted. */
  function insertMeasures(measures: Measure[]) {
    snapshot()
    const after = selection().to.measure
    insertMeasuresAfter(song, after, measures)
    anchor = { measure: after + 1, beat: 0 }
    const last = after + measures.length
    cursor = { ...cursor, measure: last, beat: measures[measures.length - 1].beats.length - 1 }
    render()
    status(`Pasted ${plural(measures.length, 'measure')}`)
  }

  /** Write beats over the music from `pos` quarter notes into measure `flat`; select them. */
  function pasteBeatsAt(flat: number, pos: number, beats: Beat[]) {
    snapshot()
    const range = writeBeats(song, flat, pos, beats)
    if (!range) {
      undoStack.pop()
      return status("Those beats don't line up with the barline here — try pasting at another beat")
    }
    anchor = range.from
    cursor = { ...cursor, measure: range.to.measure, beat: range.to.beat }
    render()
    status(`Pasted ${plural(beats.length, 'beat')}`)
  }

  function paste(clip: Clip) {
    if (clip.measures) return insertMeasures(clip.measures)
    // Beats go over the music starting at the cursor (the start of the selection, if any).
    const { from } = selection()
    pasteBeatsAt(from.measure, beatStart(measureAt(song, from.measure)!.measure, from.beat), clip.beats!)
  }

  /** Ctrl+D: copy the selection straight after itself. */
  function duplicate() {
    const clip = copySelection()
    if (clip.measures) return insertMeasures(clip.measures)
    const { to } = selection()
    const measure = measureAt(song, to.measure)!.measure
    pasteBeatsAt(to.measure, beatStart(measure, to.beat) + beatLength(measure.beats[to.beat]), clip.beats!)
  }

  const inField = (e: Event) => e.target instanceof Element && e.target.closest('input, textarea, select')

  // The browser's copy/cut/paste events give clipboard access without a
  // permission prompt, and the data survives reloads and works across tabs.
  document.addEventListener('copy', (e) => {
    if (inField(e) || !e.clipboardData) return
    e.preventDefault()
    const clip = copySelection()
    e.clipboardData.setData('text/plain', JSON.stringify(clip))
    status(`Copied ${clip.measures ? plural(clip.measures.length, 'measure') : plural(clip.beats!.length, 'beat')}`)
  })

  document.addEventListener('cut', (e) => {
    if (inField(e) || !e.clipboardData) return
    e.preventDefault()
    const clip = copySelection()
    e.clipboardData.setData('text/plain', JSON.stringify(clip))
    // Cutting whole measures removes them; cutting beats leaves rests so measures stay full.
    if (clip.measures) deleteMeasure()
    else clearSelection()
  })

  document.addEventListener('paste', (e) => {
    if (inField(e) || !e.clipboardData) return
    e.preventDefault()
    let clip: Clip
    try {
      clip = JSON.parse(e.clipboardData.getData('text/plain'))
    } catch {
      return status('Nothing to paste: copy some beats or measures first')
    }
    const ok = clip?.type === CLIP_TYPE &&
      (clip.measures ? isMeasureList(clip.measures) : isBeatList(clip.beats))
    if (!ok) return status('Nothing to paste: copy some beats or measures first')
    paste(clip)
  })

  function addSection() {
    snapshot()
    const ref = current()
    song.sections.splice(ref.sectionIndex + 1, 0, {
      name: `Section ${song.sections.length + 1}`,
      measures: [emptyMeasure(song)],
    })
    // First measure of the new section:
    anchor = null
    cursor = {
      ...cursor,
      measure: cursor.measure - ref.measureIndex + ref.section.measures.length,
      beat: 0,
    }
    render()
    inputs.sectionName.focus()
    inputs.sectionName.select()
  }

  // --- Keyboard on the score -------------------------------------------------

  document.addEventListener('keydown', (e) => {
    // Typing in a toolbar field, or anything while a dialog is open, is not a score command.
    if (e.target instanceof Element && e.target.closest('input, textarea, select')) return
    if (document.querySelector('dialog[open]')) return
    const ctrl = e.ctrlKey || e.metaKey
    if (e.key === ' ' && !ctrl) {
      e.preventDefault()
      return togglePlay()
    }
    // Moving or editing stops playback (modifier keys on their own don't).
    if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) stopPlayback()

    if (ctrl && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      return e.shiftKey ? restore(redoStack, undoStack) : restore(undoStack, redoStack)
    }
    if (ctrl && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      return restore(redoStack, undoStack)
    }
    if (ctrl && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      return duplicate()
    }
    // Arrows: Shift selects beats, Ctrl+Shift selects measures, Ctrl jumps a measure.
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const step = e.key === 'ArrowRight' ? 1 : -1
      if (ctrl && e.shiftKey) {
        e.preventDefault()
        return extendByMeasure(step)
      }
      if (ctrl) {
        e.preventDefault()
        return moveTo({ measure: cursor.measure + step, beat: 0 })
      }
      if (e.shiftKey) {
        e.preventDefault()
        return step === 1 ? nextBeat(true) : prevBeat(true)
      }
    }
    if (ctrl && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      return doTranspose(e.key === 'ArrowUp' ? 1 : -1)
    }
    if (e.key === 'Escape') return moveTo({})
    if (ctrl || e.altKey) return

    const key = e.key
    let handled = true
    if (key === 'ArrowRight') nextBeat()
    else if (key === 'ArrowLeft') prevBeat()
    else if (key === 'ArrowUp') moveTo({ str: Math.max(1, cursor.str - 1) })
    else if (key === 'ArrowDown') moveTo({ str: Math.min(6, cursor.str + 1) })
    else if (/^[0-9]$/.test(key)) typeDigit(Number(key))
    else if (key === 'Delete' || key === 'Backspace') {
      if (anchor !== null) return clearSelection()
      snapshot()
      delete currentBeat().tied
      clearFret(currentBeat(), cursor.str)
      render()
    } else if (DURATION_KEYS[key.toLowerCase()]) changeDuration(DURATION_KEYS[key.toLowerCase()])
    else if (key === '.') toggleDot()
    else if (key.toLowerCase() === 'p') technique('legato')
    else if (key === '/') technique('slide')
    else if (key.toLowerCase() === 'b') bend()
    else if (key.toLowerCase() === 'r') technique('release')
    else if (key.toLowerCase() === 'v') technique('vibrato')
    else if (key.toLowerCase() === 'x') muted()
    else if (key.toLowerCase() === 't') tie()
    else if (key.toLowerCase() === 'i') insertShape()
    else if (key.toLowerCase() === 'c') inputs.chord.focus()
    else if (key.toLowerCase() === 'l') inputs.lyric.focus()
    else handled = false
    if (handled) e.preventDefault()
  })

  // --- Mouse ------------------------------------------------------------------

  /** The measure under a mouse event, with the nearest beat and (if on the tab) string. */
  function pointAt(e: MouseEvent) {
    const page = (e.target as Element).closest?.<HTMLDivElement>('.page')
    if (!page) return undefined
    const rect = page.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    const hit = hits.find(
      (h) => h.page === page && px >= h.x && px <= h.x + h.width && py >= h.top && py <= h.bottom,
    )
    if (!hit) return undefined
    const nearest = (values: number[], v: number, from = 0) => {
      let best = from
      for (let i = from; i < values.length; i++) {
        if (Math.abs(values[i] - v) < Math.abs(values[best] - v)) best = i
      }
      return best
    }
    return {
      measure: hit.index,
      beat: nearest(hit.beatXs, px),
      // Only change string when the pointer is on the tab staff.
      str: py >= hit.stringYs[1] - 10 ? nearest(hit.stringYs, py, 1) : undefined,
    }
  }

  /** Beat where the current mouse drag started (null when not dragging). */
  let dragFrom: BeatPos | null = null

  score.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return
    stopPlayback()
    const p = pointAt(e)
    if (!p) return
    e.preventDefault() // no text selection, and keep keyboard focus off any input
    ;(document.activeElement as HTMLElement | null)?.blur()
    // Shift+click extends from the existing selection / cursor; a plain press starts fresh.
    dragFrom = e.shiftKey
      ? (anchor ?? { measure: cursor.measure, beat: cursor.beat })
      : { measure: p.measure, beat: p.beat }
    moveTo({ measure: p.measure, beat: p.beat, str: p.str ?? cursor.str }, e.shiftKey)
  })

  score.addEventListener('dblclick', (e) => {
    const p = pointAt(e)
    if (p) selectMeasure(p.measure)
  })

  document.addEventListener('mousemove', (e) => {
    if (dragFrom === null) return
    if (!(e.buttons & 1)) {
      dragFrom = null // button released outside the window
      return
    }
    // Scroll when dragging near the top (below the toolbar) or bottom of the window.
    const toolbarBottom = document.querySelector('.toolbar')!.getBoundingClientRect().bottom
    if (e.clientY < toolbarBottom + 30) window.scrollBy(0, -20)
    else if (e.clientY > window.innerHeight - 30) window.scrollBy(0, 20)

    const p = pointAt(e)
    // Only start highlighting once the drag reaches another beat, so a click stays a click.
    if (!p || (p.measure === cursor.measure && p.beat === cursor.beat)) return
    anchor = dragFrom
    cursor = { ...cursor, measure: p.measure, beat: p.beat }
    lastDigit = undefined
    drawCursor()
    updatePanel()
  })

  document.addEventListener('mouseup', () => {
    dragFrom = null
  })

  // --- Toolbar --------------------------------------------------------------

  /** Text fields: one undo step per focus, re-render as you type. */
  function bindText(el: HTMLInputElement, apply: (value: string) => void) {
    el.addEventListener('focus', () => snapshot())
    el.addEventListener('input', () => {
      apply(el.value)
      render()
    })
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') el.blur()
    })
  }

  bindText(inputs.title, (v) => (song.title = v))
  bindText(inputs.credits, (v) => (song.credits = v || undefined))
  bindText(inputs.chord, (v) => (currentBeat().chord = v.trim() || undefined))
  bindText(inputs.lyric, (v) => (currentBeat().lyric = v.trim() || undefined))
  bindText(inputs.sectionName, (v) => (current().section.name = v))
  bindText(inputs.sectionTempo, (v) => (current().section.tempo = v || undefined))
  bindText(inputs.ending, (v) => {
    // "1, 2" -> [1, 2]; anything unparseable is ignored; empty removes the ending.
    const passes = [...new Set(v.split(/[\s,]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 99))]
    const m = current().measure
    if (passes.length) m.ending = passes.sort((a, b) => a - b)
    else delete m.ending
  })

  /** Dropdowns: one undo step per change, then hand the keyboard back to the score. */
  function bindSelect(el: HTMLSelectElement, apply: (value: string) => void) {
    el.addEventListener('change', () => {
      snapshot()
      apply(el.value)
      el.blur()
      render()
    })
  }
  bindSelect(selects.dynamic, (v) => {
    if (v) currentBeat().dynamic = v as Dynamic
    else delete currentBeat().dynamic
  })
  bindSelect(selects.marker, (v) => {
    const m = current().measure
    if (v) m.marker = v as Marker
    else delete m.marker
  })
  bindSelect(selects.tuning, (v) => {
    const preset = TUNINGS[Number(v)]
    if (!preset) return
    if (Number(v) === 0) delete song.tuning
    else song.tuning = [...preset.notes]
    status(`Now in ${preset.name} tuning — frets stay put, so the music sounds different`)
  })
  bindSelect(selects.jump, (v) => {
    const m = current().measure
    if (v) m.jump = v as Jump
    else delete m.jump
  })

  bindText(inputs.bpm, (v) => {
    const bpm = Math.round(Number(v))
    if (bpm >= 30 && bpm <= 300) song.bpm = bpm
  })
  bindText(inputs.sectionRepeat, (v) => {
    const n = Math.max(1, Math.min(99, Number(v) || 1))
    current().section.repeat = n > 1 ? n : undefined
  })

  // In the chord/lyric boxes, Space (lyrics) or Tab moves on to the next beat
  // so you can type a whole line of words without touching the mouse.
  // Enter in the chord box on an empty beat also puts the chord's shape there.
  inputs.chord.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && currentBeat().notes.length === 0 && currentBeat().chord && findChord(currentBeat().chord!)) {
      insertShape()
    }
  })

  for (const el of [inputs.chord, inputs.lyric]) {
    el.addEventListener('keydown', (e) => {
      const advance = e.key === 'Tab' || (e.key === ' ' && el === inputs.lyric)
      if (!advance) return
      e.preventDefault()
      if (e.shiftKey) prevBeat()
      else nextBeat()
      snapshot()
      el.value = el === inputs.chord ? currentBeat().chord ?? '' : currentBeat().lyric ?? ''
      el.select()
    })
  }

  document.querySelectorAll<HTMLButtonElement>('#durations button').forEach((b) => {
    b.addEventListener('click', () => changeDuration(b.dataset.dur!))
  })
  $('play').addEventListener('click', togglePlay)
  $('shape').addEventListener('click', insertShape)
  $('transpose-down').addEventListener('click', () => doTranspose(-1))
  $('transpose-up').addEventListener('click', () => doTranspose(1))
  $('loop').addEventListener('click', () => toggleOption('loop'))
  $('metronome').addEventListener('click', () => toggleOption('metronome'))
  $('dot').addEventListener('click', toggleDot)
  $('tie').addEventListener('click', tie)
  document.querySelectorAll<HTMLButtonElement>('#techniques [data-tech]').forEach((b) => {
    b.addEventListener('click', () => technique(b.dataset.tech as Technique))
  })
  $('bend').addEventListener('click', bend)
  $('muted').addEventListener('click', muted)
  $('add-measure').addEventListener('click', addMeasure)
  $('del-measure').addEventListener('click', deleteMeasure)
  $('dup-measure').addEventListener('click', duplicate)
  $('add-section').addEventListener('click', addSection)
  $('undo').addEventListener('click', () => restore(undoStack, redoStack))
  $('redo').addEventListener('click', () => restore(redoStack, undoStack))
  $('print').addEventListener('click', () => window.print())

  $('pdf').addEventListener('click', async () => {
    const button = $<HTMLButtonElement>('pdf')
    button.disabled = true
    button.textContent = 'Making PDF…'
    try {
      flush() // make sure the pages show the latest version
      const pages = [...score.querySelectorAll<HTMLElement>('.page')]
      const pdf = await pagesToPdf(pages, PAGE.width, PAGE.height, song.title)
      download(`${song.title.trim() || 'song'}.pdf`, pdf)
      status(`Saved a ${pages.length}-page PDF`)
    } catch (err) {
      status(`Couldn't make the PDF: ${(err as Error).message}`)
    } finally {
      button.disabled = false
      button.textContent = 'PDF'
    }
  })

  function newSong() {
    const fresh = emptySong()
    openSong(addSong(fresh), fresh)
    inputs.title.focus()
    inputs.title.select()
  }
  $('new').addEventListener('click', newSong)

  // --- Songs dialog ----------------------------------------------------------
  const dialog = $<HTMLDialogElement>('songs-dialog')
  const escapeHtml = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

  function showSongs() {
    const list = $('song-list')
    list.innerHTML = listSongs().map((s) => `
      <li class="${s.id === songId ? 'current' : ''}">
        <span class="song-title">${escapeHtml(s.title || 'Untitled')}</span>
        <span class="song-date">${new Date(s.updated).toLocaleString()}</span>
        <button data-open="${s.id}">${s.id === songId ? 'Open (current)' : 'Open'}</button>
        <button data-dup="${s.id}">Duplicate</button>
        <button data-del="${s.id}">Delete</button>
      </li>`).join('')
    if (!dialog.open) {
      $('dialog-status').textContent = ''
      dialog.showModal()
    }
  }

  $('song-list').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button')
    if (!b) return
    const { open, dup, del } = b.dataset
    if (open) {
      const data = loadSong(open)
      if (data) openSong(open, data)
      dialog.close()
    } else if (dup) {
      // For the open song, copy what's on screen.
      const copy = dup === songId ? structuredClone(song) : loadSong(dup)
      if (!copy) return
      copy.title = `${copy.title || 'Untitled'} (copy)`
      addSong(copy)
      saveSong(songId, song) // keep the open song as the current one
      showSongs()
    } else if (del) {
      const title = listSongs().find((s) => s.id === del)?.title || 'Untitled'
      if (!confirm(`Delete "${title}"? This can't be undone.`)) return
      deleteSong(del)
      if (del === songId) {
        const next = listSongs()[0]
        const data = next && loadSong(next.id)
        if (next && data) openSong(next.id, data)
        else newSong()
      }
      showSongs()
    }
  })
  $('songs').addEventListener('click', showSongs)
  $('dialog-close').addEventListener('click', () => dialog.close())
  $('dialog-new').addEventListener('click', () => {
    dialog.close()
    newSong()
  })

  /** Hand the user a file to save (a Blob as is, anything else as JSON). */
  function download(filename: string, data: unknown) {
    const blob = data instanceof Blob ? data : new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = filename
    a.click()
    URL.revokeObjectURL(a.href)
  }

  $('export').addEventListener('click', () => download(`${song.title.trim() || 'song'}.json`, song))
  $('export-txt').addEventListener('click', () => {
    download(`${song.title.trim() || 'song'}.txt`, new Blob([songToAscii(song)], { type: 'text/plain' }))
  })

  // Paste ASCII tab
  const pasteDialog = $<HTMLDialogElement>('paste-dialog')
  $('paste-tab').addEventListener('click', () => {
    $('paste-status').textContent = ''
    pasteDialog.showModal()
    $<HTMLTextAreaElement>('paste-text').focus()
  })
  $('paste-cancel').addEventListener('click', () => pasteDialog.close())
  $('paste-import').addEventListener('click', () => {
    const imported = asciiToSong($<HTMLTextAreaElement>('paste-text').value)
    if (!imported) {
      $('paste-status').textContent = 'No tab found: it needs six string lines in a row, like e|---0---|'
      return
    }
    pasteDialog.close()
    $<HTMLTextAreaElement>('paste-text').value = ''
    openSong(addSong(imported), imported)
    status(`Imported "${imported.title}"`)
  })

  // Menus close after picking an item, or when clicking elsewhere.
  const menus = [...document.querySelectorAll<HTMLDetailsElement>('details.menu')]
  for (const menu of menus) {
    menu.querySelector('.menu-items')!.addEventListener('click', () => (menu.open = false))
  }
  document.addEventListener('click', (e) => {
    for (const menu of menus) if (!menu.contains(e.target as Node)) menu.open = false
  })

  /** Add a backup's songs to the list and say what happened. */
  function restoreBackup(data: unknown) {
    if (!isBackup(data)) return status("That file isn't a Guitar Tabs Maker backup")
    const r = importAll(data)
    const parts = [`Imported ${r.added} song${r.added === 1 ? '' : 's'}`]
    if (r.skipped) parts.push(`${r.skipped} already in your list`)
    if (r.invalid) parts.push(`${r.invalid} couldn't be read`)
    status(parts.join(' · '))
    showSongs()
  }

  $('export-all').addEventListener('click', () => {
    saveSong(songId, song) // include any change still waiting to be saved
    const backup = exportAll()
    download(`guitar-tabs-${new Date().toISOString().slice(0, 10)}.json`, backup)
    status(`Exported ${backup.songs.length} song${backup.songs.length === 1 ? '' : 's'}`)
  })
  const fileAll = $<HTMLInputElement>('file-all')
  $('import-all').addEventListener('click', () => fileAll.click())
  fileAll.addEventListener('change', async () => {
    const f = fileAll.files?.[0]
    fileAll.value = ''
    if (!f) return
    try {
      restoreBackup(JSON.parse(await f.text()))
    } catch {
      status("Couldn't read that file")
    }
  })

  const file = $<HTMLInputElement>('file')
  $('import').addEventListener('click', () => file.click())
  file.addEventListener('change', async () => {
    const f = file.files?.[0]
    file.value = ''
    if (!f) return
    try {
      const fallback = f.name.replace(/\.[^.]+$/, '')
      let data: unknown
      if (/\.mxl$/i.test(f.name)) data = musicXmlToSong(await mxlToXml(await f.arrayBuffer()), fallback)
      else {
        // Recognise the file by what's in it.
        const content = await f.text()
        const start = content.trimStart()
        if (start.startsWith('{')) data = JSON.parse(content)
        else if (start.startsWith('<')) data = musicXmlToSong(content, fallback)
        else {
          data = asciiToSong(content, fallback)
          if (!data) throw new Error('no tab found in that file (six string lines like e|---|)')
        }
      }
      if (isBackup(data)) return restoreBackup(data) // a whole-library backup
      if (!isSong(data)) throw new Error('not a song file')
      // Imported songs join the list instead of replacing the open one.
      openSong(addSong(data), data)
      status(`Imported "${data.title || 'Untitled'}"`)
    } catch (err) {
      status(`Couldn't import: ${(err as Error).message}`)
    }
  })

  // Buttons shouldn't keep focus, or Space/Enter would re-press them.
  document.querySelectorAll('button').forEach((b) => b.addEventListener('mouseup', () => b.blur()))

  flush()
  return { flush }
}
