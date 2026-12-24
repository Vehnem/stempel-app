<img src="assets/icon.svg" width="64" height="64" alt="">

# Stempel-App

Installable web app for finding hiking stamp points in Thuringia and collecting them by GPS.
Private project, not affiliated with Touringen.

**Open the app:** <https://vehnem.github.io/stempel-app/>

- **Karte:** all stamp points with your own position
- **Liste:** search, filter by open or collected, nearest first
- **Heft:** a booklet that fills with dated stamps
- Works offline after the first visit. The map background is available offline only where you have looked at it before.
- Collected stamps stay on the device, with a backup file for moving to another one.

## Run

There is no build step and nothing to install:

```sh
python3 -m http.server 8000 -d public
```

Open <http://localhost:8000>. Browsers allow GPS and offline mode only over HTTPS or on `localhost`, so
on a phone use the published address above.

## Change

After any change in `public/`, run `python3 tools/build_sw.py`. Installed apps only update when it has run.
The service worker is off on `localhost`; add `?sw` to the address to test offline mode.

To publish, commit and run `tools/publish.sh`. It pushes `public/` to the `gh-pages` branch, which GitHub Pages serves.

| What | Where |
| --- | --- |
| Check-in rules (100 m radius, GPS precision) | `public/core.js` |
| Screens and map | `public/app.js`, `public/style.css` |
| Offline behaviour | `public/sw.js` |
| Refresh stamp points from OpenStreetMap | `python3 tools/update_stamps.py` |
| Tests (needs Node 20 or newer) | `node --test tests/core.test.mjs` |

## Data and licences

Stamp points: © OpenStreetMap contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Map tiles come from openstreetmap.org, whose
[usage policy](https://operations.osmfoundation.org/policies/tiles/) forbids bulk downloads and suits small audiences only.
Leaflet (BSD-2-Clause) and Barlow Condensed (OFL 1.1) are included in `public/vendor/`.
