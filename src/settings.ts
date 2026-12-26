export const browserNames = ['chromium', 'firefox', 'webkit'] as const;
export type BrowserName = (typeof browserNames)[number];

export const schemes = ['light', 'dark'] as const;
export type Scheme = (typeof schemes)[number];

/** What decides how a page is drawn. Two pictures can only be compared when all of it is the same. */
export interface Settings {
  readonly browsers: readonly BrowserName[];
  readonly widths: readonly number[];
  readonly schemes: readonly Scheme[];
  readonly locale: string;
  /** Selectors of elements that are left out of every picture. */
  readonly hide: readonly string[];
  /** Whether the cookie notices of known services stay in the picture. */
  readonly notices: boolean;
  /** The moment the page believes it is, in milliseconds. */
  readonly time: number;
}

export interface Look {
  readonly browser: BrowserName;
  readonly width: number;
  readonly scheme: Scheme;
}

export function looks({ browsers, widths, schemes: chosen }: Settings): Look[] {
  return browsers.flatMap((browser) =>
    widths.flatMap((width) => chosen.map((scheme) => ({ browser, width, scheme }))),
  );
}
