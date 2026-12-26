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

`node bench/speed.ts` measures the budgets after `make build`. `node bench/noise.ts 1/50` takes the first of the fifty public pages in `bench/pages.txt` twice, makes five small changes to it, and writes what was found to `noise.jsonl`. `node bench/noise-report.ts noise.jsonl` sums that up. All fifty take hours on one machine, so the workflow `noise` spreads them over ten workers:

```sh
gh workflow run noise
```

Run it before a release, and after a change to how pictures are taken or compared.
