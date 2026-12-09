// A chart's drawing as a PNG file, the colours it is drawn in now. The drawing takes its colours
// from the page's variables and its stylesheet, which a saved SVG would not carry, so each
// element's computed paint is written onto a copy before it is serialised and drawn on a canvas.

const PAINT = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'text-anchor',
  'dominant-baseline',
  'visibility',
  'display',
] as const;

/** The drawing as SVG text with every element's computed paint written on it. */
export function svgAsDrawn(svg: SVGSVGElement): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const live = [svg, ...svg.querySelectorAll('*')];
  const written = [copy, ...copy.querySelectorAll('*')];
  live.forEach((element, n) => {
    const style = getComputedStyle(element);
    const target = written[n] as SVGElement | undefined;
    if (!target) return;
    for (const name of PAINT) target.style.setProperty(name, style.getPropertyValue(name));
  });
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const page = getComputedStyle(svg.closest('figure') ?? svg).backgroundColor;
  const paper = isTransparent(page) ? canvasBackground() : page;
  if (paper !== '') {
    const back = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    back.setAttribute('width', '100%');
    back.setAttribute('height', '100%');
    back.setAttribute('fill', paper);
    copy.insertBefore(back, copy.firstChild);
  }
  return new XMLSerializer().serializeToString(copy);
}

/** Whether a computed colour paints nothing. The browser reports no paint as a zero alpha. */
const isTransparent = (colour: string): boolean =>
  colour === 'transparent' || /^rgba\([^,]+,[^,]+,[^,]+,\s*0\s*\)$/.test(colour);

/**
 * The colour behind the page, for a drawing whose own frame is transparent: the page's neutral
 * token as the browser resolves it, so the PNG is drawn on the value the page draws. Empty when
 * the token is not loaded.
 */
function canvasBackground(): string {
  const back = getComputedStyle(document.body).backgroundColor;
  if (!isTransparent(back)) return back;
  return getComputedStyle(document.documentElement).getPropertyValue('--colour-neutral-0').trim();
}

/** The PNG of `svg` at twice its size, as the bytes of a file. */
export async function chartPng(svg: SVGSVGElement): Promise<Uint8Array<ArrayBuffer>> {
  const scale = 2;
  const { width, height } = svg.getBoundingClientRect();
  const url = URL.createObjectURL(
    new Blob([svgAsDrawn(svg)], { type: 'image/svg+xml;charset=utf-8' })
  );
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('A canvas has no 2d context');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('The drawing could not be written as a PNG');
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
