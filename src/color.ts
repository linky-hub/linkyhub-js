// Ported from Linky Hub's packages/shared/src/color.ts (grammar only): the same colours the API accepts.
// Colour fields are marked `format: "color"` in the block JSON Schemas.

export const COLOR_HELP =
  'Use a colour like #4f46e5, #4f46e580 (with transparency), rgb(79 70 229 / 50%), hsl(243 75% 59%), oklch(0.51 0.23 277) or a name like white.';

/** The characters a colour may contain; the strict per-format check runs on top (see colorSchema). */
export const COLOR_SHAPE = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]+(?:\([0-9a-zA-Z.%+\-/,\s]*\))?)$/;

// prettier-ignore
const NAMED: Record<string, string> = Object.fromEntries(
  ('aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 ' +
    'blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 ' +
    'chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b ' +
    'darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b ' +
    'darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a ' +
    'darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 ' +
    'darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff ' +
    'firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff ' +
    'gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 ' +
    'indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 ' +
    'lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 ' +
    'lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa ' +
    'lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 ' +
    'linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 ' +
    'mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc ' +
    'mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead ' +
    'navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 ' +
    'palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 ' +
    'peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f ' +
    'royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d ' +
    'silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f ' +
    'steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 ' +
    'white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32 transparent 00000000')
    .split(' ')
    .reduce<[string, string][]>((pairs, word, i, all) => (i % 2 ? pairs : [...pairs, [word, `#${all[i + 1]}`]]), []),
);

export const CSS_COLOR_NAMES = Object.keys(NAMED);

type Kind = 'n' | 'np' | 'h'; // number, number or %, hue (number or angle)
const SPECS: Record<string, { args: Kind[]; legacy?: 'rgb' | 'hsl' }> = {
  rgb: { args: ['np', 'np', 'np'], legacy: 'rgb' },
  rgba: { args: ['np', 'np', 'np'], legacy: 'rgb' },
  hsl: { args: ['h', 'np', 'np'], legacy: 'hsl' },
  hsla: { args: ['h', 'np', 'np'], legacy: 'hsl' },
  hwb: { args: ['h', 'np', 'np'] },
  lab: { args: ['np', 'np', 'np'] },
  lch: { args: ['np', 'np', 'h'] },
  oklab: { args: ['np', 'np', 'np'] },
  oklch: { args: ['np', 'np', 'h'] },
};

const TOKEN = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(%|deg|rad|grad|turn)?$/;

interface Value {
  n: number;
  unit: string;
}

function value(token: string, kind: Kind): Value | null {
  if (token === 'none') return { n: 0, unit: '' };
  const m = TOKEN.exec(token);
  if (!m) return null;
  const unit = m[2] ?? '';
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  if (unit === '%' ? kind === 'h' : unit && kind !== 'h') return null;
  const turns = { deg: 1, rad: 180 / Math.PI, grad: 0.9, turn: 360 } as Record<string, number>;
  return turns[unit] ? { n: n * turns[unit]!, unit: '' } : { n, unit };
}

/** Splits and type-checks a colour function; null when it breaks the grammar. */
function parseFunction(input: string): { name: string; v: Value[]; alpha: Value | null } | null {
  const m = /^([a-z]+)\((.*)\)$/.exec(input);
  if (!m) return null;
  const spec = SPECS[m[1]!];
  if (!spec) return null;
  const body = m[2]!.trim();
  let parts: string[];
  let alphaToken: string | undefined;
  if (body.includes(',')) {
    if (!spec.legacy || body.includes('/') || body.includes('none')) return null;
    parts = body.split(',').map((p) => p.trim());
    if (parts.length !== 3 && parts.length !== 4) return null;
    if (parts.some((p) => !p || /\s/.test(p))) return null;
    alphaToken = parts[3];
    parts = parts.slice(0, 3);
  } else {
    const [main, alpha, ...rest] = body.split('/');
    if (rest.length) return null;
    parts = main!.trim().split(/\s+/);
    if (alpha !== undefined) {
      alphaToken = alpha.trim();
      if (!alphaToken || /\s/.test(alphaToken)) return null;
    }
  }
  if (parts.length !== 3) return null;
  const v = parts.map((p, i) => value(p, spec.args[i]!));
  if (v.some((x) => !x)) return null;
  const alpha = alphaToken === undefined ? null : value(alphaToken, 'np');
  if (alphaToken !== undefined && !alpha) return null;
  if (body.includes(',')) {
    // Legacy syntax: rgb() is all numbers or all percentages; hsl() wants % saturation and lightness.
    if (spec.legacy === 'rgb' && new Set(v.map((x) => x!.unit)).size !== 1) return null;
    if (spec.legacy === 'hsl' && (v[1]!.unit !== '%' || v[2]!.unit !== '%')) return null;
  }
  return { name: m[1]!, v: v as Value[], alpha };
}

/** Trims, collapses whitespace and lowercases names and functions; hex keeps the creator's case. */
export function normalizeColor(input: string): string {
  const s = input
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\(\s/g, '(')
    .replace(/\s\)/g, ')')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s*\/\s*/g, ' / ');
  return s.startsWith('#') ? s : s.toLowerCase();
}

/** True for any colour the grammar accepts (after normalizeColor). */
export function isColor(input: unknown): input is string {
  if (typeof input !== 'string' || input.length > 120) return false;
  const s = normalizeColor(input);
  if (!COLOR_SHAPE.test(s)) return false;
  if (/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return true;
  if (s === 'currentcolor' || NAMED[s]) return true;
  return parseFunction(s) !== null;
}
