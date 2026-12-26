import QRCode from 'qrcode';

export type LabelSpec = {
  code: string;
  name?: string;
  /** Structural: a QR-type label (component, slot) vs a text-only label (root
   *  location). The QR itself can still be turned off globally via LabelPrefs. */
  qr?: boolean;
};

/** User-configurable print-label styling (persisted in preferences). */
export interface LabelPrefs {
  /** Label size in millimetres. */
  widthMm: number;
  heightMm: number;
  /** Printer resolution in dots per inch: the QR is drawn on its dots. */
  dpi: number;
  /** Safe inner margin (padding) in millimetres on every side. */
  marginMm: number;
  /** Include the QR on QR-type labels. */
  qrEnabled: boolean;
  /** Side the QR sits on. */
  qrPosition: 'left' | 'right';
  /** QR square size in millimetres. */
  qrSizeMm: number;
  /** Error-correction level: L 7% · M 15% · Q 25% · H 30% (H needed for a logo). */
  qrEcLevel: 'L' | 'M' | 'Q' | 'H';
  /** Quiet-zone width around the QR, in modules. */
  qrMarginModules: number;
  /** Module (foreground) colour as #rrggbb. */
  qrColor: string;
  /** Print the human-readable code text. */
  showCode: boolean;
  /** Print the name text. */
  showName: boolean;
  /** Composite the app logo in the QR centre. */
  logoInQr: boolean;
  /** Logo size as a percentage of the QR width (when logoInQr). */
  qrLogoScale: number;
  /** Space between the QR and the text column, in millimetres. */
  gapMm: number;
  /** Horizontal alignment of the text column. */
  textAlign: 'left' | 'center' | 'right';
  /** Text colour as #rrggbb (code + name). */
  textColor: string;
  /** Code text size in millimetres (QR labels; text-only ones fill the label). */
  codeFontMm: number;
  /** Name text size in millimetres (when shown alongside the code). */
  nameFontMm: number;
  /** Auto-fit the name to the column when it's the only text (no code). */
  nameAutoFit: boolean;
  /** Draw a thin border around the label. */
  border: boolean;
}

export const DEFAULT_LABEL_PREFS: LabelPrefs = {
  widthMm: 50,
  heightMm: 30,
  dpi: 203,
  marginMm: 2,
  qrEnabled: true,
  qrPosition: 'left',
  qrSizeMm: 26,
  qrEcLevel: 'H',
  qrMarginModules: 1,
  qrColor: '#000000',
  showCode: true,
  showName: true,
  logoInQr: true,
  qrLogoScale: 26,
  gapMm: 2,
  textAlign: 'left',
  // Pure black: a thermal head has no greys and would print #111 as a pattern of dots.
  textColor: '#000000',
  codeFontMm: 3.6,
  nameFontMm: 2.5,
  nameAutoFit: true,
  border: false,
};

const clampNum = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/**
 * The "PE" logo redrawn in solid shapes: a thermal head has no greys, and the
 * metallic one came out as a cloud of dots at this size (about 50 dots wide).
 */
const LOGO = {
  w: 378,
  h: 256,
  e: 'M190 4H374L363 58H248V90H352L341 136H248V168H356L342 236H118V172H190Z',
  p: 'M46 4H134C182 4 206 36 206 78C206 134 168 168 118 168H94L98 218L6 250L20 38Q22 4 46 4ZM82 48L78 118H112C140 118 158 102 158 80C158 58 146 48 126 48Z',
};

const MM_PER_INCH = 25.4;

/** A QR module is never printed smaller than this, in mm: it stays easy to scan. */
const MIN_MODULE_MM = 0.6;

/** The QR drawn with modules of a given size, and the room it takes on the label. */
interface QrSize {
  moduleMm: number;
  /** Side of the square to keep free: the code, plus the quiet zone the margins don't give. */
  boxMm: number;
}

