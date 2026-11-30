// Utilidades puras de la sección «Contrato». Sin DOM: se prueban en tests/contracts-tests.html.
// - Ordinales femeninos (PRIMERA, SEGUNDA… SEXAGÉSIMA) y números romanos (I, II, III…).
// - Frases de fecha del documento («En Madrid, a 6 de diciembre de 2026.», vigencia…).
// - Párrafos de «Exponen» y de las cláusulas.
// - Firmas: quién ha firmado, nombres, trazos (limpieza, límites, simplificación, suavizado).
// - Huella del contenido (la misma forma canónica que rumbo.contract_hash en el servidor).
// - Plantillas: rellenar {A}/{B}, huecos «[…]» pendientes y comprobación de su integridad.

import { isValidISODate, parseTimestamp, todayISO } from './format.js';
import { MONTH_NAMES } from './labels.js';

/** Límites del servidor (supabase/schema.sql), en caracteres tras recortar espacios. */
export const LIMITS = Object.freeze({
  title: 120, place: 120, partyName: 80, intro: 6000,
  clauses: 60, clauseTitle: 120, clauseBody: 6000,
  typedName: 80, signature: 20000, payload: 64 * 1024,
});

export const PERSONS = Object.freeze(['a', 'b']);

export const STATUS_LABELS = Object.freeze({
  draft: 'Borrador', signing: 'Pendiente de firma', signed: 'Firmado', rescinded: 'Rescindido',
});
export const STATUS_ICONS = Object.freeze({
  draft: 'pencil', signing: 'clock', signed: 'shieldCheck', rescinded: 'archive',
});

export const LEGAL_NOTE = 'Rumbo deja constancia del texto, de quién lo firmó y cuándo. Es un documento privado '
  + 'entre vosotros: no verifica identidades ni sustituye el asesoramiento de un profesional ni un documento ante notario.';

// ---------- Ordinales y números romanos ----------

const UNITS_FEM = ['', 'primera', 'segunda', 'tercera', 'cuarta', 'quinta', 'sexta', 'séptima', 'octava', 'novena'];
const TENS_FEM = ['', 'décima', 'vigésima', 'trigésima', 'cuadragésima', 'quincuagésima', 'sexagésima'];
const TEENS_FEM = {
  11: 'undécima', 12: 'duodécima', 13: 'decimotercera', 14: 'decimocuarta', 15: 'decimoquinta',
  16: 'decimosexta', 17: 'decimoséptima', 18: 'decimoctava', 19: 'decimonovena',
};

/**
 * Ordinal femenino en minúsculas (para «cláusula …»), del 1 al 69: «primera», «undécima»,
 * «decimotercera», «vigésima primera». Fuera de rango, «70.ª».
 */
export function ordinalFem(n) {
  if (!Number.isInteger(n) || n < 1 || n > 69) return `${n}.ª`;
  if (n < 10) return UNITS_FEM[n];
  if (TEENS_FEM[n]) return TEENS_FEM[n];
  const unit = n % 10;
  const tens = TENS_FEM[Math.floor(n / 10)];
  return unit ? `${tens} ${UNITS_FEM[unit]}` : tens;
}

/** Ordinal en mayúsculas, como en los contratos: «PRIMERA», «DECIMOSÉPTIMA», «VIGÉSIMA PRIMERA». */
export const ordinalFemUpper = (n) => ordinalFem(n).toLocaleUpperCase('es');

const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];

/** 14 → «XIV» (de 1 a 3999; fuera de rango, el número tal cual). */
export function toRoman(n) {
  if (!Number.isInteger(n) || n < 1 || n > 3999) return String(n);
  let rest = n;
  let out = '';
  for (const [value, symbol] of ROMAN) {
    while (rest >= value) { out += symbol; rest -= value; }
  }
  return out;
}

// ---------- Fechas del documento ----------

/** «2026-12-06» → «6 de diciembre de 2026» ('' si no es una fecha válida). */
export function longDate(iso) {
  if (!isValidISODate(iso)) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  return `${d} de ${MONTH_NAMES[m - 1]} de ${y}`;
}

