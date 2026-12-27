# Architecture

## Context

lookdrift is a program that runs once and ends. It reads a folder, or asks a site for pages through a real browser, and writes text, a report and snapshots. It drives Chromium, Firefox and WebKit through Playwright, which starts them as processes of their own without a window. A folder is served by a small server on this machine for as long as the run takes.

## Components

| Component | Responsible for | May depend on |
|---|---|---|
| `cli.ts`, `run.ts`, `work.ts`, `take-command.ts`, `compare-command.ts` | Signals, exit codes, the commands | Everything below |
| `options.ts`, `credentials.ts`, `help.ts` | Turning arguments, files and environment into checked values | Nothing |
| `veil.ts` | Taking the secrets out of all that is written | Nothing |
| `source.ts`, `serve.ts` | What an argument means: a site, a folder that is served, a snapshot | Finding, sides |
| `pages.ts`, `robots.ts`, `sitemap.ts`, `address.ts`, `ask.ts` | Finding the pages, and leaving out what is not ours to visit | Nothing |
| `browsers.ts`, `take.ts`, `areas.ts`, `inpage.ts`, `cache.ts`, `noise.ts`, `gif.ts`, `card.ts` | One picture of one page that holds still | Playwright |
| `side.ts`, `snapshot.ts` | The two kinds of things that can be compared behind one interface | Taking, comparing |
| `png.ts`, `align.ts`, `compare.ts`, `rect.ts`, `elements.ts`, `hidden.ts`, `naming.ts` | The difference between two pictures, and its name. No files, no browser | Nothing |
| `comparison.ts`, `session.ts`, `taking.ts` | Looking again when something differs, and working through the pages | Sides, comparing |
| `summary.ts`, `text.ts`, `report.ts` | Putting equal changes together, and showing them as text and as a page | Results |

## Concurrency

One thread. `--jobs` pages are worked on at the same time, and both sides of a page together. Without that option it is two for a site elsewhere, and one less than the number of processors, at most six, for sites on this machine. Each picture has a browser context of its own, so nothing of one visit is left in the next. A browser is started once and shared.

## Data

- A snapshot is a folder with `lookdrift.json`, for each picture a PNG file and a compressed list of where the elements are, and for each browser a card: a test picture that shows how the machine draws. `lookdrift.json` has a version. It is written in a folder beside its place and renamed when it is complete. Only after `kill -9` or a power cut that folder stays: its name starts with a dot and holds `.partial-`, and it can be removed.
- The report is one HTML file without a script, whose policy allows nothing but the pictures and the style in it. It is written beside its place and renamed.
- Files that a page loads are kept in memory during a run, at most 300 MB for each browser and side, so that a site is asked once for each and not for every width.

## Flows

### A picture

1. A new context: fixed language and time zone, the chosen width and scheme, no service workers.
2. The clock of the page stands still from before its first script. `Math.random` starts from a fixed number. Requests for sound and film, for advertisements and for counting visitors are refused. Moving pictures are held still by a setting of the browser, and in WebKit, which has none, by cutting them to their first picture.
3. The page loads. Time runs in fixed steps, and after each step the program waits until the page asks for nothing. In between it scrolls through the page, so that lazy pictures load and what appears on scrolling has appeared.
4. The page goes back to its start. Fonts and pictures are awaited. A page that scrolls inside itself gets a window as tall as its content.
5. Pictures are taken until two in a row are equal. If that does not happen, where they differ is remembered as unsteady.
6. Each part that scrolls on its own, also in a frame or an open shadow tree, is scrolled in steps of its height. What was hidden is put below the page in the same picture, and the elements in it get their place there. The two are compared apart.

Each scheme is always taken. Whether a site has a dark look cannot be known from its files: scripts can fetch a style, or put it together.

### A comparison

