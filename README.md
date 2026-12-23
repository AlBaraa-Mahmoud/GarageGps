# GarageGPS

Find the nearest garages and car services around you, on a map and in a list sorted by distance.
A mobile-first web app that works in any phone browser and can be added to the home screen like an app.

**Live:** https://albaraa-mahmoud.github.io/GarageGps/

## What it does

- **Your location or a search.** Tap *Use my location*, or search for any city, area or street.
- **Seven kinds of places:** repair shops, tyres, car parts, car wash, fuel stations, EV charging and parking garages, with a filter chip for each.
- **Map and list together.** Places within 2, 5, 10 or 20 km, closest first, with distance and an *Open now* badge when the hours are listed.
- **Place details:** the services the place lists (oil change, brakes, tyres, diagnostics…), fuel types, EV sockets, opening hours for the week, address, phone, website and parking facts.
- **Directions inside the app:** the driving route drawn on the map from your location, with time, distance, arrival time and turn-by-turn steps in English or Arabic. Google Maps stays available as a fallback link.
- **One-tap actions:** call, website and share.
- **Search this area** after you move the map.
- **Shareable links:** the address bar keeps the area and the open place, so a shared link opens the same place.
- **English and Arabic** with full right-to-left layout, plus light and dark themes that follow the phone.
- **Installable** (web app manifest + service worker for the app shell).

## Real data only

Every place comes live from [OpenStreetMap](https://www.openstreetmap.org/) through the Overpass API.
The app never invents places, services or opening hours: if the map doesn't list a service or hours, the app says so.
Opening hours it can't read are shown as written instead of guessing *open* or *closed*.

| Need | Service | Key needed |
| --- | --- | --- |
| Places | [Overpass API](https://overpass-api.de/) (with three fallback servers and a retry) | No |
| City / area search | [Nominatim](https://nominatim.org/) | No |
| Driving directions | [OSRM](https://project-osrm.org/) on the FOSSGIS server, with the OSRM demo server as fallback | No |
| Map | [Leaflet](https://leafletjs.com/) 1.9.4 (bundled in `vendor/`) | No |
| Map tiles | [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/) | No |

## Run it locally

It's a static site with no build step.

```bash
git clone https://github.com/AlBaraa-Mahmoud/GarageGps.git
cd GarageGps
python3 -m http.server 5173   # or: npm start
```

Open http://localhost:5173. Browsers only share your location on `https://` or `localhost`.

To see the app at phone widths (360, 390, 414 px), open `dev/phones.html` on the live site or locally.

Run the tests (Node 18+):

```bash
npm test
```

## Project layout

```
index.html              App shell
assets/css/app.css      Mobile-first styles, RTL and dark mode
assets/js/app.js        Map, list, bottom sheet, details, search, URL state
assets/js/data.js       Categories, Overpass/Nominatim calls, tag → services
assets/js/hours.js      Small opening_hours parser (open now / weekly table)
assets/js/i18n.js       English and Arabic strings
assets/js/route.js      Routing and turn-by-turn text
assets/js/icons.js      Line icons
sw.js                   Service worker for the app shell
dev/phones.html         Phone-width preview (360/390/414)
tests/                  Node tests for hours and data helpers
```

## Deploy

GitHub Pages serves the `gh-pages` branch, which mirrors `master` (`.nojekyll` is included). To deploy: run `scripts/bump-version.sh <next number>` so phones fetch the new files, commit, then `git push origin master:gh-pages`.

## Credits

Map data © OpenStreetMap contributors (ODbL). Icons adapted from Lucide (ISC).
Listings can be incomplete, so call ahead before you go.
