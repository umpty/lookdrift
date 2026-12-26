<img src=".github/logo.svg" width="72" height="72" alt="">

# lookdrift

Shows what a change does to the look of a website, with every page before and after in three browsers.

Not released yet.

## Install and update

```sh
npm install --global --allow-remote=root https://github.com/umpty/lookdrift/releases/latest/download/lookdrift.tgz
```

Run the same command again to update. As a library, with the version you want:

```sh
npm install https://github.com/umpty/lookdrift/releases/download/v<version>/lookdrift-<version>.tgz
```

The newest version is on the [release page](https://github.com/umpty/lookdrift/releases/latest). From npm 12 on, the project that uses it needs `allow-remote=root` in its `.npmrc`.

## Usage

```ts
import { greet } from 'lookdrift';

greet('world');
```

## Development

```sh
make check
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