/**
 * The sizes a QR of at most `qrMm` can have, largest first. A module is a whole
 * number of printer dots, so all of them print equally wide with sharp edges.
 * The quiet zone may use the `freeMm` of white already around the QR. When the
 * modules are so small that rounding would shrink the QR too much, the only size
 * is the exact one.
 */
export function qrSizes(modules: number, qrMm: number, dpi: number, quiet: number, freeMm: number): QrSize[] {
  const dot = MM_PER_INCH / dpi;
  const box = (moduleMm: number) => modules * moduleMm + 2 * Math.max(0, quiet * moduleMm - freeMm);
  let dots = Math.floor(qrMm / modules / dot + 1e-3);
  while (dots > 0 && box(dots * dot) > qrMm + 1e-3) dots--;
  if (dots < 3) {
    return [{ moduleMm: Math.min(qrMm / modules, (qrMm + 2 * freeMm) / (modules + 2 * quiet)), boxMm: qrMm }];
  }
  const sizes: QrSize[] = [];
  do sizes.push({ moduleMm: dots * dot, boxMm: box(dots * dot) });
  while (--dots * dot >= MIN_MODULE_MM);
  return sizes;
}

/**
 * The QR of `text` as a vector drawing placed in the square `box` (mm, from the
 * label's corner), with the logo in the centre, in place of a rectangle of whole
 * modules. With error correction H (~30%) and a small logo (~26%) the code stays
 * reliably scannable.
 */
function qrHtml(
  text: string,
  { size: n, data }: QRCode.QRCode['modules'],
  box: { x: number; y: number; size: number },
  opts: { dpi: number; moduleMm: number; color: string; logoScale: number | null },
): string {
  const side = opts.moduleMm * n;
  // Centred in its box, then moved onto the nearest dot.
  const dot = MM_PER_INCH / opts.dpi;
  const snap = (mm: number) => Math.round(mm / dot) * dot;
  const left = snap(box.x + (box.size - side) / 2);
  const top = snap(box.y + (box.size - side) / 2);

  // The logo stands in a clear area of whole modules, odd like the QR's side so
  // that it is centred: no module is left cut in half around it.
  const odd = (v: number) => 2 * Math.round((v - 1) / 2) + 1;
  let logo = '';
  let clearW = 0;
  let clearH = 0;
  if (opts.logoScale !== null) {
    const air = 0.4; // modules of white around the logo
    clearW = Math.min(odd(n * (opts.logoScale / 100) + air * 2), n - 16); // never over the corner squares
    const ratio = LOGO.h / LOGO.w;
    clearH = odd((clearW - air * 2) * ratio + air * 2);
    const w = Math.min(clearW - air * 2, (clearH - air * 2) / ratio);
    const k = w / LOGO.w;
    logo = `<g transform="translate(${((n - w) / 2).toFixed(3)} ${((n - LOGO.h * k) / 2).toFixed(3)}) scale(${k.toFixed(5)})" fill="${opts.color}" shape-rendering="geometricPrecision"><path d="${LOGO.e}"/><path d="${LOGO.p}" fill-rule="evenodd" stroke="#fff" stroke-width="52" stroke-linejoin="round" paint-order="stroke"/></g>`;
  }
  const dark = (x: number, y: number) =>
    !!data[y * n + x] && !(Math.abs(x - (n - 1) / 2) < clearW / 2 && Math.abs(y - (n - 1) / 2) < clearH / 2);

  let path = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!dark(x, y)) continue;
      const from = x;
      while (x + 1 < n && dark(x + 1, y)) x++;
      path += `M${from} ${y}h${x + 1 - from}v1h${from - x - 1}z`;
    }
  }

  const mm = (v: number) => `${v.toFixed(4)}mm`;
  return `<div class="qr" style="position:absolute;left:${mm(left)};top:${mm(top)};width:${mm(side)};height:${mm(side)}"><svg role="img" aria-label="QR ${escapeHtml(text)}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" style="display:block;width:100%;height:100%"><path d="${path}" fill="${opts.color}"/>${logo}</svg></div>`;
}

