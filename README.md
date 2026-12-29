# Airbnb — Sort by Price (Firefox)

[Українською](README.uk.md)

Airbnb won't sort search results by price. This extension walks every page of your
search — keeping the filters you set, since they live in the URL — collects the
listings, and shows them in one list ordered by price.

A Firefox equivalent of the Chrome-only "Airbnb Sort by Price" extensions. Works in
Waterfox too, from the same package.

**[Install from addons.mozilla.org](https://addons.mozilla.org/addon/airbnb-sort-by-price/)**

## Using it

1. Search on Airbnb as usual: city, dates, guests, filters, map zoom.
2. Press **Sort by price**, to the right of the Airbnb logo. On narrow windows
   the button moves to the bottom-left corner; on a phone it sits above Airbnb's
   bottom menu.

   The toolbar button does the same: it opens a popup with **Sort by price** and
   **Results**, shows progress and **Stop** while a crawl is running, and says
   plainly why nothing can happen on a page the extension doesn't handle.
3. The extension collects every page of the search (~300 stays) **without moving
   your tab**. The button turns into a progress bar; clicking it stops the run and
   shows what was collected so far.
4. The list opens. Switch between **Total price / Per night / Rating**, flip the
   sort direction, or export to **CSV**. For stays of 28 nights or more the first mode
   is called **Per month**.
5. To compare similar options, tick 2 to 4 of them and press **Compare**.

## Searching without exact dates

Search with no dates, with "±3 days" or with flexible dates ("a weekend in February")
and Airbnb picks a period for every listing and prices it for that period. In such a
search the listing's own dates appear under its price, and the link opens it for those
dates — the total there matches the list. When stays differ in length, the number of
nights is shown per row instead of in the header. The dates are also in the comparison
and in the CSV (`check_in`, `check_out`).

With exact dates every row would repeat what you typed, so the list leaves them out.

## Comparing stays

For the ticked stays the extension fetches their `/rooms/` pages and lays them
side by side:

* **price** for the whole stay and per night, plus **rating** — the best value in
  each row is highlighted;
* **host**: name, Superhost and Verified badges, their rating and review count,
  years on Airbnb, response speed. A private host and a management company with
  forty thousand reviews are told apart at a glance;
* **amenities** — by default only the ones that differ.

Amenities carry three distinct states, which must not be conflated:

| | |
|---|---|
| ✓ | present |
| ✗ | Airbnb **explicitly** marks it absent (struck through on the listing page) |
| — | not mentioned in the list at all |

Rows are ordered by significance rather than alphabetically: first whatever
Airbnb struck out, then whatever most of the stays have. Sorted any other way,
"Dove body soap" and "Inna shampoo" float to the top while the kitchen and the
washer sink to row twenty.

The cap is 4 stays at once — more will not fit the table and annoys Airbnb with
requests. Fetched pages are cached for the life of the tab.

Links open in a new tab carrying the dates the price is for and the same guest count.
The collected list stays in the tab's memory — the **Results** button reopens it without
walking the pages again.

## Interface language

The UI follows your Firefox language: English by default, Ukrainian when Firefox
runs in Ukrainian. Nothing to configure. Adding a language means dropping a
`_locales/<code>/messages.json` next to the existing ones. Messages that carry a number
come in four forms there — `_one`, `_few`, `_many`, `_other`; `plural()` picks the one
that fits.

This is separate from the language of the Airbnb page itself. Price parsing reads
whatever locale Airbnb is rendered in, and understands `за 5 ночей`,
`for 5 nights`, `por 7 noites`, `za 3 noce`, `für 6 Nächte` and friends at the
same time.

## Total price vs. per night

Airbnb prints `€178 for 5 nights` on the card — that is the price for the whole
stay, not per night. The tell is a **digit in front of the word "night"**;
without one (`per night`, `за ніч`) the price is nightly. The extension pulls out
the night count and derives the other figure, so both modes show real numbers.

With fixed dates the two modes produce the same order — every listing is priced
for the same number of nights, so dividing by it changes nothing. What differs is
the figures shown, not the ranking. Without exact dates a stay may be 3, 4 or 5 nights
long; then the orders differ, and the lowest total may simply be a shorter trip.

### Long stays: monthly prices

From 28 nights on, most Airbnb sites show a monthly price instead of the total. The list
labels it "per month" and works out the nightly price from the total for the whole stay,
so it can be compared with short trips.

Getting that total takes knowing how many months Airbnb divided the stay into, and it is
not "nights ÷ 30". The rule in `monthsIn()` was derived by measurement: exactly N calendar
months count as N; less than a month counts as 1; anything else is the nights divided by
the average length of the months touched (29.5 days for February and March). It matched
all 60 periods checked, and 68 full totals from airbnb.com.au, which shows no monthly
prices.

In the CSV, `total` is always the total for the whole stay, and `monthly` is the monthly
price when that is what Airbnb showed.

## Installing

The easy way is [the AMO page](https://addons.mozilla.org/addon/airbnb-sort-by-price/): the extension is signed there and updates by itself.
Everything below is for your own builds.

### Temporarily (gone when Firefox restarts)

`about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → pick
`airbnb-price-sort.xpi`. Airbnb tabs that are already open need no reload: Firefox
connects the script to them itself.

Built on Manifest V2. In Firefox MV3 host permissions are not granted at install
time and content scripts silently never run until the user grants access by hand.

### Permanently

Release Firefox installs signed extensions only. Signing is free and does not
require a public listing:

* **Web:** [addons.mozilla.org/developers](https://addons.mozilla.org/developers/)
  → Submit a New Add-on → **On your own** (unlisted) → upload the `.xpi`. The
  signed file comes back within a day; install it via `about:addons` → gear icon
  → **Install Add-on From File**.
* **CLI:** `web-ext sign --channel=unlisted --api-key=… --api-secret=…`
  (keys from the AMO developer hub). The signed build lands in
  `web-ext-artifacts/`.

The add-on ID in `src/manifest.json` is a bare GUID, carrying no domain or author
information. It is fixed permanently once AMO signs the first submission —
Firefox treats a different ID as a different extension.

Bump `version` in `src/manifest.json` before every resubmission — AMO rejects a
repeat of a version it has already signed. Source code does not need to be
submitted separately: nothing here is minified or bundled.

Unsigned installs work in Developer Edition, Nightly and ESR after setting
`xpinstall.signatures.required` to `false` in `about:config`.

### Waterfox

No separate build is needed: Waterfox is based on Firefox, installs the extension from AMO
the same way and gets the same updates. It does not require signed extensions, so the
`.xpi` can also be installed permanently straight from disk: `about:addons` → gear icon →
**Install Add-on From File…**

Checked in Waterfox 6.7.10 on desktop.

### Firefox for Android

Supported from Firefox for Android 120, declared by `gecko_android` in the
manifest. Install it from AMO the same way. The toolbar button lives in the
**⋮** menu rather than on a toolbar; the results list collapses to a single
column below 560px, and tap targets grow on touch screens.

One caveat: a crawl is around 30 requests of roughly 110 KB each. The tab is
never reloaded, but it is still noticeable on mobile data, and **Stop** ends it
at any point with whatever has been collected.

### Building

Sources live in `src/`; the `.xpi` is just a zip of that folder with
`manifest.json` at the root:

```
sh build.sh
```

Validate with the same linter AMO runs, which must report 0 errors:

```
npx addons-linter airbnb-price-sort.xpi
```

### Checking that it loaded

The toolbar button appears (it may be hidden behind the puzzle-piece icon — pin
it). On any Airbnb page the console (F12) shows `[abps] content script active: …`
with the path the document was loaded at. No line means the domain is missing from
`matches` in `src/manifest.json`; the toolbar popup works there anyway, because it
connects the script on demand.

## Settings

At the top of `content.js`:

| Constant | Meaning |
|---|---|
| `MAX_PAGES` | pages to walk (Airbnb caps out at 15) |
| `PAGE_SIZE` | listings per page, currently 18 |
| `CARDS_TIMEOUT` | how long to wait for cards to render |

Airbnb domains are listed in `src/manifest.json` → `content_scripts.matches`. Missing
your regional one? Add a line like `"*://*.airbnb.co.nz/*"` and reload the
extension.

The path must stay `/*`, not `/s/*`. Airbnb is a single-page app: going from the
home page to a search changes the address without loading a document, while Firefox
connects content scripts only when a document loads. With `/s/*` the button showed
up only after F5. So the script sits on every Airbnb page, compares the address
every 0.4 s in `tick()`, and draws nothing outside `/s/…`.

Button placement lives in `place()`, measured from the Airbnb logo's bounding
box. The node is deliberately **not** inserted into Airbnb's DOM — React
re-renders the header and evicts foreign elements.

The fit test uses the constant `BAR_RESERVE`, not the button's actual width: the
button is narrower while collecting, and measuring it live made the bar hop
between the logo and the corner on every state change. When it does not fit, the
fallback is the **bottom-left** corner — the top right sits on the map, which the
user is busy panning. On phones (up to 743px) the button keeps `PHONE_BOTTOM` from the
bottom edge, clear of Airbnb's menu and the "Map" pill, so it never takes their taps.

There is never more than one floating button, for the same reason.

Theming follows `prefers-color-scheme`; light and dark both use Airbnb's
`#FF385C` (a lighter `#FF5A78` on dark). The palette is a set of CSS variables at
the top of `CSS` in `content.js`.

## How pages are collected

Two paths, the second backing up the first.

**Fast — via JSON.** Airbnb ships search results as JSON inside
`<script id="data-deferred-state-N">` and renders the cards from it in the
browser. The same JSON carries `paginationInfo.pageCursors` — the cursors for
*every* page at once. So `collectViaFetch()` fetches page one, takes the cursor
list from it and pulls the rest the same way (3 in flight), parsing each with
`DOMParser`. Your tab never moves.

The JSON in the page's own DOM is deliberately not used. It dates from the moment
the document was loaded: after arriving from the home page it describes the home
page, and after a filter change it lists the pages of the previous search.

The prices are exact: `structuredDisplayPrice.explanationData` carries a line
like `5 nights x ₴7,011.66` alongside the `₴35,058.30` total, so the nightly
figure is Airbnb's own rather than a division, and the night count arrives
explicitly instead of through multilingual regexes.

**Why it sweeps more than once.** Airbnb's results are not stable between
requests. Measured: the same cursor fetched four times in a row yielded **24
unique listings instead of 18**, and two consecutive responses agreed on only 15
of 18. So the cursor list is walked `SWEEPS` times (currently 2) and the results
merged — worth about +17% unique listings, roughly 315 rather than 270 over 15
pages.

The same instability explains why the collected count falls short of
"15 × 18 = 270": one listing lands on different pages in different requests, and
deduplication by `id` merges them. The number shown counts **unique** stays, not
slots.

A failed request is retried up to `FETCH_TRIES` times. If it still fails, the
list header says so ("some could not be loaded") instead of silently losing a page.

**Fallback — via reloads.** If the JSON is missing or its shape changed,
`start()` quietly falls back to the original crawl: `location.assign()` through
the pages, parsing rendered cards, state in `sessionStorage`. Slower and more
visible, but it does not depend on an internal data format.

The fallback announces itself in the console as
`[abps] falling back to the reload crawl`.

## When the collected list is kept or dropped

A collected list belongs to one search: `searchKey()` builds its identity from the
address, and once that changes the list is dropped. Two things are easy to miss:

* **The date mode is part of the key.** Switching to flexible dates leaves the old
  `checkin` and `checkout` in the address; only `date_picker_type` changes.
* **Defaults are not** (`DEFAULT_PARAMS`). Airbnb adds them by itself as soon as you
  turn a results page, and the search is still the same.

The working copy of the state lives in the page's memory; `sessionStorage` only carries
it across reloads. Storage alone is not enough: until the visitor answers the cookie
banner, Airbnb wipes everything it does not recognise from it a second or two after
every page load.

## When it stops finding prices

Airbnb reshapes both its JSON schema and its markup periodically. Where to look:

* `deepFind(state, 'searchResults')` — the results array. It is located by key
  name rather than a fixed path, so a branch moving within the schema survives.
* `itemFromJson()` — the per-listing fields: `demandStayListing.id` (base64 of
  `DemandStayListing:<id>`), `structuredDisplayPrice`, `contextualPictures`,
  `listingParamOverrides.checkin` / `checkout` — the listing's own dates (empty when
  the search has exact ones), and `structuredDisplayPrice.displayPriceStyle`, which is
  `MONTHLY` for a monthly price.
* `getCards()` — card selectors for the fallback path
  (`[itemprop="itemListElement"]`, `[data-testid="card-container"]`), plus the
  walk up from a `/rooms/` link to the first ancestor holding a currency symbol.
* `NIGHT_WORD` / `RE_TOTAL` — "per night" and "total" label words, fallback only.

To diagnose, reload a results page (F5) and run:

```js
JSON.parse(document.querySelector('[id^="data-deferred-state"]').textContent)
```

No `searchResults` in there means the fast path is broken and the fallback is
carrying the feature.

## Privacy and load

Nothing is sent anywhere. All data lives in the tab's memory and its `sessionStorage`
and dies with the tab. The only permission requested is access to Airbnb sites. The script is
present on all their pages, but outside a search it only watches the address: it
reads nothing from the page and draws nothing. `fetch` only ever talks to the domain
you are already on.

The fast path is far lighter on Airbnb than the old one: about 30 HTML requests of
roughly 110 KB each, rather than 15 full page loads dragging in all the JS, CSS
and images. Keep the pause between requests and the cap of 3 in flight, and don't
run several tabs at once: Airbnb notices bursts and answers with a captcha.

## License

[Mozilla Public License 2.0](LICENSE)
