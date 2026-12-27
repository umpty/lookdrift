# Brief

| Field | Value |
|---|---|
| Size | application |
| Blueprint | [cli.md](https://github.com/umpty/handbook/blob/main/blueprints/cli.md) |
| Stack | ts |
| Owner | ssl |

## Problem

A change to a stylesheet, a template or a dependency can alter pages that nobody looks at. Looking by hand at every page, in three browsers, at three widths, in light and dark, is work nobody does. The tools that do it have two problems. They need a list of pages, a set of approved pictures or an account before they say anything. And they cry wolf: a clock, an advertisement or a font that came late turns every run red, so tolerances go up, and then the real changes fall below them.

## Users

Web developers, designers and people who maintain sites for others, who are about to publish a change, update a content management system or upgrade a library. They have a terminal and Node, or a pipeline.

## Prior art

The free tools ran in one container (Chromium, 1280 by 800, everything at its default) on five versions of one page of 1730 pixels: unchanged, with a banner of 56 pixels on top, with one black pixel, with the text colour changed from `#333333` to `#3a3a3a`, and a page with a clock, a random number and an animation, compared with itself.

| Tool | Used or read | Gets right | Gets wrong | We take |
|---|---|---|---|---|
| Playwright 1.65 `toHaveScreenshot` | Used | Stops CSS animations, waits until two pictures are equal, three browsers. Finds the pixel | Every page is a test somebody writes. Misses the text colour. Clock and random number make the page fail. The banner gives 219,677 different pixels, everything below it | The engine, and its waiting |
| BackstopJS 6.3 | Used | Many widths from one configuration, a readable report | A list of addresses to maintain. Misses the pixel and the text colour, because it allows a difference of 0.1 percent. The restless page passes for the same reason. The banner fails the whole page | The report with old and new next to each other |
| reg-cli 0.19, the comparison in reg-suit | Used | Finds all four changes, fast | Compares folders of pictures: taking them is up to you. The banner marks the whole page. The report needs its files around it | Nothing |
| Lost Pixel | Read, its manual | Storybook and pages from one configuration | Archived in April 2026 | Nothing |
| Percy | Read, its manual | Marks what caused a page to shift instead of everything below, on pages of at most 5000 pixels and for shifts of at most 100. Learns what is unstable | A paid service that gets a copy of every page | Showing the cause of a shift, without those limits |
| Reglance, page-regression-tester | Read, their manuals | Keep repeated images, block hosts, fix the time | Chromium by default, a list of pages. The second accepts 15 percent of difference | Keeping files between pictures |

## What makes this one worth using

1. **No noise, without tolerance.** The page gets a clock that stands still, the same chance every time and no advertisements. When two pictures still differ, both are taken again, and what differs from itself is taken out and named. So a single pixel can count.
2. **It shows the cause.** What only moved, down or to the side, is not a change. A banner on top of a page is one difference: the banner.
3. **Exit code 0 means seen and the same.** What was not seen is named, and the exit code tells it when it is more than a detail.
4. **Nothing to set up.** Two addresses or folders are enough. It finds the pages itself.

## Stack

TypeScript on Node. The hardest part is to drive three browsers, and that is solved by Playwright, which is a Node library first ([stack.md](https://github.com/umpty/handbook/blob/main/stack.md), step 2). It is the only dependency that ships, and has none of its own. Rust was ruled out because the browser protocols of Firefox and WebKit would have to be written again. The comparison is plain TypeScript, and is not what a run waits for.

## Scope

- `compare` takes two sites, folders or a snapshot and a site, and reports what differs as text, as JSON, as a page and as an exit code.
- `take` keeps the pictures of a site for a later comparison.
- `setup` installs the browsers.
- Pages from a sitemap, from the links, or from a folder.
- Sites behind a password or a cookie.

## Non goals

- Clicking, typing, pointing, or following a path through a page. States that need that, such as an open menu or a focus ring, are for a test suite.
- Approving changes and keeping a history of approved pictures.
- Comparing across machines that draw differently, such as macOS and Linux.
- Phones as devices: a width is only a width, without touch or another user agent.
- Servers with a certificate that this machine does not trust.

## Updates

It needs Node on the machine, so it installs with one npm command from the release, and the same command updates it. A new version may need newer browsers: it says so, and `lookdrift setup` gets them. A snapshot carries the version of its format. A newer format is refused with a message.

## Budgets

| Budget | Target | Measured by |
|---|---|---|
| Start, median of `--version` | under 200 ms. Measured: 75 ms | `bench/speed.ts` |
| False differences on 50 public pages, each taken twice | none in 98 percent of the pairs of pictures. Measured: three in 575 | `bench/noise.ts` |
| Real small changes on those pages that are found | all on pages that hold still. Measured: all, 212 of 219 on all pages, and 126 of 126 below a banner | `bench/noise.ts` |
| Comparing two pictures of 1440 by 10,000 pixels that differ | under 2 s. Measured: 1.1 s, and 1.6 s when it also moved | `bench/speed.ts` |

## Entry points

See [architecture.md](architecture.md#threats).

## Deviations

- **Node instead of a binary**, for the reason under Stack.
- **It writes a report into the current folder** when there is something to show, because a report nobody asked for is still the reason to run it. It never writes over a file that is not a report of its own.

## Done

- The page with a clock, chance and animation from the prior art study is equal to itself in three browsers, and each of the three changes, the banner, the pixel and the colour, is found.
- The numbers under Budgets are met on a worker of GitHub, and the list of pages is in the repository.
- Whatever was not compared is named, also with `--quiet`.
- Credentials are in none of the files and messages the program writes, also when a page repeats them in another form, shown by a test. Pictures are the exception.
- No run ends with exit code 0 when a page was not seen, shown by a test for each way that is known.
- A run that is stopped leaves no partial file.
- Every option, exit code and JSON field is documented and tested.
