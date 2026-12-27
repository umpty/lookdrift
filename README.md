<img src=".github/logo.svg" width="72" height="72" alt="">

# lookdrift

Shows what a change does to the look of a website, with every page before and after in three browsers.

## Install and update

```sh
npm install --global --allow-remote=root https://github.com/umpty/lookdrift/releases/latest/download/lookdrift.tgz
lookdrift setup
```

It needs Node 26. `lookdrift setup` downloads Chromium, Firefox and WebKit. On Linux, `lookdrift setup --with-deps` also installs the system packages they need, as root.

Run the same commands again to update.

## Usage

```sh
lookdrift compare https://example.com http://localhost:3000
```

This is what it says about a small shop that got a banner, rounder buttons and another colour for its prices:

```
changed  header a.login
  /  /fiction.html  /maps.html
  in every browser and width, such as 68x62 at 298,67

changed  main span.price
  /  /fiction.html  /maps.html
  in every browser and width, such as 28x11 at 41,653

added  div.sale
  /
  in every browser and width, such as 390x50 at 0,0

3 differences on 3 of 3 pages, 54 pictures
Report in lookdrift.html
```

Each side is an address or a folder with a built site. Without other choices every page is looked at in Chromium, Firefox and WebKit, 390, 820 and 1440 pixels wide, in light and in dark. The report is one file with the old and new picture of each difference side by side, and the same change on many pages is in it once. `--report` gives it another name and `--no-report` leaves it out. The exit code is 0 when all that was asked for was seen and is the same, 1 with differences, 2 for a wrong call and 3 when something could not be seen or compared. So it is 3 when

- a page fails, is empty on both sides, or changes by itself for more than half, also in one of the browsers, widths or schemes only
- a page that you asked for is not there, or leads to another page
- several pages lead to the same other page, as they do when a session has expired
- a page leads to another one on one side only
- there are more than 100 pages and you did not set `--max-pages`
- both sides turn out to be the same site, or an address leads to another site or port

When the old version will be gone, take its pictures first:

```sh
lookdrift take https://example.com before
lookdrift compare before https://example.com
```

Pages that were not asked for with `take --page` are named as not compared, not as new.

More examples:

```sh
lookdrift compare --browsers chromium --widths 390,1280 old/dist new/dist
lookdrift compare --page / --page /pricing https://example.com https://staging.example.com
lookdrift compare --hide .live-chat --exclude '/blog/*' https://example.com ./dist
lookdrift compare --base /docs/ https://example.com/docs/ ./dist
```

`lookdrift compare --help` lists every option.

### Which pages

Those in the sitemap, which is found through `robots.txt` or at `/sitemap.xml`. Without a sitemap it follows the links on the pages. From a folder it takes every HTML file, and `/about.html` in a folder is the same page as `/about` or `/about/` on a site. It stays on the site, below the path you give, and stops after 100 pages unless `--max-pages` says more.

On a site that is not on this machine it keeps to `robots.txt`, also to its `Crawl-delay`. A test version often forbids everything there: use `--ignore-robots` for a site of your own. It only opens addresses. Nothing is pressed or filled in, and links with a query or to a path such as `/logout` are not followed.

### Why the same page gives no difference

- The clock of the page stands still and then runs the same ten seconds in every picture, so times, slides and counters are where they were. `Math.random` gives the same numbers.
- Animations are at their end, or at their start when they have none. Films are not played.
- The program scrolls through the page first, so that everything that waits for that has loaded, and waits for fonts and images.
- Advertisements and visitor counters are not loaded, and the cookie notices of known services are hidden. `--show-notices` shows them.
- When two pictures still differ, both sides are taken again, up to three times, and up to six when something changed right beside a part that changes by itself. Such a part is taken out.
- What moved is drawn a little different, with edges and rows of a pixel somewhere else. The page is then moved back and taken once more, and only what is drawn exactly as before is not a change.

There is no tolerance to set. One pixel counts, and a colour counts from a step of 3 out of 255, or of 1 where half of an area of 8 by 8 pixels has it.

### What it does not see

What was left out is always named, in a line that starts with `note:`, with the page, the place, and the browser when it was not in all of them.

- Parts of a page that scroll on their own, such as a sidebar or a frame, are scrolled through and compared below the page. What is hidden to the side is named and not looked at, and so is what is left after 24 steps in one part or 60 on a page.
- Nothing is pointed at or pressed, so another look of a button under the mouse, a menu that opens or a focus ring is never seen, and not named either.
- When a login page is shown at the address of the page itself, without leading there, it is a page like any other.
- The empty room next to a part that changes its height by itself, such as an advertisement, counts as part of it.
- On Windows a browser smooths the first letters it draws in another way. When they are on the first page, some are named as changing by themselves.
- A page is cut off at 30,000 pixels, or at three times the width of the window.

