import './style.css'
import { startEditor } from './editor'

const app = document.querySelector<HTMLDivElement>('#app')!

// VexFlow loads its music font asynchronously; wait so glyphs measure and render correctly.
document.fonts.ready
  .then(() => startEditor(app))
  .catch((err: unknown) => {
    // Show errors on the page instead of a silent blank screen.
    app.innerHTML = `<pre class="error">${String(err instanceof Error ? err.stack : err)}</pre>`
    console.error(err)
  })
