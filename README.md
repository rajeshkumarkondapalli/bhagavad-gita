# Utsav Day, Send Invite and Celebrate..!

A static website that works out the date and place in the browser, then shows:

- the day’s festivals, with a tab for each religion (Hindu, Christian, Sikh, Muslim, Buddhist, Jain, Jewish, Parsi)
- worship steps, a poem and a story for each one
- the Vedic panchang and the good and bad times for that place
- a calendar of festivals for any month

It has three tabs along the bottom. The site opens on the first, **Home**, which plans parties (invitations, guests, RSVPs, stops, updates and photo links) and lists today’s and the next festivals below them. **Calendar** holds everything above: the chosen day first, then the month. **Invitations**, the last, has every party the person created or was invited to, past ones too, and opens a pasted invite link.

All of it reads in English, Telugu, Tamil, Kannada and Hindi. The language button is at the top right.

The pages need no build step. The calendar needs no API key or account. The place used for the timings comes from the browser’s location if allowed, else from its time zone, or from the city search. It never leaves the browser. Each page visit is recorded separately, as described under “Visit history”.

## Run it

```
npm install   # once
npm start     # then open http://localhost:8080
npm test      # Node 20 or later
```

The site is published on Vercel. Any static host can serve the calendar, but parties, sign-in and the visit history need Vercel. On your computer, parties are kept in `.data/party.json`. Browsers give the visitor’s location only over HTTPS.

## Visit history

Each time a page opens, `js/visit.js` calls `api/visit.js`, a Vercel function that adds a row to the `utsavday_visits` table in Neon. It makes the table on the first visit.

| Column | What it holds |
| --- | --- |
| `visited_at` | Date and time, with time zone |
| `url` | The full page address. For parties, without the part after `#`, which can hold a guest’s key |
| `city`, `region`, `country` | Approximate place, worked out by Vercel from the network address. Country and region are ISO codes, such as `IN` and `TG` |
| `latitude`, `longitude` | Approximate position of that place |

The network address, the browser’s own location and any visitor id are not kept. Nothing on the site shows or returns this data. Visits made offline and visits to preview deployments are not recorded.

The function needs `DATABASE_URL`, which Vercel sets when the Neon database is connected to the project. Without it the site still works, and the function logs an error.

## Parties on the Home and Invitations tabs

It comes from the separate `party-buddy` repository, with its Flutter app rewritten as part of this site.

- **Organizers** sign in with Google, then create a party, add guests, send updates and emergency alerts, and can delete the party.
- **Guests** never need an account. Each gets a private link (`/#/p/<id>?k=<key>`), or uses the public link if the organizer leaves it on. They see head counts, never who else is invited. A guest who signs in anyway finds the invitations they opened under “You’re invited”, on any device.
- **Accounts are kept apart.** Only the account that created a party can change it, delete it or see its guests; the server checks this on every request. What the browser remembers is kept for each account, so signing out hides it from the next person.
- Updates and alerts arrive by checking every 15 seconds, so they only reach people who have the party open.

`vercel.json` sends `/api/auth`, `/api/me` and `/api/parties` to `api/party.js`. Parties and sign-ins are kept in the `utsavday_party_store` table in the same Neon database as the visits, made on first use. If `KV_REST_API_URL` and `KV_REST_API_TOKEN` are set, Upstash Redis is used instead. Use the same values as the `party-buddy` site to share its parties.

### Turn on Google sign-in

Until this is done, the sign-in button says that it is not set up yet, and no one can create a party.

1. In [Google Cloud Console](https://console.cloud.google.com), set up the OAuth consent screen (External), then publish it or add your test users.
2. Under Credentials, create an OAuth client ID of type *Web application* with the redirect URI `https://www.utsavday.com/api/auth/callback/google`. It must match exactly.
3. In Vercel, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `APP_URL=https://www.utsavday.com`, then redeploy.

Google only returns to that address, so sign-in does not work on preview deployments. To try it on your computer, add `http://localhost:8080/api/auth/callback/google` as another redirect URI and set the first two variables before `npm start`.

## Install it as an app

The site is a web app. On a phone or computer, use “Install app” on the Calendar page, or “Add to Home Screen” in Safari’s Share menu. It then opens full screen and works offline. This needs HTTPS (or localhost).

A new file must also be listed in `sw.js`, which keeps the offline copy. A test checks this.

## Languages

English is the default, and the choice is remembered on the device. A link can set it too: `/?lang=te`.

The English text is the key. `js/lang/te.js`, `ta.js`, `kn.js` and `hi.js` hold the words, panchang terms, dates, city names and verses. Beside each one, the `-festivals.js` file holds the worship, poems and stories, and the `-party.js` file holds the words for the Home and Invitations tabs. A phrase with no translation shows in English, and a test lists what is missing.

After changing any English text, change it in these files too, then run `npm run pages`. To add a language, add its three files, then list them in `js/lang/index.js` and `sw.js`.

## Search engines

`npm run pages` writes a plain HTML page for each festival into `festivals/`, and into `te/`, `ta/`, `kn/` and `hi/` for the other languages, with `sitemap.xml` and `robots.txt`. Run it after changing `js/content/` or the festival rules.

It also writes `party-invitations/` in each language, which describes the invitations. Its words are in `scripts/party-text.mjs`; change them when the features change. Parties themselves are private: their addresses come after a `#`, which search engines leave out, they are never in the sitemap, and `vercel.json` marks everything under `/api/` as not for search.

A test fails if the pages are out of date.

The web address and the years shown are at the top of `scripts/build-pages.mjs`. If the site moves to another domain, change `SITE` there and run it again. It also updates `index.html`.

## Where things are

| File | What it does |
| --- | --- |
| `js/panchang.js` | Sunrise, tithi, nakshatra, yoga, karana, months, muhurtas, choghadiya and hora |
| `js/festivals.js` | The rule that places each festival on a date |
| `js/content/` | The worship steps, poems, stories and verses |
| `js/lang/` | The translations |
| `js/art.js` | The illustrations |
| `js/app.js` | The calendar pages, and the tabs along the bottom |
| `js/party.js` | The Home and Invitations tabs, and the party pages |
| `js/account.js` | Google sign-in, shared by every tab |
| `api/party.js`, `server/` | The party and sign-in API, its storage, and the server for `npm start` |
| `js/visit.js`, `api/visit.js` | The visit history |
| `sw.js`, `manifest.webmanifest` | Offline copy and app details |
| `data/cities.json` | Cities for the search |

To add a festival, add a rule in `js/festivals.js` and an entry with the same id in `js/content/`.

## Accuracy

Longitudes use the Lahiri ayanamsa. The tests compare Hindu dates for 2026 and 2027 with published New Delhi calendars, and one day’s panchang to the minute. Communities differ, so a festival can fall a day either side. Muslim dates follow the Umm al-Qura calendar, a day later in South Asia, and depend on the sighting of the moon.

## Credits

[Astronomy Engine](https://github.com/cosinekitty/astronomy) by Don Cross (MIT) is in `js/vendor/`. City data comes from [city-timezones](https://www.npmjs.com/package/city-timezones) (MIT), which draws on SimpleMaps, with some Indian towns added.
