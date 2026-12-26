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

```
changed  header a.login
  /  /about  /contact  and 9 more
  in every browser and width, 52x14 at 1320,24
added  main div.banner
  /
  webkit / 390 / light, dark, 390x80 at 0,60

2 differences on 12 of 40 pages, 720 pictures
Report in lookdrift.html
```

## Development

```sh
make check
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
