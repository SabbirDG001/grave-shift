# Grave Shift

A small first-person zombie shooter that runs in the browser.

You have the night shift at a closed mental hospital, and the old staff never clocked out. Six rooms open off two corridors: ward, day room, records office, treatment room, bathroom and locker room.

- **Rules:** [Blood](https://github.com/anomalyco/blood), compiled to an 18 KB WebAssembly module. The floor plan, waves, zombie pathfinding, collision, bullets and scoring all live in [`sim/lib.blood`](sim/lib.blood).
- **Models:** [Blender](https://www.blender.org). [`tools/build_models.py`](tools/build_models.py) makes the furniture, walls, zombies and pistol, and writes them to `assets/hospital.glb` (1.6 MB).
- **Rendering:** [Three.js](https://threejs.org). [`src/models.js`](src/models.js) builds the hospital from the floor plan and lights it.
- **Sound:** The effects, background noise and music in `assets/sound` (2.6 MB) were generated with [ElevenLabs](https://elevenlabs.io). [`src/audio.js`](src/audio.js) plays them, and synthesises a stand-in for most effects if a file does not load.

## Play locally

The page loads WebAssembly and modules, so it needs a web server:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. `game.wasm` is committed, so you only need Blood if you change the rules.

## Controls

| | Desktop | Touch |
|---|---|---|
| Move | WASD or arrow keys | drag on the left side |
| Aim | mouse | drag on the right side |
| Fire | left button, hold to keep firing | Fire |
| Reload | R | Reload |
| Run | Shift | |
| Sound on or off | M | |
| Pause | Esc | Pause |

The game lowers its drawing quality by itself if your device cannot keep up.

Set the aim speed and the volume of the sounds and music with the sliders on the start and pause screens.

A headshot does almost three times the damage and scores double. Runners arrive in wave 2 and brutes in wave 3. Clearing a wave restores 30 health.

## Report a problem

Press F2 right after something goes wrong, or use **Report a problem** on the pause screen. The game shows the last 6 seconds of mouse readings, camera angles and frame times for you to copy. Nothing is sent automatically.

## Change the rules

Install Blood 0.0.26, Clang 16 or later, and `wasm-ld`. This runs the tests and rebuilds `game.wasm`:

```bash
./build.sh
```

JavaScript allocates the game state and passes it to each call. The renderer then reads positions directly from WebAssembly memory, so if you change a struct in `sim/lib.blood`, change the matching field list in `src/sim.js`.

## Change the hospital

The floor plan is the block of text in `map_row` in `sim/lib.blood`, one letter per square metre. `#` is a wall, `W` a window, `D` a doorway, `*` a lamp, and the other letters are furniture, listed in `furniture` below it. Run `./build.sh` after a change. A test fails if part of the building cannot be reached.

To change the models, edit `tools/build_models.py` and run it with Python 3.13. You do not need the Blender app:

```bash
pip install bpy==5.3.1
```

```bash
python tools/build_models.py
```

## Publish on GitHub Pages

The site is static and served from the root of the repository. In **Settings > Pages**, choose **Deploy from a branch**, then `main` and `/ (root)`.

Three.js is included under its [MIT license](vendor/THREE-LICENSE).