/** Marca de tiempo del servidor → fecha local «AAAA-MM-DD» ('' si no es válida). */
export function localDate(ts) {
  const date = parseTimestamp(ts);
  return date ? todayISO(date) : '';
}

/** Marca de tiempo → «6 de diciembre de 2026 a las 18:42» (hora local; «a la 1:05»). */
export function longDateTime(ts) {
  const date = parseTimestamp(ts);
  if (!date) return '';
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${longDate(todayISO(date))} a ${hours === 1 ? 'la' : 'las'} ${hours}:${minutes}`;
}

/**
 * Encabezado con lugar y fecha: «En Madrid, a 6 de diciembre de 2026.». Sin fecha (aún falta
 * alguna firma): «En Madrid, a fecha de la última firma.». Sin lugar: «A 6 de diciembre de 2026.».
 */
export function placeDateLine(place, iso) {
  const where = String(place ?? '').trim();
  const when = isValidISODate(iso) ? `a ${longDate(iso)}` : 'a fecha de la última firma';
  return where ? `En ${where}, ${when}.` : `${when[0].toLocaleUpperCase('es')}${when.slice(1)}.`;
}

// ---------- Fórmulas fijas del documento, por versiones ----------
//
// Lo que el documento añade al texto de la pareja (REUNIDOS, capacidad, vigencia, fórmula de
// cierre, rescisión…) no se guarda con el contrato: lo genera este código. Cada contrato guarda
// la versión de estas fórmulas con la que se creó (doc_format, que entra en su huella y ya no
// cambia) y se pinta siempre con ella: cambiar la redacción no reescribe lo ya firmado.
// NUNCA modifiques una versión que ya exista: añade otra nueva y súbele DOC_FORMAT_LATEST (los
// contratos nuevos se crean con ella). tests/contracts-tests.js fija el texto exacto de cada una.

/** Campo del contrato con su versión de fórmulas (lo añade el servidor; si falta, versión 1). */
export const DOC_FORMAT_FIELD = 'doc_format';
export const DOC_FORMAT_LATEST = 2;

const termStart = (effective) => (isValidISODate(effective)
  ? `entrará en vigor el ${longDate(effective)}`
  : 'entrará en vigor en la fecha en que lo firmen ambas partes');

const FORMAT_1 = Object.freeze({
  version: 1,
  headings: Object.freeze({ parties: 'Reunidos', recitals: 'Exponen', clauses: 'Cláusulas', rescission: 'Rescisión de mutuo acuerdo' }),
  /** Lugar y fecha del encabezado (la fecha es la de la última firma). */
  placeDate: (c, iso) => placeDateLine(c.place, iso),
  /** Texto alrededor de los dos nombres: «De una parte, A; y de otra, B.». */
  parties: Object.freeze(['De una parte, ', '; y de otra, ', '.']),
  capacity: 'Ambas partes se reconocen mutuamente la capacidad legal necesaria para suscribir el presente acuerdo y, a tal efecto,',
  /** Sin «Exponen», tras la capacidad: «…y, a tal efecto, acuerdan las siguientes». */
  agreeWithoutRecitals: 'acuerdan las siguientes',
  agreeAfterRecitals: 'Y, en virtud de lo expuesto, acuerdan las siguientes',
  /** Vigencia, tras las cláusulas. */
  term: (c) => `El presente acuerdo ${termStart(c.effective_date)} y ${isValidISODate(c.end_date)
    ? `tendrá vigencia hasta el ${longDate(c.end_date)}, inclusive`
    : 'tendrá una duración indefinida, hasta que ambas partes acuerden dejarlo sin efecto'}.`,
  closing: () => 'Y en prueba de conformidad, ambas partes firman el presente acuerdo en el lugar y la fecha indicados.',
  rescissionPending: 'Las partes que firman a continuación acuerdan dejar sin efecto el presente acuerdo. La rescisión será efectiva cuando la firmen ambas.',
  rescinded: (dateText) => `Ambas partes acordaron dejar sin efecto el presente acuerdo el ${dateText}, fecha de la última de sus firmas. El texto y las firmas originales se conservan como constancia.`,
});

// Versión 2: duración indefinida con desistimiento de cualquiera de las partes, préstamo vigente
// hasta su devolución, «Resolución» en lugar de «Rescisión» y cierre sin lugar si no lo hay.
const FORMAT_2 = Object.freeze({
  ...FORMAT_1,
  version: 2,
  headings: Object.freeze({ ...FORMAT_1.headings, rescission: 'Resolución por mutuo acuerdo' }),
  term: (c) => {
    const start = `El presente acuerdo ${termStart(c.effective_date)}`;
    if (isValidISODate(c.end_date)) return `${start} y tendrá vigencia hasta el ${longDate(c.end_date)}, inclusive.`;
    if (c.template === 'loan') return `${start} y estará vigente hasta la completa devolución de la cantidad prestada.`;
    return `${start} y tendrá una duración indefinida. Podrá dejarse sin efecto de mutuo acuerdo o por decisión de `
      + 'cualquiera de las partes, comunicada por escrito a la otra con una antelación razonable, sin perjuicio de las '
      + 'obligaciones ya nacidas, que se cumplirán en sus propios términos.';
  },
  closing: (c) => (String(c.place ?? '').trim()
    ? 'Y en prueba de conformidad, ambas partes firman el presente acuerdo en el lugar y la fecha indicados.'
    : 'Y en prueba de conformidad, ambas partes firman el presente acuerdo en la fecha indicada.'),
  rescissionPending: 'Las partes que firman a continuación acuerdan dejar sin efecto el presente acuerdo. La resolución será efectiva cuando la firmen ambas.',
});

export const DOC_FORMATS = Object.freeze({ 1: FORMAT_1, 2: FORMAT_2 });

/** Versión de fórmulas de un contrato: la que guarda el servidor o, si no la hay, la 1. */
export function docFormatOf(contract) {
  const v = contract ? contract[DOC_FORMAT_FIELD] : null;
  return Number.isInteger(v) && v >= 1 ? v : 1;
}

/**
 * Fórmulas con las que se pinta un contrato, o null si su versión es más nueva que esta copia
 * de la app (hay que recargar: pintarlo con otra redacción sería mostrar otro texto).
 */
export const docFormat = (contract) => DOC_FORMATS[docFormatOf(contract)] || null;

// ---------- Párrafos ----------

/** Texto con saltos de línea → párrafos no vacíos (recortados). */
export function paragraphs(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split(/\n+/).map((p) => p.trim()).filter(Boolean);
}

/**
 * Párrafos de «Exponen». Si hay varios se numeran I, II, III…; si alguno ya empezaba por su
 * número («II. Que…», «III.- Que…»), se quita para no repetirlo. Devuelve [{ numeral, text }].
 */
export function introParagraphs(intro) {
  const list = paragraphs(intro);
  if (list.length < 2) return list.map((text) => ({ numeral: null, text }));
  return list.map((text, i) => {
    const numeral = toRoman(i + 1);
    const prefix = new RegExp(`^${numeral}\\s*[.)\\-–—:]+\\s*`);
    return { numeral, text: text.replace(prefix, '') };
  });
}

// ---------- Personas y firmas ----------

/** Firmas de un tipo: 'sign' (firma del contrato) o 'rescind' (firma de la rescisión). */
export function signaturesOf(contract, purpose = 'sign') {
  const list = contract && Array.isArray(contract.signatures) ? contract.signatures : [];
  return list.filter((s) => s && s.purpose === purpose);
}

export function signatureOf(contract, person, purpose = 'sign') {
  return signaturesOf(contract, purpose).find((s) => s.signer === person) || null;
}

export const hasSigned = (contract, person, purpose = 'sign') => !!signatureOf(contract, person, purpose);

/** Quién falta por firmar ('a', 'b'). */
export const missingSigners = (contract, purpose = 'sign') => PERSONS.filter((p) => !hasSigned(contract, p, purpose));

/** Nombre de una parte tal como figura en el contrato. */
export function partyName(contract, person) {
  return String((person === 'a' ? contract && contract.party_a_name : contract && contract.party_b_name) || '');
}

/** «Lucía y Daniel», «Daniel e Irene» (la «y» pasa a «e» ante el sonido «i»). */
export function joinNames(list) {
  const names = list.filter(Boolean).map(String);
  if (names.length < 2) return names[0] || '';
  const last = names[names.length - 1];
  const and = /^h?[ií](?![aeiouáéíóú])/i.test(last) ? 'e' : 'y';
  return `${names.slice(0, -1).join(', ')} ${and} ${last}`;
}

/** Nombre genérico que pone el servidor si el espacio no tiene nombres («Persona A»). */
export const isGenericPartyName = (name) => /^persona [ab]$/i.test(String(name ?? '').replace(/\s+/g, ' ').trim());

/** Minúsculas, sin tildes ni signos: «Lucía  Martín-Gómez» → ['lucia', 'martin', 'gomez']. */
export function nameWords(name) {
  return String(name ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** ¿El nombre de una parte no la identifica bien? (genérico o una sola palabra, sin apellidos). */
export const partyNameIncomplete = (name) => isGenericPartyName(name) || nameWords(name).length < 2;

/**
 * ¿El nombre escrito al firmar incluye el de la parte del contrato? (cada palabra, sin
 * distinguir mayúsculas ni tildes y en cualquier orden). Con un nombre genérico, no hay con qué
 * comparar: true.
 */
export function typedNameMatches(typed, party) {
  const want = nameWords(party);
  if (!want.length || isGenericPartyName(party)) return true;
  const have = new Set(nameWords(typed));
  return want.every((w) => have.has(w));
}

// ---------- Fechas que ya han pasado al firmar ----------

/**
 * Avisos (no errores) sobre las fechas de un borrador respecto a hoy: la vigencia ya terminó
 * (el acuerdo nacería vencido) o entra en vigor con una fecha anterior a la firma.
 */
export function dateWarnings({ effective_date: effective = null, end_date: end = null } = {}, today = todayISO()) {
  if (isValidISODate(end) && end < today) {
    return [`La vigencia termina el ${longDate(end)}, una fecha que ya ha pasado: el acuerdo habrá terminado antes de firmarlo.`];
  }
  if (isValidISODate(effective) && effective < today) {
    return [`La entrada en vigor es el ${longDate(effective)}, una fecha que ya ha pasado: entrará en vigor con fecha anterior a la firma.`];
  }
  return [];
}

// ---------- Huella del contenido ----------

const jsonText = (value) => (value === null || value === undefined ? 'null' : JSON.stringify(String(value)));

/** Orden de las claves en jsonb: por longitud y, a igual longitud, por bytes. */
const jsonbKeyOrder = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

/**
 * Forma canónica del contenido, idéntica a jsonb_build_object(...)::text en rumbo.contract_hash
 * (claves ordenadas por longitud y luego por bytes, separadores «, » y «: »). Su SHA-256 en
 * hexadecimal es content_hash. Sirve para comprobar la huella también en este dispositivo.
 * Incluye la versión de fórmulas (doc_format, como número) cuando el contrato la trae, como hace
 * el servidor: así la redacción generada también queda sellada.
 */
export function canonicalContractText(c) {
  const clauses = (c && Array.isArray(c.clauses) ? c.clauses : [])
    .map((cl) => `{"body": ${jsonText(cl && cl.body)}, "title": ${jsonText(cl && cl.title)}}`)
    .join(', ');
  const parts = {
    intro: jsonText(c.intro), place: jsonText(c.place), title: jsonText(c.title), clauses: `[${clauses}]`,
    end_date: jsonText(c.end_date || null), template: jsonText(c.template),
    party_a_name: jsonText(c.party_a_name), party_b_name: jsonText(c.party_b_name),
    effective_date: jsonText(c.effective_date || null),
  };
  if (Number.isInteger(c[DOC_FORMAT_FIELD])) parts[DOC_FORMAT_FIELD] = String(c[DOC_FORMAT_FIELD]);
  return `{${Object.keys(parts).sort(jsonbKeyOrder).map((k) => `"${k}": ${parts[k]}`).join(', ')}}`;
}

/** SHA-256 en hexadecimal (null si el navegador no ofrece crypto.subtle, p. ej. sin HTTPS). */
export async function sha256Hex(text) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const isContentHash = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** «3f2a9c1b…8e7d6c5b» (8 primeros y 8 últimos caracteres). */
export function shortHash(hash) {
  const text = String(hash || '');
  return text.length > 20 ? `${text.slice(0, 8)}…${text.slice(-8)}` : text;
}

/** Huella completa en grupos de 8 para leerla mejor. */
export function groupedHash(hash) {
  return (String(hash || '').match(/.{1,8}/g) || []).join(' ');
}

// ---------- Trazos de firma ----------

/** Caja de coordenadas de las firmas (la misma convención que las firmas de la demostración). */
export const SIG_BOX = Object.freeze({ width: 400, height: 150 });
/**
 * Caja más alta (2:1) para el recuadro de firma en pantallas estrechas: el trazo que pasa de 150
 * se pinta igual de bien, porque signatureViewBox ajusta la vista a su rectángulo.
 */
export const SIG_BOX_TALL = Object.freeze({ width: 400, height: 200 });

const SIG_RE = /^[Mm][MmLlHhVvCcQqZz0-9 ,.-]*$/;

/**
 * Datos de trazado de una firma listos para el atributo «d», o '' si no son válidos. Mismas
 * reglas que el servidor: espacios normalizados, empieza por M/m, al menos una cifra, solo
 * comandos M L H V C Q Z (y minúsculas), cifras, espacio, coma, punto y signo menos.
 */
export function sanitizeSignaturePath(d) {
  if (typeof d !== 'string') return '';
  const value = d.replace(/\s+/g, ' ').trim();
  if (!value || value.length > LIMITS.signature || !SIG_RE.test(value) || !/[0-9]/.test(value)) return '';
  return value;
}

const PATH_ARGS = { m: 2, l: 2, h: 1, v: 1, c: 6, q: 4 };

/** Rectángulo que ocupa un trazado (con puntos de control): { minX, minY, maxX, maxY } o null. */
export function pathBounds(d) {
  const clean = sanitizeSignaturePath(d);
  if (!clean) return null;
  const tokens = clean.match(/[MmLlHhVvCcQqZz]|-?(?:\d+(?:\.\d*)?|\.\d+)/g) || [];
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const add = (px, py) => {
    box.minX = Math.min(box.minX, px); box.maxX = Math.max(box.maxX, px);
    box.minY = Math.min(box.minY, py); box.maxY = Math.max(box.maxY, py);
  };
  let cmd = '';
  let x = 0; let y = 0; let sx = 0; let sy = 0;
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (/^[A-Za-z]$/.test(token)) {
      cmd = token;
      i += 1;
      if (cmd === 'Z' || cmd === 'z') { x = sx; y = sy; }
      continue;
    }
    const lower = cmd.toLowerCase();
    const count = PATH_ARGS[lower];
    if (!count || i + count > tokens.length) return null;
    const a = tokens.slice(i, i + count).map(Number);
    if (a.some((v) => !Number.isFinite(v))) return null;
    i += count;
    const ox = cmd === lower ? x : 0;
    const oy = cmd === lower ? y : 0;
    if (lower === 'm') { x = ox + a[0]; y = oy + a[1]; sx = x; sy = y; add(x, y); cmd = cmd === 'm' ? 'l' : 'L'; }
    else if (lower === 'l') { x = ox + a[0]; y = oy + a[1]; add(x, y); }
    else if (lower === 'h') { x = ox + a[0]; add(x, y); }
    else if (lower === 'v') { y = oy + a[0]; add(x, y); }
    else if (lower === 'c') { add(ox + a[0], oy + a[1]); add(ox + a[2], oy + a[3]); x = ox + a[4]; y = oy + a[5]; add(x, y); }
    else { add(ox + a[0], oy + a[1]); x = ox + a[2]; y = oy + a[3]; add(x, y); }
  }
  return Number.isFinite(box.minX) ? box : null;
}

/** Redondea a un decimal sin «-0» ni exponentes (las coordenadas están en la caja). */
const num1 = (n) => {
  const r = Math.round(n * 10) / 10;
  return Object.is(r, -0) ? '0' : String(r);
};

/** viewBox para pintar una firma: la caja estándar o, si el trazo se sale, su propio rectángulo. */
export function signatureViewBox(d) {
  const { width: W, height: H } = SIG_BOX;
  const b = pathBounds(d);
  if (!b || (b.minX >= -2 && b.minY >= -2 && b.maxX <= W + 2 && b.maxY <= H + 2)) return `0 0 ${W} ${H}`;
  const pad = 6;
  return `${num1(b.minX - pad)} ${num1(b.minY - pad)} ${num1(Math.max(b.maxX - b.minX, 1) + pad * 2)} ${num1(Math.max(b.maxY - b.minY, 1) + pad * 2)}`;
}

function segmentDistanceSq(p, a, b) {
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  if (dx !== 0 || dy !== 0) {
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    dx = p.x - (a.x + t * dx);
    dy = p.y - (a.y + t * dy);
  } else {
    dx = p.x - a.x;
    dy = p.y - a.y;
  }
  return dx * dx + dy * dy;
}

/** Simplificación de Ramer–Douglas–Peucker (iterativa): quita puntos que no cambian la forma. */
export function simplifyPoints(points, tolerance = 0.6) {
  if (!Array.isArray(points) || points.length <= 2) return Array.isArray(points) ? points.slice() : [];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const sqTol = tolerance * tolerance;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxSq = 0;
    let index = -1;
    for (let i = first + 1; i < last; i += 1) {
      const sq = segmentDistanceSq(points[i], points[first], points[last]);
      if (sq > maxSq) { maxSq = sq; index = i; }
    }
    if (index > 0 && maxSq > sqTol) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const clampPoint = (p, box) => ({
  x: Math.max(0, Math.min(box.width, p.x)),
  y: Math.max(0, Math.min(box.height, p.y)),
});

/**
 * Trazos ([[{x, y}, …], …] en la caja `box`, por defecto 400 × 150) → datos de trazado
 * compactos: cada trazo se simplifica y se suaviza con curvas cuadráticas entre puntos medios
 * («M … Q … L …»), con un decimal. Un toque aislado se convierte en un punto.
 */
export function strokesToPath(strokes, tolerance = 0.6, box = SIG_BOX) {
  const parts = [];
  for (const stroke of Array.isArray(strokes) ? strokes : []) {
    const pts = [];
    for (const p of Array.isArray(stroke) ? stroke : []) {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const q = clampPoint(p, box);
      const prev = pts[pts.length - 1];
      if (!prev || prev.x !== q.x || prev.y !== q.y) pts.push(q);
    }
    if (!pts.length) continue;
    const s = simplifyPoints(pts, tolerance);
    const P = (p) => `${num1(p.x)} ${num1(p.y)}`;
    if (s.length === 1) {
      const p = s[0];
      parts.push(`M${P(p)} L${P({ x: p.x + 0.5 <= box.width ? p.x + 0.5 : p.x - 0.5, y: p.y })}`);
      continue;
    }
    let d = `M${P(s[0])}`;
    for (let i = 1; i < s.length - 1; i += 1) {
      d += ` Q${P(s[i])} ${P({ x: (s[i].x + s[i + 1].x) / 2, y: (s[i].y + s[i + 1].y) / 2 })}`;
    }
    d += ` L${P(s[s.length - 1])}`;
    parts.push(d);
  }
  return parts.join(' ');
}

/** Como strokesToPath, pero simplifica más si hace falta para no pasar de `maxLength` (null si no cabe). */
export function signaturePath(strokes, maxLength = LIMITS.signature, box = SIG_BOX) {
  for (const tolerance of [0.6, 1, 1.6, 2.5, 4, 6]) {
    const d = strokesToPath(strokes, tolerance, box);
    if (d.length <= maxLength) return d;
  }
  return null;
}

/** Longitud total de tinta de unos trazos (en unidades de la caja). */
export function inkLength(strokes) {
  let total = 0;
  for (const stroke of Array.isArray(strokes) ? strokes : []) {
    for (let i = 1; i < stroke.length; i += 1) total += Math.hypot(stroke[i].x - stroke[i - 1].x, stroke[i].y - stroke[i - 1].y);
  }
  return total;
}

/**
 * Rúbrica sencilla generada a partir del nombre, para quien no puede dibujar con el dedo o el
 * ratón: un trazo manuscrito por palabra (un arco por letra, la inicial más alta) y un
 * subrayado. La inclinación, el ritmo, la línea base y el subrayado dependen del nombre:
 * siempre igual para el mismo nombre, distinta para otro y siempre dentro de la caja.
 */
export function rubricStrokes(name) {
  const text = String(name ?? '').replace(/\s+/g, ' ').trim() || 'Firma';
  let seed = 2166136261;
  for (const ch of text) seed = Math.imul(seed ^ ch.codePointAt(0), 16777619) >>> 0;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const words = text.split(' ').filter((w) => /\p{L}/u.test(w)).slice(0, 3);
  if (!words.length) words.push('Firma');
  // La primera palabra, con hasta 8 arcos; las siguientes, abreviadas (hasta 4).
  const counts = words.map((w, i) => Math.max(2, Math.min(i === 0 ? 8 : 4, w.replace(/[^\p{L}]/gu, '').length)));
  const totalLetters = counts.reduce((a, b) => a + b, 0);
  const gap = 14;
  const startX = 48;
  const width = Math.min(300, totalLetters * 24 + gap * (words.length - 1));
  const unit = (width - gap * (words.length - 1)) / totalLetters;
  const slant = 0.12 + rand() * 0.22;
  const tilt = (rand() - 0.5) * 0.08;
  const steps = 7 + Math.floor(rand() * 4);
  const baseY = 96 + rand() * 6;
  const strokes = [];
  let x0 = startX;
  words.forEach((_, wi) => {
    const n = counts[wi];
    const amps = Array.from({ length: n }, (__, k) => (k === 0 ? 40 + rand() * 18 : 10 + rand() * 22));
    const pts = [];
    for (let i = 0; i <= n * steps; i += 1) {
      const k = Math.min(n - 1, Math.floor(i / steps));
      const rise = amps[k] * Math.abs(Math.sin(((i % steps) / steps) * Math.PI));
      const x = x0 + (i / steps) * unit;
      pts.push({ x: x + rise * slant, y: baseY - rise + (x - startX) * tilt });
    }
    strokes.push(pts);
    x0 += n * unit + gap;
  });
  const end = startX + width + 10;
  const curve = 4 + rand() * 8;
  const underline = [];
  for (let j = 0; j <= 20; j += 1) {
    const t = j / 20;
    const x = startX - 12 + t * (end - startX + 12);
    underline.push({ x, y: baseY + 16 + (x - startX) * tilt - t * 8 - Math.sin(t * Math.PI) * curve });
  }
  strokes.push(underline);
  return strokes;
}

// ---------- Plantillas y huecos por completar ----------

/** Sustituye {A} y {B} por los nombres de las dos personas. */
export function fillTokens(text, names) {
  return String(text ?? '').replace(/\{A\}/g, () => names.a).replace(/\{B\}/g, () => names.b);
}

/**
 * Plantilla → datos para create_contract: { title, template, intro, clauses }. La plantilla
 * guarda «Exponen» como lista de párrafos y las cláusulas como pares [título, texto].
 */
export function fillTemplate(template, names) {
  const intro = Array.isArray(template.intro) ? template.intro.join('\n') : String(template.intro || '');
  return {
    title: fillTokens(template.title, names),
    template: template.key,
    intro: fillTokens(intro, names),
    clauses: (template.clauses || []).map(([title, body]) => ({ title: fillTokens(title, names), body: fillTokens(body, names) })),
  };
}

const PLACEHOLDER_RE = /\[[^[\]\n]{1,80}\]/g;

/** Huecos entre corchetes que siguen sin completar («[importe]»), sin repetir y en orden. */
export function findPlaceholders(contract) {
  const c = contract || {};
  const texts = [c.title, c.place, c.party_a_name, c.party_b_name, c.intro];
  for (const cl of Array.isArray(c.clauses) ? c.clauses : []) texts.push(cl && cl.title, cl && cl.body);
  const seen = new Set();
  for (const text of texts) {
    for (const m of String(text ?? '').matchAll(PLACEHOLDER_RE)) seen.add(m[0]);
  }
  return [...seen];
}

const charLength = (text) => [...String(text ?? '')].length;

/**
 * Problemas de una plantilla (lista vacía si está bien): clave válida, textos dentro de los
 * límites del servidor incluso con nombres de 80 caracteres, sin espacios sobrantes, solo las
 * marcas {A} y {B}, corchetes equilibrados y operación por debajo de 64 KB.
 */
export function checkTemplate(template) {
  const t = template || {};
  const id = t.key || '(sin clave)';
  const problems = [];
  if (!/^[a-z_]{1,30}$/.test(t.key || '')) problems.push(`${id}: la clave no es válida.`);
  if (!t.label || !t.description || !t.icon) problems.push(`${id}: falta la etiqueta, la descripción o el icono.`);
  const intro = Array.isArray(t.intro) ? t.intro : [];
  const clauses = Array.isArray(t.clauses) ? t.clauses : [];
  if (!Array.isArray(t.intro)) problems.push(`${id}: «Exponen» debe ser una lista de párrafos.`);
  if (clauses.length < 1 || clauses.length > LIMITS.clauses) problems.push(`${id}: debe tener entre 1 y ${LIMITS.clauses} cláusulas.`);
  // [qué, texto, admite saltos de línea]: solo el texto de una cláusula puede tener varios párrafos.
  const raw = [['título', t.title, false], ...intro.map((p, i) => [`párrafo ${i + 1} de «Exponen»`, p, false])];
  clauses.forEach((pair, i) => {
    if (!Array.isArray(pair) || pair.length !== 2) { problems.push(`${id}: la cláusula ${i + 1} no es un par [título, texto].`); return; }
    raw.push([`título de la cláusula ${i + 1}`, pair[0], false], [`texto de la cláusula ${i + 1}`, pair[1], true]);
  });
  for (const [what, value, multiline] of raw) {
    const text = String(value ?? '');
    const badBreaks = multiline ? /\n\s*\n|[ \t]\n|\n[ \t]/.test(text) : /\n/.test(text);
    if (text !== text.trim() || badBreaks || / {2}/.test(text)) problems.push(`${id}: ${what} tiene espacios o saltos de línea sobrantes.`);
    for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
      if (m[1] !== 'A' && m[1] !== 'B') problems.push(`${id}: ${what} usa una marca desconocida ${m[0]}.`);
    }
    if (/[{}]/.test(text.replace(/\{[^{}]*\}/g, ''))) problems.push(`${id}: ${what} tiene una llave suelta.`);
    let depth = 0;
    for (const ch of text) {
      if (ch === '[') depth += 1;
      if (ch === ']') depth -= 1;
      if (depth < 0 || depth > 1) break;
    }
    if (depth !== 0) problems.push(`${id}: ${what} tiene corchetes sin cerrar o anidados.`);
  }
  if (problems.length) return problems;
  const long = { a: 'A'.repeat(LIMITS.partyName), b: 'B'.repeat(LIMITS.partyName) };
  const filled = fillTemplate(t, long);
  if (!filled.title || charLength(filled.title) > LIMITS.title) problems.push(`${id}: el título supera ${LIMITS.title} caracteres.`);
  if (charLength(filled.intro) > LIMITS.intro) problems.push(`${id}: «Exponen» supera ${LIMITS.intro} caracteres.`);
  filled.clauses.forEach((cl, i) => {
    if (charLength(cl.title) > LIMITS.clauseTitle) problems.push(`${id}: el título de la cláusula ${i + 1} es demasiado largo.`);
    if (!cl.body || charLength(cl.body) > LIMITS.clauseBody) problems.push(`${id}: el texto de la cláusula ${i + 1} está vacío o es demasiado largo.`);
  });
  if (new TextEncoder().encode(JSON.stringify(filled)).length > LIMITS.payload) problems.push(`${id}: la plantilla ocupa más de 64 KB.`);
  return problems;
}

// ---------- Valores del editor ----------

/** Texto como lo guardará el servidor: saltos de línea normalizados y sin espacios a los lados. */
export function normalizeText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim();
}

export function normalizeClauses(list) {
  return (Array.isArray(list) ? list : []).map((cl) => ({ title: normalizeText(cl && cl.title), body: normalizeText(cl && cl.body) }));
}

/** Igualdad de valores del editor (textos, fechas o null, listas de cláusulas). */
export function sameValue(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