### What moved is not a difference

A banner at the top of a page is one difference: the banner. The rest of the page is compared where it went. Only what the page itself draws in another way below a banner is told as well. The same goes for a menu item that pushes the others to the side.

### Measured

On 27 December 2026, on Linux workers of GitHub, with the fifty public pages in [bench/pages.txt](bench/pages.txt), 390 and 1440 pixels wide, in light and dark, in the three browsers. It was measured in two runs, just before the last changes for v0.1.0:

- 49 pages could be compared with themselves, in 575 pairs of pictures. Three of the pairs showed a difference. In 92 a part of the page changed by itself, which was left out and named.
- The rest was named as not compared: the site refused so many visits, sent the visitor elsewhere, or changed for more than half.
- Small changes were made to the same pages in one of the browsers: one grey pixel, a text colour 8 steps away, a hidden icon, words that wrap, one pixel of room. 212 of 219 were found. Of the other seven, two were made to words that the page keeps hidden, and five on pages with a part that changes by itself, which was named.
- With only that banner, 27 of 47 pages showed the banner alone. On the other 20 more was told than the banner, such as a background that stays with the window, a map that got less room, or rows of a pixel. The same small changes were made below that banner: on the 27 pages all 126 were found, and on the other 20 that cannot be told apart.

Random pages with one random change each, with text, web components, frames, `::before`, drawings and parts that scroll: of 1395 changes that can be seen 1395 were found. Without a change none of 720 showed a difference below such a banner, and five of 720 below an advertisement that has another height and another text at each visit.

A picture of a small page takes about a second, and comparing two pictures of 1440 by 10,000 pixels that differ takes one or two. A long page that changes by itself and also moved can take minutes, and with `--jobs 1` about 1 GB of memory at 1440 by 1,700 pixels and 2 GB at 3,400. `--jobs 1` keeps it to one page at a time, and `--hide` leaves out the part that changes. [CONTRIBUTING.md](CONTRIBUTING.md#measuring) tells how to repeat this.

### In a pipeline

Compare the built site with the live one:

```yaml
- run: npm install --global --allow-remote=root https://github.com/umpty/lookdrift/releases/latest/download/lookdrift.tgz
- run: lookdrift setup --with-deps
- run: lookdrift compare https://example.com ./dist
- if: ${{ failure() }}
  uses: actions/upload-artifact@v7
  with:
    name: lookdrift
    path: lookdrift.html
```

Text is drawn differently on macOS, Linux and Windows. Pictures that `take` made on one machine are only compared on a machine that draws the same, which is checked with a test picture.

### Sites behind a password

Put the credentials in a file that only you can read, by the address of the site:

```json
{
  "https://staging.example.com": {
    "user": "name",
    "password": "password",
    "cookies": { "session": "value" }
  }
}
```

```sh
lookdrift compare --credentials credentials.json https://example.com https://staging.example.com
```

Everything in it is optional. In a pipeline, the same text can be in the variable `LOOKDRIFT_CREDENTIALS`. The password is sent to that address only. Cookies are too, but browsers do not tell the ports of a host apart: they also go to another port of the same host when a page loads something from there.

Passwords and the values of cookies are taken out of everything that is written, also when a page repeats them in a link or a name, and also as part of an address, HTML or base64. A page with one in its address is not visited, and named. What is shorter than 6 characters is not taken out, and the program says so. **Pictures are not cleaned**: what the pages show to somebody who is signed in is in the report and the snapshot, so treat those like the site itself.

### JSON

`--json` prints one object per line, for each picture that was compared and each page that was not:

| Field | Holds |
|---|---|
| `path` | The page |
| `browser`, `width`, `scheme` | How it was looked at. Absent when the line is about the whole page |
| `state` | `compared`, `added` or `removed` for a page that came or went, `answers` for a page that shows on one side only, `missing` on both sides, `failed`, or `left out` |
| `changes` | For `compared`: a list with `kind` (`changed`, `added`, `removed`, or `space` for empty room that came or went), `element`, and `before` and `after` with `x`, `y`, `width` and `height` |
| `unsteady` | For `compared`: the part of the picture that changes by itself and was not compared, from 0 to 1 |
| `restless` | For `compared`: where that is, a list with `element`, `x`, `y`, `width` and `height` |
| `leads` | For `compared`: the path of the other page that both sides showed |
| `isPartial` | For `compared`: whether most of the page did not fit in the picture |
| `notes` | For `compared`, and for `failed` when there is something to tell: what else was left out |
| `reason` | For `failed` and `left out` |
| `before`, `after` | For `answers`: what each side does |

## Development

```sh
make check
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
