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

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** The app logo in greyscale, or null when it can't be loaded. */
async function greyLogo(): Promise<{ src: string; ratio: number } | null> {
  try {
    const logo = await loadImage('/logo.png');
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = Math.round((320 * logo.naturalHeight) / logo.naturalWidth);
    const ctx = canvas.getContext('2d')!;
    ctx.filter = 'grayscale(100%)';
    ctx.drawImage(logo, 0, 0, canvas.width, canvas.height);
    return { src: canvas.toDataURL('image/png'), ratio: canvas.height / canvas.width };
  } catch {
    return null; // keep the plain QR
  }
}

const MM_PER_INCH = 25.4;

/**
 * The size of a QR module, in printer dots, for a QR of at most `qrMm`: a whole
 * number, so every module prints equally wide with sharp edges. The quiet zone
 * may use the `freeMm` of white already around the QR. Null when the modules are
 * so small that rounding would shrink the QR too much.
 */
export function qrModuleDots(modules: number, qrMm: number, dpi: number, quiet: number, freeMm: number): number | null {
  const toDots = (mm: number) => (mm / MM_PER_INCH) * dpi;
  const fits = (n: number) => modules * n + 2 * Math.max(0, quiet * n - toDots(freeMm)) <= toDots(qrMm) + 0.01;
  let n = Math.floor(toDots(qrMm) / modules);
  while (n > 0 && !fits(n)) n--;
  return n >= 3 ? n : null;
}

/**
 * The QR of `text` as a vector drawing placed in the square `box` (mm, from the
 * label's corner), with the logo in the centre. With error correction H (~30%)
 * and a small logo (~26%) the code stays reliably scannable.
 */
async function qrHtml(
  text: string,
  box: { x: number; y: number; size: number },
  opts: { dpi: number; quiet: number; freeMm: number; ecLevel: 'L' | 'M' | 'Q' | 'H'; color: string; logoScale: number | null },
): Promise<string> {
  const { size: n, data } = QRCode.create(text, { errorCorrectionLevel: opts.ecLevel }).modules;
  const dot = MM_PER_INCH / opts.dpi;
  const dots = qrModuleDots(n, box.size, opts.dpi, opts.quiet, opts.freeMm);
  const module = dots
    ? dots * dot
    : Math.min(box.size / n, (box.size + 2 * opts.freeMm) / (n + 2 * opts.quiet));
  const side = module * n;
  // Centred in its box, then moved onto the nearest dot.
  const snap = (mm: number) => (dots ? Math.round(mm / dot) * dot : mm);
  const left = snap(box.x + (box.size - side) / 2);
  const top = snap(box.y + (box.size - side) / 2);

  let path = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!data[y * n + x]) continue;
      const from = x;
      while (x + 1 < n && data[y * n + x + 1]) x++;
      path += `M${from} ${y}h${x + 1 - from}v1h${from - x - 1}z`;
    }
  }

  let logoImg = '';
  let logoBack = '';
  const logo = opts.logoScale === null ? null : await greyLogo();
  if (logo && opts.logoScale !== null) {
    const w = n * (opts.logoScale / 100);
    const h = w * logo.ratio;
    const pad = n * 0.02;
    logoBack = `<rect x="${(n - w) / 2 - pad}" y="${(n - h) / 2 - pad}" width="${w + pad * 2}" height="${h + pad * 2}" rx="${(h + pad * 2) * 0.22}" fill="#fff"/>`;
    const pct = (v: number) => `${((v / n) * 100).toFixed(3)}%`;
    logoImg = `<img alt="" src="${logo.src}" style="position:absolute;left:${pct((n - w) / 2)};top:${pct((n - h) / 2)};width:${pct(w)};height:${pct(h)}" />`;
  }
  const mm = (v: number) => `${v.toFixed(4)}mm`;
  return `<div class="qr" style="position:absolute;left:${mm(left)};top:${mm(top)};width:${mm(side)};height:${mm(side)}"><svg role="img" aria-label="QR ${escapeHtml(text)}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" style="display:block;width:100%;height:100%"><path d="${path}" fill="${opts.color}"/>${logoBack}</svg>${logoImg}</div>`;
}

/**
 * Pick a font size (mm) so a name-only label fills the given text column without
 * clipping: bounded both by the longest word (must fit one line) and by the
 * total length (must fit the area). Generalises to any label/column size.
 */
