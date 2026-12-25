# Today’s festivals and panchang

A static website that works out the date and place in the browser, then shows:

- the day’s festivals, with a tab for each religion (Hindu, Christian, Sikh, Muslim, Buddhist, Jain, Jewish, Parsi)
- worship steps, a poem and a story for each one
- the Vedic panchang and the good and bad times for that place
- a calendar of festivals for any month

All of it reads in English, Telugu, Tamil, Kannada and Hindi. The language button is at the top right.

There is no server, build step, API key or tracking. The place comes from the browser’s location if allowed, else from its time zone, or from the city search. It never leaves the browser.

## Run it

```
npm start     # then open http://localhost:8080
npm test      # Node 20 or later, nothing to install
```

To publish it, serve this folder from any static host. Browsers give the visitor’s location only over HTTPS.

## Install it as an app

The site is a web app. On a phone or computer, use “Install app” on the Today page, or “Add to Home Screen” in Safari’s Share menu. It then opens full screen and works offline. This needs HTTPS (or localhost).

A new file must also be listed in `sw.js`, which keeps the offline copy. A test checks this.

## Languages

English is the default, and the choice is remembered on the device. A link can set it too: `/?lang=te`.

The English text is the key. `js/lang/te.js`, `ta.js`, `kn.js` and `hi.js` hold the words, panchang terms, dates, city names and verses, and the `-festivals.js` file beside each one holds the worship, poems and stories. A phrase with no translation shows in English, and a test lists what is missing.

After changing any English text, change it in these files too, then run `npm run pages`. To add a language, add its two files, then list them in `js/lang/index.js` and `sw.js`.

## Search engines

`npm run pages` writes a plain HTML page for each festival into `festivals/`, and into `te/`, `ta/`, `kn/` and `hi/` for the other languages, with `sitemap.xml` and `robots.txt`. Run it after changing `js/content/` or the festival rules. A test fails if the pages are out of date.

The web address and the years shown are at the top of `scripts/build-pages.mjs`. If the site moves to another domain, change `SITE` there and run it again. It also updates `index.html`.

## Where things are

| File | What it does |
| --- | --- |
| `js/panchang.js` | Sunrise, tithi, nakshatra, yoga, karana, months, muhurtas, choghadiya and hora |
| `js/festivals.js` | The rule that places each festival on a date |
| `js/content/` | The worship steps, poems, stories and verses |
| `js/lang/` | The translations |
| `js/art.js` | The illustrations |
| `js/app.js` | The pages |
| `sw.js`, `manifest.webmanifest` | Offline copy and app details |
| `data/cities.json` | Cities for the search |

To add a festival, add a rule in `js/festivals.js` and an entry with the same id in `js/content/`.

## Accuracy

Longitudes use the Lahiri ayanamsa. The tests compare Hindu dates for 2026 and 2027 with published New Delhi calendars, and one day’s panchang to the minute. Communities differ, so a festival can fall a day either side. Muslim dates follow the Umm al-Qura calendar, a day later in South Asia, and depend on the sighting of the moon.

## Credits

[Astronomy Engine](https://github.com/cosinekitty/astronomy) by Don Cross (MIT) is in `js/vendor/`. City data comes from [city-timezones](https://www.npmjs.com/package/city-timezones) (MIT), which draws on SimpleMaps, with some Indian towns added.
