# Random Image Fetcher

Fetch random photos, sort them into collections, and throw a small rave while you do it.

**Live:** https://chickensplash.github.io/JavaScript-Image-Array/

There is no backend, no build step for the JavaScript and no dependencies at runtime. Everything
you save lives in your browser's `localStorage`. The music and the lights are generated live in
the browser, so the whole site is a few hundred kilobytes of static files.

## What it does

- **Drop an image.** Pick a size (or a preset), optionally greyscale or blur it, and press the big
  button or `Space`. Photos come from [Lorem Picsum](https://picsum.photos).
- **History.** Every photo you fetch goes on a reel you can step through with the arrow keys.
  It survives a reload.
- **Collections by email.** Add an email address, then save photos to it with the heart. Because
  nothing is sent anywhere, "Email it" opens your own mail client with the links ready to send to
  that address. Collections can also be exported to a JSON file and imported again.
- **Three intensities.** Chill, Party and Rave. Chill calms everything down, and it is the default
  for anyone whose system asks for reduced motion.

## The show

| Part | How it works |
| --- | --- |
| Backdrop | One WebGL fragment shader: drifting smoke, two fans of lasers, mirror-ball spots, glitter, a beat ring and an LED strip along the floor. Falls back to CSS gradients without WebGL. |
| Soundtrack | A techno groovebox built from raw Web Audio nodes. Kick, hats, clap, bass, pad and an acid lead are all synthesised, so there are no audio files. Off until you press **Sound**. |
| A melody per photo | The lead line is generated from the photo's id, so every photo has its own tune and going back to a photo brings its tune back. |
| Colours per photo | Each image is sampled for its three strongest hues, and the whole interface, the lasers and the sparkles retune to match. |
| The drop | Pressing the button cuts the kick and starts a riser. The image is held until the next beat, then lands with a sub boom, a crash, a shockwave and a burst of sparkles, as strips with the red, green and blue plates out of register. |
| Mirror ball | Drawn tile by tile on a 2D canvas and lit by three lamps in the current palette. |
| Sparkles | A pooled particle system for the cursor trail, clicks, beat glitter and confetti when you save. |

The lights pulse at 128 beats per minute (about two per second) as soft glows. There is no strobe.

## Shortcuts

| Key | Action |
| --- | --- |
| `Space` | Drop a new image |
| `←` `→` | Step through history |
| `S` | Save to, or remove from, the active collection |
| `D` | Download the current image |
| `F` | View the current image large |
| `M` | Sound on or off |
| `1` `2` `3` | Chill, Party, Rave |
| `?` | Show the shortcuts |

## Running it locally

The JavaScript uses ES modules, which browsers will not load from `file://`. Serve the folder
instead:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

The compiled stylesheet is committed, so that is all you need. To change the styles, edit the
files in `scss/` and rebuild:

```sh
npm install
npm run build     # or: npm run watch
```

## How the code is organised

```
index.html
css/style.css          compiled from scss/, committed so the site needs no build
js/
  main.js              wires everything together and choreographs the drop
  boot-check.js        shows a helpful message if the modules fail to load
  core/
    bus.js             tiny publish/subscribe hub
    store.js           all state, validation and localStorage persistence
    util.js            maths, colour, DOM and download helpers
  api/
    picsum.js          Picsum client: timeouts, retries, typed errors
  audio/
    engine.js          the synthesiser and sequencer
  fx/
    clock.js           the one animation loop and the beat clock
    shader.js          WebGL backdrop
    particles.js       sparkles, confetti, shockwave rings
    discoball.js       the mirror ball
    palette.js         colour extraction from each image
  ui/
    stage.js           the framed image, its transitions and 3D tilt
    controls.js        size, effects, the big button, sound and intensity
    history.js         the reel of previous images
    collections.js     email collections, export, import
    caption.js         what is on stage and what you can do with it
    lightbox.js        full-size viewer
    shortcuts.js       keyboard shortcuts
    toast.js           notifications
scss/
  utilities/           breakpoints, the neon() colour function, mixins
  base/                fonts, tokens, reset, keyframes
  modules/             buttons, panels, forms, chips, toasts, dialogs
  layout/              header, stage, deck, reel, collection
```

Modules talk through the event bus rather than importing each other. The store announces a
change, and whichever parts of the interface care repaint themselves from the store. That is why a
keyboard shortcut and a click can never disagree.

## Built to survive

- Every network request has a timeout and retries with backoff. Failures become plain sentences
  and a retry button, never a blank page.
- If Picsum's catalogue endpoint is down, a second strategy (its redirecting "random" endpoint)
  takes over.
- The next image is downloaded in the background, so most drops are instant. This is skipped on
  data-saver connections and for very large sizes.
- Nothing read from `localStorage` or from an imported file is trusted. It is all validated and
  rebuilt first, and text only ever reaches the page through `textContent`, so a hand-edited file
  cannot inject markup.
- A Content Security Policy limits the page to its own files and Picsum.
- If storage is blocked, the app keeps working in memory and says so once.
- The backdrop lowers its resolution if the frame rate drops, and switches off the frosted-glass
  blur as a last resort.
- Animation and audio pause while the tab is hidden.

## Credits

- Photos: [Lorem Picsum](https://picsum.photos), which serves images from Unsplash photographers.
- Fonts: [Monoton](https://fonts.google.com/specimen/Monoton) and
  [Chakra Petch](https://fonts.google.com/specimen/Chakra+Petch), self-hosted under the SIL Open
  Font Licence (see `fonts/`).