function fitNameFontMm(name: string, colW: number, colH: number): number {
  const charW = 0.55, lineH = 1.25; // approx Inter metrics relative to font size
  const len = Math.max(name.length, 1);
  const longest = name.split(/\s+/).reduce((m, w) => Math.max(m, w.length), 1);
  const byWord = colW / (charW * longest); // longest word fits on a line
  const byArea = Math.sqrt((colW * colH * 0.82) / (charW * lineH * len)); // total text fits the area
  return Math.max(1.6, Math.min(4, byWord, byArea));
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

type TextScale = { code: number; name: number };

/**
 * How much the texts of a QR label must shrink (1 = not at all) to fit a column
 * `colH` mm tall. First each text alone, so that its longest word stays on one
 * line ("MECCANIC / O"), then both together if they are too tall. The real
 * document is laid out in a hidden frame, so wrapping and fonts are exactly
 * those of the print; `render` builds it for given scales. Below `min` the text
 * would be unreadable: there the label cuts it instead.
 */
function fitTexts(W: number, H: number, colH: number, min: number, render: (scale: TextScale) => string): TextScale {
  const words: TextScale = { code: 1, name: 1 };
  const frame = document.createElement('iframe');
  frame.style.cssText = `position:fixed;left:-9999px;top:0;border:0;visibility:hidden;width:${W}mm;height:${H}mm`;
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument;
    if (!doc) return words;
    const layout = (scale: TextScale) => {
      doc.open();
      doc.write(render(scale));
      doc.close();
    };

    layout(words);
    for (const key of ['code', 'name'] as const) {
      const el = doc.querySelector<HTMLElement>(`.${key}`);
      if (!el) continue;
      el.style.overflowWrap = 'normal';
      el.style.textAlign = 'left'; // overflow on the left would not be measured
      const ratio = el.clientWidth / el.scrollWidth;
      // A very long word would make the text tiny: better broken.
      if (ratio < 1 && ratio >= 0.65) words[key] = ratio * 0.98;
    }

    const at = (k: number): TextScale => ({ code: words.code * k, name: words.name * k });
    const maxH = (colH * 96) / 25.4 + 0.5; // CSS px, with half a pixel for rounding
    const fits = (k: number) => {
      layout(at(k));
      const info = doc.querySelector<HTMLElement>('.info');
      if (!info) return true;
      info.style.maxHeight = 'none';
      return info.getBoundingClientRect().height <= maxH;
    };
    if (fits(1)) return words;
    let lo = Math.min(min, 1);
    let hi = 1;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    return at(lo);
  } finally {
    frame.remove();
  }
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
      .code { font-weight: 700; line-height: 1.05; letter-spacing: 0.01em; overflow-wrap: anywhere; }
      .name { font-weight: 500; line-height: 1.2;
              overflow-wrap: anywhere; /* break over-long words instead of clipping */ }
      /* When the name is the only text (no code), it fills the column. */
      .name.only { font-weight: 600; }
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
    const colW = Math.max(W - pad * 2 - qrMm - gap, 6);
    const colH = H - pad * 2;
    const nameOnly = !showCode;
    const nameSize = nameOnly && (prefs.nameAutoFit ?? true) ? fitNameFontMm(spec.name ?? '', colW, colH) : nameMm;
    const info = (k: TextScale) => `<div class="info" style="flex:1;width:${colW}mm;text-align:${align}">${
      showCode ? `<div class="code mono" style="font-size:${(codeMm * k.code).toFixed(3)}mm;color:${color}">${escapeHtml(spec.code)}</div>` : ''
    }${
      showName
        ? `<div class="name sans${nameOnly ? ' only' : ''}" style="font-size:${(nameSize * k.name).toFixed(3)}mm;color:${color}${showCode ? `;margin-top:${(1.2 * k.name).toFixed(3)}mm` : ''}">${escapeHtml(spec.name ?? '')}</div>`
        : ''
    }</div>`;
    // Holds the place of the QR, which is drawn on top on the printer's dots.
    const slot = `<div style="width:${qrMm}mm;height:${qrMm}mm;flex:0 0 ${qrMm}mm"></div>`;
    const edge = prefs.border ? 0.2 : 0; // positions count from inside the border
    const qr = await qrHtml(
      spec.code,
      { x: (prefs.qrPosition === 'right' ? W - pad - qrMm : pad) - edge, y: (H - qrMm) / 2 - edge, size: qrMm },
      {
        dpi: prefs.dpi ?? 203,
        quiet: prefs.qrMarginModules ?? 1,
        freeMm: Math.min(pad, gap),
        ecLevel: prefs.qrEcLevel ?? 'H',
        color: prefs.qrColor ?? '#000000',
        logoScale: prefs.logoInQr ? (prefs.qrLogoScale ?? 26) : null,
      },
    );
    const body = (qr: string, k: TextScale) => `<div class="label" style="width:${W}mm;height:${H}mm;padding:${pad}mm;gap:${gap}mm${
      prefs.qrPosition === 'right' ? ';flex-direction:row-reverse' : ''
    }${border}">${slot}${info(k)}${qr}</div>`;
    // Long codes and names keep all their text: they just get smaller.
    const largest = Math.max(showCode ? codeMm : 0, showName ? nameSize : 0, 0.8);
    const scale = fitTexts(W, H, colH - (prefs.border ? 0.4 : 0), 0.8 / largest, (k) => labelDoc(W, H, spec.code, body('', k)));
    return labelDoc(W, H, spec.code, body(qr, scale));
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
  const img = doc.querySelector('img');
  if (img && !img.complete) img.onload = fire; // wait for the QR to decode, else blank
  else setTimeout(fire, 50);
}

/** Builds and immediately prints a label (no preview). */
export async function printLabel(spec: LabelSpec, prefs: LabelPrefs = DEFAULT_LABEL_PREFS): Promise<void> {
  printLabelHtml(await buildLabelHtml(spec, prefs), prefs);
}