1. Equal files are equal pictures.
2. Otherwise rows are aligned the way a comparison of texts aligns lines. What is left between equal rows is split into columns where there is empty room, or aligned by column, and so on. Of all explanations the one with the smallest area wins. The elements that both pages have tell where to look for repeated rows.
3. When something is left, both sides are taken again with nothing kept: a folder once, a site two or three times. What differs between two takes of one side is left out on that side, and named. When a take of the one side equals a take of the other, there is no change. A change that touches such a part gets up to three more looks and is then told, because what always was the same on both sides does not change by itself. Only empty room is taken for part of it, as long as both sides had that height at some time.
4. When something moved, browsers draw it a little different: rows of a pixel come and go, and edges are smoothed in another way. The places of the elements tell how far things moved. The page is moved back by that amount after its picture was taken, for the six most frequent shifts, and taken again. A change that is not in that picture, in which the thing is where it was, is only drawn in another way. This is a proof and not a guess, so it also holds for what the list of elements does not see, such as a drawing or a frame. Where something did not go along when the page was moved, such as a bar that is fixed to the window, nothing is proven. When the whole page is drawn exactly as before from some row to its end, all that moved as far below that row only moved: something that did not go along would be in that picture. What came itself begins where nothing had moved yet, so it is always told.
5. The same pictures show what rounding hides: when a page moved by 37.6 pixels, a line that moved by 38.4 is drawn as far down as the rest. What is drawn in another way with its shift undone, and elements next to each other of which one moved a pixel more, are changes too, unless another change is right there.
6. Each change gets the name of the smallest element around it. Equal names are one difference on many pages.

## Threats

| Asset | Entry point | Trust boundary | Threat | Defence |
|---|---|---|---|---|
| Credentials | `--credentials`, `LOOKDRIFT_CREDENTIALS` | Program to site | Sent to another site, or shown in a message, a report or a snapshot | The password is bound to one origin, also after a redirect, and cookies to one host. A file that others can read is refused. Messages about credentials name the place and never the content. Everything that is written goes through `veil.ts`, which knows the secrets in the forms of addresses, HTML, JSON and base64, and parts of 12 characters. The browsers do not get the variable. Pictures are not cleaned |
| The result | A site that answers with something else | Site to program | A run that is green because both sides show a login page, an error or the same site | The status of the last page counts. Where a page ends is remembered, and several that end at one other page fail. Both sides may not be one site |
| The site | Links on its pages | Program to site | A visit that logs out, deletes or orders | Only addresses are opened, nothing is pressed or filled in. Links with a query, and paths that end in an action such as `logout` or `delete`, are not followed |
| The site | The number of requests | Program to site | A small server is overloaded | Two pages at a time unless told otherwise, each file once, `Crawl-delay` is respected |
| Files of the user | The path of a snapshot or a report | Arguments to files | Something else is overwritten | Only a folder with a snapshot is replaced, and only when asked. Only a report of its own is replaced, and that is checked before the work starts |
| Files of the user | Paths asked of the folder server | Browser to files | Files outside the folder are read | Listens on 127.0.0.1 only. The real path of each file has to be inside the folder |
| The machine | A page with hostile scripts | Site to browser | Escape from the browser | The sandbox of the browser. Chromium starts without its own where the system does not allow one, as in a container that runs as root |
| The terminal | Names of elements, addresses, reasons | Site to terminal | Escape codes, invisible characters | Written as codes |
| Memory and time | Pages, sitemaps, robots.txt, snapshots | Site to program | Endless pages, compressed bombs, slow patterns | Limits on height, bytes, pages, time and depth. No pattern of a site is turned into a regular expression |

Out of scope: what a page does inside the browser with the network it can reach. Point the program only at sites you would open yourself.

## Constraints

Linux, macOS and Windows with Node 26. Budgets are measured on a Linux worker of GitHub with 4 processors.

| Budget | Target | Measured by |
|---|---|---|
| Those of the brief | [brief.md](brief.md#budgets) | `bench/` |

## Design tokens

`report/tokens.css`.
