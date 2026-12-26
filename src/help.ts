import type { Topic } from './options.ts';

const general = `usage: lookdrift <command> [options]

Shows what a change does to the look of a website.

commands:
  compare  compare two sites, or a site with pictures that were taken before
  take     take pictures of a site, to compare it with later
  setup    install the browsers

options:
  -h, --help   show this, or the options of a command
  --version    show the version

exit codes: 0 no differences, 1 differences, 2 wrong usage, 3 not finished
example: lookdrift compare https://example.com http://localhost:3000
`;

const taking = `
what to look at:
  --page <path>         only this page, such as /about (can be repeated)
  --exclude <pattern>   not these pages, such as '/blog/*' (can be repeated)
  --max-pages <number>  stop after this many pages (100)
  --ignore-robots       also visit what robots.txt closes, for a site of your own
  --base <path>         the path under which a folder is published (/)
  --credentials <file>  JSON file with user, password and cookies for each site

how to look:
  --browsers <list>     chromium,firefox,webkit
  --widths <list>       390,820,1440
  --schemes <list>      light,dark
  --hide <selector>     leave out these elements (can be repeated)
  --show-notices        do not hide the cookie notices of known services
  --locale <language>   the language of the visitor (en-US)
  --jobs <number>       pages at the same time (2, and more for a site on this
                        machine)
`;

const output = `  -q, --quiet           no progress
  --color <when>        always, never or auto (auto)
  -h, --help            show this
`;

const topics: Record<Topic, string> = {
  compare: `usage: lookdrift compare [options] <before> <after>

<before> is an address, a folder with a site, or a snapshot made by take.
<after> is an address or a folder. With a snapshot, its choices of browsers,
widths, schemes, locale and hidden elements are used again.
${taking}
output:
  --report <file>       write the pictures of the differences as one page
                        (lookdrift.html, when there are differences)
  --no-report           write no page
  --json                one JSON object per line on stdout
${output}
exit codes: 0 no differences, 1 differences, 2 wrong usage, 3 not finished
example: lookdrift compare https://example.com ./dist
`,
  take: `usage: lookdrift take [options] <source> <snapshot>

<source> is an address or a folder with a site. <snapshot> is a new folder.
${taking}
output:
  --replace             replace a snapshot that is there already
${output}
exit codes: 0 done, 2 wrong usage, 3 not finished
example: lookdrift take https://example.com before
`,
  setup: `usage: lookdrift setup [options]

Downloads the browsers that this version needs. Again does nothing.

options:
  --browsers <list>  chromium,firefox,webkit
  --with-deps        also install the system packages they need, on Linux as root
  -h, --help         show this

exit codes: 0 done, 2 wrong usage, 3 not finished
example: lookdrift setup --browsers chromium
`,
};

export function help(about: Topic | undefined): string {
  return about ? topics[about] : general;
}
