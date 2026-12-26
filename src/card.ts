import type { Browsers } from './browsers.ts';
import { compare } from './compare.ts';
import { decodePng } from './png.ts';
import type { BrowserName } from './settings.ts';

const families = ['sans-serif', 'serif', 'monospace', 'system-ui', 'Arial', 'Georgia'];
const words = 'Hamburgefonstiv 0123456789 &amp; fi ffl';

const page = `<!doctype html><meta charset="utf-8"><title>card</title><style>
body { margin: 8px; color: #222; background: #fff; }
p { margin: 4px 0; font-size: 15px; }
b { display: inline-block; width: 60px; height: 30px; margin: 4px; }
</style>
${families.map((family) => `<p style="font-family: ${family}">${words} <i>${words}</i></p>`).join('\n')}
<p>\u65e5\u672c\u8a9e \u0627\u0644\u0639\u0631\u0628\u064a\u0629 \u0395\u03bb\u03bb\u03b7\u03bd\u03b9\u03ba\u03ac \u{1f600}</p>
<b style="border-radius: 12px; background: linear-gradient(#08c, #f60)"></b>
<b style="border-radius: 50%; box-shadow: 0 2px 8px #0008"></b>
<b style="transform: rotate(12deg); border: 1px solid #a00"></b>
<input type="checkbox" checked><button>Button</button>`;

/** Draws a page with text, colours and shapes, to see how this machine draws. */
export async function drawCard(browsers: Browsers, name: BrowserName): Promise<Buffer> {
  const browser = await browsers.get(name);
  const context = await browser.newContext({ viewport: { width: 640, height: 400 } });
  try {
    const card = await context.newPage();
    await card.setContent(page);
    return await card.screenshot({ animations: 'disabled' });
  } finally {
    await context.close();
  }
}

/** Whether two machines draw the same. When they do not, every picture would differ. */
export function drawsTheSame(one: Buffer, other: Buffer): boolean {
  return one.equals(other) || compare(decodePng(one), decodePng(other)).length === 0;
}
