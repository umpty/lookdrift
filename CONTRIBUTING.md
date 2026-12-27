# Contributing

This project follows the [umpty handbook](https://github.com/umpty/handbook). Read `process.md` there before the first change.

```sh
make check
```

runs the lint, tests and audit of CI. `make fmt` formats. A change is ready when `make check` passes.

## Requirements

- Node 26
- make and jq
- `make setup` installs the rest
- `make test` downloads the three browsers. `BROWSERS=chromium` limits the download, but the tests need all three

## Deviations

- `.github/dependabot.yml` is not synced with the template, because `noise.yml` is a workflow of this project and nothing else would keep its actions up to date.

## Measuring

`node bench/speed.ts` measures the budgets after `make build`. `node bench/noise.ts 1/50` takes the first of the fifty public pages in `bench/pages.txt` twice, makes five small changes to it, makes them again below a banner that moves everything, and writes what was found to `noise.jsonl`. `node bench/random.ts 1 100` makes a hundred random pages with one random change each, below a banner of a random height or an advertisement that has another height at each visit, and writes to `random.jsonl`. `node bench/noise-report.ts noise.jsonl` and `node bench/random-report.ts random.jsonl` sum that up. All of it takes many hours on one machine, so the workflow `noise` spreads it over workers:

```sh
gh workflow run noise
```

Run it before a release, and after a change to how pictures are taken or compared.