const MONO = '"JetBrains Mono", "Roboto Mono", "SF Mono", "DejaVu Sans Mono", ui-monospace, Menlo, Consolas, monospace';
const SANS = '"Inter", "Roboto", system-ui, -apple-system, "Segoe UI", sans-serif';

/** The ink box of a text for a font size of 1, measured with the fonts of this PC. */
function measureInk(text: string, weight: number, family: string): { w: number; up: number; down: number } {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return { w: text.length * 0.62, up: 0.75, down: 0.22 };
  ctx.font = `${weight} 200px ${family}`;
  const m = ctx.measureText(text);
  return {
    w: Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / 200,
    up: m.actualBoundingBoxAscent / 200,
    down: Math.max(m.actualBoundingBoxDescent, 0) / 200,
  };
}

/**
 * A text-only label: the code and, below, the name, as large as the label
 * allows. Each line fills the width; if together they are too tall, both shrink.
 */
function textLabelSvg(W: number, H: number, margin: number, color: string, code?: string, name?: string): string {
  const w = W - margin * 2;
  const h = H - margin * 2;
  const lines = [
    code ? { text: code, weight: 800, family: MONO, ...measureInk(code, 800, MONO) } : null,
    name ? { text: name, weight: 600, family: SANS, ...measureInk(name, 600, SANS) } : null,
  ].filter((l) => l !== null);
  if (lines.length === 0) return '';
  const sizes = lines.map((l) => w / l.w);
  // The code stays the main text, even next to a very short name.
  if (lines.length === 2) sizes[1] = Math.min(sizes[1], sizes[0] * 0.6);
  const gap = lines.length === 2 ? h * 0.1 : 0;
  const inkHeight = lines.reduce((sum, l, i) => sum + (l.up + l.down) * sizes[i], 0);
  const scale = Math.min(1, (h - gap) / inkHeight);
  let y = (H - inkHeight * scale - gap) / 2;
  const texts = lines.map((l, i) => {
    const size = sizes[i] * scale;
    const baseline = y + l.up * size;
    y = baseline + l.down * size + gap;
    return `<text x="${W / 2}" y="${baseline.toFixed(3)}" text-anchor="middle" font-size="${size.toFixed(3)}" font-weight="${l.weight}" fill="${color}" class="${l.family === MONO ? 'mono' : 'sans'}">${escapeHtml(l.text)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" style="display:block;width:${W}mm;height:${H}mm">${texts.join('')}</svg>`;
}

interface TextStyle {
  text: string;
  weight: number;
  family: string;
  /** The largest size, in mm (the one in Preferences). */
  maxMm: number;
  lineHeight: number;
  /** Where the text may go to a new line: after the "-" of a code, at the spaces of a name. */
  breakAt: 'dash' | 'space';
}
interface TextLayout {
  lines: string[];
  sizeMm: number;
  /** 1, or less when the lines read badly. */
  quality: number;
}

/** Size of a text relative to its maximum below which a very long word is broken instead. */
const MIN_WORD_SCALE = 0.55;

/**
 * Every sensible way to write a text in a column `colW` mm wide: on one line, on
 * two… each with the breaks that allow the largest size. The widths are measured
 * with the fonts of this PC, and the label is then written with those very lines.
 */
function textLayouts(t: TextStyle, colW: number): TextLayout[] {
  const cache = new Map<string, number>();
  const width = (text: string) => {
    let w = cache.get(text);
    if (w === undefined) cache.set(text, (w = measureInk(text, t.weight, t.family).w));
    return w;
  };
  // The parts that stay whole, each with what joins it to the one before.
  const longest = colW / (t.maxMm * MIN_WORD_SCALE);
  const units: { text: string; glue: string }[] = [];
  let broken = false;
  for (const word of t.breakAt === 'dash' ? t.text.split(/(?<=[-/_ ])/) : t.text.trim().split(/\s+/)) {
    const pieces = Math.ceil(width(word) / longest);
    const size = Math.ceil(word.length / pieces);
    if (pieces > 1) broken = true;
    for (let i = 0; i < word.length; i += size) {
      units.push({ text: word.slice(i, i + size), glue: i === 0 && t.breakAt === 'space' ? ' ' : '' });
    }
  }
  const count = units.length;
  const line = (from: number, to: number) =>
    units.slice(from, to).map((u, i) => (i === 0 ? '' : u.glue) + u.text).join('').trimEnd();
  const w = units.map((_, from) => units.map((__, i) => (i < from ? 0 : width(line(from, i + 1)))));

  const layouts: TextLayout[] = [];
  for (let L = 1; L <= Math.min(count, 12); L++) {
    // best[i]: the first i units on the lines so far, as [widest line, unevenness, breaks].
    // The widest line decides the size; among equals, the most even lines win.
    const place = (limit: number) => {
      let best: ([number, number, number[]] | null)[] = [[0, 0, []], ...units.map(() => null)];
      for (let l = 0; l < L; l++) {
        const next: typeof best = Array(count + 1).fill(null);
        for (let from = 0; from < count; from++) {
          const b = best[from];
          if (!b) continue;
          for (let to = from + 1; to <= count; to++) {
            const lw = w[from][to - 1];
            const widest = Math.max(b[0], lw, limit);
            const uneven = b[1] + (limit ? (limit - lw) ** 2 : 0);
            const old = next[to];
            if (!old || widest < old[0] - 1e-6 || (widest < old[0] + 1e-6 && uneven < old[1])) next[to] = [widest, uneven, [...b[2], to]];
          }
        }
        best = next;
      }
      return best[count]!;
    };
    // 1.5% of slack: the page and the canvas may round the glyphs differently.
    const room = colW * 0.985;
    const widest = Math.max(place(0)[0], room / t.maxMm);
    const ends = place(widest)[2];
    const lines = ends.map((end, i) => line(i === 0 ? 0 : ends[i - 1], end));
    const widths = lines.map(width);
    // "D-" or "0603" alone on a line wastes it and reads badly.
    const stub = Math.min(...widths) < Math.max(...widths) * 0.36;
    layouts.push({ lines, sizeMm: room / widest, quality: (stub ? 0.8 : 1) * (broken ? 0.6 : 1) });
  }
  return layouts;
}

/** Space between code and name, relative to the size of the name. */
const NAME_GAP = 0.5;

/**
 * Chooses the lines and the sizes of the texts next to the QR, so that they are
 * as large as possible in a column of `colW` × `colH` mm and none is cut. The
 * score is 1 when all have the size chosen in Preferences.
 */
function fitTexts(texts: TextStyle[], colW: number, colH: number): { score: number; layouts: TextLayout[] } {
  if (texts.length === 0) return { score: 1, layouts: [] };
  const [first, second] = texts.map((t) => textLayouts(t, colW));
  let best = { score: 0, layouts: [] as TextLayout[] };
  for (const a of first) {
    for (const b of second ?? [null]) {
      const layouts = b ? [a, b] : [a];
      // The code stays the main text.
      const sizes = b ? [a.sizeMm, Math.min(b.sizeMm, a.sizeMm * Math.max(0.85, texts[1].maxMm / texts[0].maxMm))] : [a.sizeMm];
      const height = sizes.reduce((h, mm, i) => h + mm * (layouts[i].lines.length * texts[i].lineHeight + (i ? NAME_GAP : 0)), 0);
      const k = Math.min(1, colH / height);
      const score = layouts.reduce((p, l, i) => p * ((sizes[i] * k) / texts[i].maxMm) * l.quality, 1);
      if (score > best.score + 1e-6) {
        best = { score, layouts: layouts.map((l, i) => ({ ...l, sizeMm: sizes[i] * k })) };
      }
    }
  }
  return best;
}

/** The shared HTML document shell (page size + font/layout CSS). */
function labelDoc(widthMm: number, heightMm: number, title: string, body: string): string {
  return `<!doctype html><html><head><title>${escapeHtml(title)}</title>
    <style>
      @page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
      * { box-sizing: border-box; }
      html, body { margin: 0;
        /* Crisp, high-contrast glyphs for both the screen preview and the printer. */
        -webkit-font-smoothing: antialiased; text-rendering: geometricPrecision; }
      /* Monospace stack with a true tabular, high-legibility face first. */
      .mono { font-family: ${MONO};
        font-feature-settings: "tnum" 1, "zero" 1; font-variant-ligatures: none; }
      .sans { font-family: ${SANS}; }
      /* Whatever happens, nothing may spill over onto a second label. */
      .label { display: flex; align-items: center; overflow: hidden; position: relative; }
      .info { min-width: 0; max-height: 100%; overflow: hidden; }
      .info > div { white-space: pre; }
    </style></head><body>${body}</body></html>`;
}

/**
 * Builds the full HTML document for a thermal label, honouring the user's
 * LabelPrefs (size, QR on/off + side + size, which texts to print, logo). The
 * exact same document drives the on-screen preview and the print, so what the
 * user sees is what prints.
 */
export async function buildLabelHtml(spec: LabelSpec, prefs: LabelPrefs = DEFAULT_LABEL_PREFS): Promise<string> {
  const W = clampNum(prefs.widthMm, 20, 120);
  const H = clampNum(prefs.heightMm, 15, 120);
  // Configurable safe margin; never larger than half the smallest side.
  const pad = clampNum(prefs.marginMm ?? 2, 0, Math.min(W, H) / 2 - 1);
  const gap = clampNum(prefs.gapMm ?? 2, 0, Math.max(W - pad * 2 - 8, 0));
  const useQr = spec.qr !== false && prefs.qrEnabled;
  const showCode = prefs.showCode;
  const showName = prefs.showName && !!spec.name;
  const color = prefs.textColor ?? '#000000';
  const align = prefs.textAlign ?? 'left';
  const codeMm = clampNum(prefs.codeFontMm ?? 3.6, 1.2, 12);
  const nameMm = clampNum(prefs.nameFontMm ?? 2.5, 1, 12);
  // Optional border, inside the W×H box (box-sizing: border-box) so it never
  // grows the label past its physical size.
  const border = prefs.border ? `;border:0.2mm solid ${color}` : '';

  if (useQr) {
    const qrMm = clampNum(prefs.qrSizeMm, 8, Math.min(H - pad * 2, W - pad * 2 - 8));
    const colH = H - pad * 2;
    // Alone, the name may grow to fill the column.
    const nameMax = !showCode && (prefs.nameAutoFit ?? true) ? Math.max(nameMm, 6) : nameMm;
    const texts: TextStyle[] = [];
    if (showCode) texts.push({ text: spec.code, weight: 700, family: MONO, maxMm: codeMm, lineHeight: 1.05, breakAt: 'dash' });
    if (showName) texts.push({ text: spec.name ?? '', weight: showCode ? 500 : 600, family: SANS, maxMm: nameMax, lineHeight: 1.2, breakAt: 'space' });
    // A long text gets some of the width of the QR, as long as it gains more than
    // the QR loses; a short one leaves the QR as large as it can be.
    const modules = QRCode.create(spec.code, { errorCorrectionLevel: prefs.qrEcLevel ?? 'H' }).modules;
    const dpi = prefs.dpi ?? 203;
    const edge = prefs.border ? 0.2 : 0; // positions count from inside the border
    const sizes = qrSizes(modules.size, qrMm, dpi, prefs.qrMarginModules ?? 1, Math.min(pad, gap));
    const [best] = sizes
      .map((size) => {
        const colW = Math.max(W - pad * 2 - edge * 2 - size.boxMm - gap, 6);
        const text = fitTexts(texts, colW, colH - edge * 2);
        return { ...size, colW, layouts: text.layouts, score: text.score * (size.moduleMm / sizes[0].moduleMm) };
      })
      .sort((a, b) => b.score - a.score);
    const info = `<div class="info" style="flex:1;width:${best.colW}mm;text-align:${align};color:${color}">${best.layouts
      .map((l, i) => {
        const t = texts[i];
        const mono = t.family === MONO;
        return `<div class="${mono ? 'code mono' : 'name sans'}" style="font-size:${l.sizeMm.toFixed(3)}mm;font-weight:${t.weight};line-height:${t.lineHeight}${i ? `;margin-top:${NAME_GAP}em` : ''}">${l.lines.map(escapeHtml).join('<br>')}</div>`;
      })
      .join('')}</div>`;
    // Holds the place of the QR, which is drawn on top on the printer's dots.
    const slot = `<div style="width:${best.boxMm}mm;height:${best.boxMm}mm;flex:0 0 ${best.boxMm}mm"></div>`;
    const qr = qrHtml(
      spec.code,
      modules,
      {
        x: (prefs.qrPosition === 'right' ? W - pad - best.boxMm : pad) - edge,
        y: (H - best.boxMm) / 2 - edge,
        size: best.boxMm,
      },
      {
        dpi,
        moduleMm: best.moduleMm,
        color: prefs.qrColor ?? '#000000',
        logoScale: prefs.logoInQr ? (prefs.qrLogoScale ?? 26) : null,
      },
    );
    const body = `<div class="label" style="width:${W}mm;height:${H}mm;padding:${pad}mm;gap:${gap}mm${
      prefs.qrPosition === 'right' ? ';flex-direction:row-reverse' : ''
    }${border}">${slot}${info}${qr}</div>`;
    return labelDoc(W, H, spec.code, body);
  }

  // Text-only label (e.g. root locations): the text fills the whole label.
  const svg = textLabelSvg(W, H, Math.max(pad, prefs.border ? 1 : 0.5), color, showCode ? spec.code : undefined, showName ? spec.name : undefined);
  const body = `<div class="label" style="width:${W}mm;height:${H}mm;${border.slice(1)}"><div style="position:absolute;inset:${prefs.border ? '-0.2mm' : '0'}">${svg}</div></div>`;
  return labelDoc(W, H, spec.code, body);
}

/**
 * Prints a label document. On the desktop it prints **silently** to the default
 * printer via the Electron bridge (no system print dialog). In a plain browser
 * — or if silent printing fails — it falls back to the dialog-based print
 * through a hidden <iframe> (window.open is blocked in the Electron shell).
 */
export function printLabelHtml(html: string, size: { widthMm: number; heightMm: number }): void {
  const bridge = typeof window !== 'undefined' ? window.partengine : undefined;
  if (bridge?.print?.label) {
    bridge.print
      .label(html, { widthMm: size.widthMm, heightMm: size.heightMm })
      .then((r) => { if (!r?.ok) browserPrintHtml(html); }) // fall back to the dialog
      .catch(() => browserPrintHtml(html));
    return;
  }
  browserPrintHtml(html);
}

/** Dialog-based print via a hidden <iframe> (browser fallback). */
function browserPrintHtml(html: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(html);
  doc.close();

  const win = iframe.contentWindow!;
  const fire = () => {
    win.focus();
    win.print();
    setTimeout(() => iframe.remove(), 500);
  };
  setTimeout(fire, 50);
}

/** Builds and immediately prints a label (no preview). */
export async function printLabel(spec: LabelSpec, prefs: LabelPrefs = DEFAULT_LABEL_PREFS): Promise<void> {
  printLabelHtml(await buildLabelHtml(spec, prefs), prefs);
}
