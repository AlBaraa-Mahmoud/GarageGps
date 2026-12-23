<div align="center">

<a href="https://albaraa-mahmoud.github.io/GarageGps/"><img src="docs/banner.png" alt="GarageGPS: find the nearest garage, fast" width="100%"></a>

# GarageGPS

**Find the nearest garage, fast.** · **اعرف أقرب جراج ليك بسرعة**

Repair shops, tyres, car parts, car wash, fuel, EV charging and parking on one map, with driving directions inside the app.
Free, no sign-up, in English and Arabic.

### [▶ Try it now](https://albaraa-mahmoud.github.io/GarageGps/) · [جرّبه بالعربي](https://albaraa-mahmoud.github.io/GarageGps/?lang=ar)

![Works on any phone](https://img.shields.io/badge/works%20on-any%20phone%20browser-ff5e1a)
![English and Arabic](https://img.shields.io/badge/language-English%20%7C%20%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-16181d)
![Data](https://img.shields.io/badge/data-OpenStreetMap-7ebc6f)
![No build step](https://img.shields.io/badge/build-none%2C%20vanilla%20JS-2b8cff)

</div>

## Screenshots

<p align="center">
  <img src="docs/screen-list.png" alt="Nearby places in Arabic, on the map and in a list sorted by distance" width="31%">
  <img src="docs/screen-place.png" alt="A place's details with a Directions button" width="31%">
  <img src="docs/screen-route.png" alt="Driving route drawn on the map with time, distance and turn-by-turn steps" width="31%">
</p>

## What it does

- **Your location or a search.** Tap *Use my location*, or search for any city, area or street.
- **Seven kinds of places:** repair shops, tyres, car parts, car wash, fuel stations, EV charging and parking, with a filter chip for each.
- **Map and list together.** Places within 2, 5, 10 or 20 km, closest first, with distance and an *Open now* badge when the hours are listed.
- **Place details:** the services the place lists (oil change, brakes, tyres, diagnostics…), fuel types, EV sockets, opening hours for the week, address, phone, website and parking facts.
- **Directions inside the app:** the driving route drawn on the map, with time, distance, arrival time and turn-by-turn steps in English or Arabic. Tap a step to zoom to it. Google Maps stays available as a fallback link.
- **Places with no name** show their type and the nearest street (for example *Fuel station · near Gamal Selim Street*) instead of a blank, and are listed after named places.
- **One-tap actions:** call, website and share.
- **Search this area** after you move the map.
- **Shareable links:** the address bar keeps the area and the open place, so a shared link opens the same place. Add `?lang=ar` or `?lang=en` to choose the language.
- **English and Arabic** with a full right-to-left layout, plus light and dark themes that follow the phone.
- **Installable** on the home screen (web app manifest and service worker).

## Real data only

Every place comes live from [OpenStreetMap](https://www.openstreetmap.org/) through the Overpass API.
The app never invents places, services or opening hours: if the map doesn't list a service or hours, the app says so.
Opening hours it can't read are shown as written instead of guessing *open* or *closed*.

| Need | Service | Key needed |
| --- | --- | --- |
| Places | [Overpass API](https://overpass-api.de/), with three fallback servers and a retry | No |
| City and area search | [Nominatim](https://nominatim.org/) | No |
| Driving directions | [OSRM](https://project-osrm.org/) on the [FOSSGIS](https://routing.openstreetmap.de/) server, with the OSRM demo server as fallback | No |
| Map | [Leaflet](https://leafletjs.com/) 1.9.4, bundled in `vendor/` | No |
| Map tiles | [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/) | No |

These are free community servers. When they're busy the app says so and offers *Try again*.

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
index.html              App shell, search and link-preview tags
assets/css/app.css      Mobile-first styles, RTL and dark mode
assets/js/app.js        Map, list, bottom sheet, details, directions, search, URL state
assets/js/data.js       Categories, Overpass/Nominatim calls, tag → services
assets/js/route.js      Routing and turn-by-turn text
assets/js/hours.js      Small opening_hours parser (open now / weekly table)
assets/js/i18n.js       English and Arabic strings
assets/js/icons.js      Line icons
sw.js                   Service worker for the app shell
og-image.jpg            Link preview image (1200 × 630)
docs/                   README banner and screenshots
dev/phones.html         Phone-width preview (360/390/414)
dev/og-card.html        Source page for the preview image (open at 1200 × 630)
tests/                  Node tests for hours, data and routing helpers
```

## Deploy

GitHub Pages serves the `gh-pages` branch, which mirrors `master` (`.nojekyll` is included). To deploy: run `scripts/bump-version.sh <next number>` so phones fetch the new files, commit, then `git push origin master:gh-pages`.

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). Routing by [OSRM](https://project-osrm.org/) on servers run by [FOSSGIS e.V.](https://www.fossgis.de/) Map display by [Leaflet](https://leafletjs.com/). Icons adapted from [Lucide](https://lucide.dev/) (ISC).

Listings can be incomplete, so call ahead before you go.

Made by [Albaraa Mahmoud](https://github.com/AlBaraa-Mahmoud).
