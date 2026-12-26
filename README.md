<img src=".github/logo.svg" width="72" height="72" alt="">

# lookdrift

Shows what a change does to the look of a website, with every page before and after in three browsers.

Not released yet.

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

Each side is an address or a folder with a built site. Without other choices every page is looked at in Chromium, Firefox and WebKit, 390, 820 and 1440 pixels wide, in light and in dark. The report is one file with the old and new picture of each difference side by side, and the same change on many pages is in it once. `--report` gives it another name and `--no-report` leaves it out. The exit code is 0 without differences, 1 with, 2 for a wrong call and 3 when something could not be compared.

When the old version will be gone, take its pictures first:

```sh
lookdrift take https://example.com before
lookdrift compare before https://example.com
```

More examples:

```sh
lookdrift compare --browsers chromium --widths 390,1280 old/dist new/dist
lookdrift compare --page / --page /pricing https://example.com https://staging.example.com
lookdrift compare --hide .live-chat --exclude '/blog/*' https://example.com ./dist
lookdrift compare --base /docs/ https://example.com/docs/ ./dist
```

`lookdrift compare --help` lists every option.

### Which pages

Those in the sitemap, which is found through `robots.txt` or at `/sitemap.xml`. Without a sitemap it follows the links on the pages. From a folder it takes every HTML file. It stays on the site, below the path you give, and stops after 100 pages unless `--max-pages` says more.

On a site that is not on this machine it keeps to `robots.txt`, also to its `Crawl-delay`. A test version often forbids everything there: use `--ignore-robots` for a site of your own. It only opens addresses. Nothing is pressed or filled in, and links with a query or to a path such as `/logout` are not followed.

### Why the same page gives no difference

- The clock of the page stands still and then runs the same ten seconds in every picture, so times, slides and counters are where they were. `Math.random` gives the same numbers.
- Animations are at their end, or at their start when they have none. Films are not played.
- The program scrolls through the page first, so that everything that waits for that has loaded, and waits for fonts and images.
- Advertisements and visitor counters are not loaded, and the cookie notices of known services are hidden. `--show-notices` shows them.
- When two pictures still differ, both sides are taken again, up to three times. What a page changes by itself is taken out.

What was left out is always named, in a line that starts with `note:`.

There is no tolerance to set. One pixel counts, and a colour counts from a step of 3 out of 255, or of 1 where half of an area of 8 by 8 pixels has it. Where something moved, what is only rounded or smoothed in another way is not a change, and a single pixel of room there can be taken for rounding too.

### What moved is not a difference

A banner at the top of a page is one difference: the banner. The rest of the page is compared where it went. The same goes for a menu item that pushes the others to the side.

### Measured

On 26 December 2026, on Linux workers of GitHub, with the fifty public pages in [bench/pages.txt](bench/pages.txt), 390 and 1440 pixels wide, in light and dark, in the three browsers:

- 49 pages could be compared with themselves, in 568 pairs of pictures. One pair, of a news site, showed a difference. In 93 a part of the page changed by itself, which was left out and named.
- The rest was named as not compared: the site refused so many visits, sent the visitor elsewhere, or changed for more than half.
- Small changes were made to the same pages in one of the browsers: one grey pixel, a text colour 8 steps away, a hidden icon, words that wrap, one pixel of room. Of 209 changes 206 were found. The other three were on one page of which a part changes by itself. On the pages that hold still none was missed.

A picture of a small page takes about a second, and comparing two pictures of 1440 by 10,000 pixels that differ takes less than one. [CONTRIBUTING.md](CONTRIBUTING.md#measuring) tells how to repeat this.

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

Everything in it is optional. In a pipeline, the same text can be in the variable `LOOKDRIFT_CREDENTIALS`. Credentials are sent to that address only, and are never in the output, the report or a snapshot. What the pages show to somebody who is signed in is in the pictures.

### JSON

`--json` prints one object per line, for each picture that was compared and each page that was not:

| Field | Holds |
|---|---|
| `path` | The page |
| `browser`, `width`, `scheme` | How it was looked at. Absent when the line is about the whole page |
| `state` | `compared`, `added` or `removed` for a page that came or went, `answers` for a page that shows on one side only, `missing` on both sides, `failed`, or `left out` |
| `changes` | For `compared`: a list with `kind` (`changed`, `added`, `removed`, or `space` for empty room that came or went), `element`, and `before` and `after` with `x`, `y`, `width` and `height` |
| `unsteady` | For `compared`: the part of the picture that changes by itself and was not compared, from 0 to 1 |
| `notes` | For `compared`: what else was left out |
| `reason` | For `failed` and `left out` |
| `before`, `after` | For `answers`: what each side does |

## Development

```sh
make check
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
