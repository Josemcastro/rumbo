// Utilidades puras de la sección «Regalos» (sin DOM): categorías, tallas, prioridades,
// enlaces a tiendas, orden de la lista y, sobre todo, qué puede ver cada persona de las
// reservas («Lo regalo yo»). Se prueban en tests/gifts-tests.html.
//
// Sorpresa: el servidor no sabe quién mira (no hay cuentas) y envía las reservas a los dos
// dispositivos, así que las oculta la interfaz: no es una barrera de seguridad, y los textos
// solo prometen que no aparecen en la lista de quien recibe. La regla es una sola y vive aquí
// (reservationInfo / forViewer): quien recibe el regalo (owner) nunca ve si algo de su lista
// está reservado; si el dispositivo no sabe quién lo usa, tampoco.

// ---------- Categorías ----------

export const GIFT_CATEGORIES = [
  'clothing', 'shoes', 'accessories', 'jewelry', 'beauty', 'tech', 'books', 'home', 'experience', 'hobby', 'other',
];

export const CATEGORY_LABELS = {
  clothing: 'Ropa',
  shoes: 'Calzado',
  accessories: 'Complementos',
  jewelry: 'Joyería',
  beauty: 'Belleza',
  tech: 'Tecnología',
  books: 'Libros',
  home: 'Hogar',
  experience: 'Experiencias',
  hobby: 'Aficiones',
  other: 'Otros',
};

/**
 * Icono de cada categoría: los de js/icons.js y cuatro propios de esta sección (ring,
 * lipstick, book y puzzle), que dibuja js/views/gifts.js con el mismo estilo.
 */
export const CATEGORY_ICONS = {
  clothing: 'shirt',
  shoes: 'shoe',
  accessories: 'bag',
  jewelry: 'ring',
  beauty: 'lipstick',
  tech: 'phone',
  books: 'book',
  home: 'home',
  experience: 'ticket',
  hobby: 'puzzle',
  other: 'gift',
};

/** Categoría válida (cualquier otro valor se trata como «Otros»). */
export function validCategory(value) {
  return GIFT_CATEGORIES.includes(value) ? value : 'other';
}

// ---------- Prioridad ----------

export const GIFT_PRIORITIES = ['high', 'medium', 'low'];
export const GIFT_PRIORITY_LABELS = { high: 'Me encantaría', medium: 'Me gustaría', low: 'Si se tercia' };
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

export function validPriority(value) {
  return GIFT_PRIORITIES.includes(value) ? value : 'medium';
}

// ---------- Filtro de la lista ----------

export const GIFT_FILTERS = ['wanted', 'received'];
export const GIFT_FILTER_LABELS = { wanted: 'Pendientes', received: 'Recibidos' };

export function validFilter(value) {
  return value === 'received' ? 'received' : 'wanted';
}

// ---------- Límites (los mismos que comprueba el servidor) ----------

export const GIFT_LIMITS = { name: 120, brand: 80, store: 80, size: 40, color: 60, notes: 1000, url: 2000 };
export const PROFILE_LIMITS = { size: 40, favorite_colors: 300, favorite_brands: 300, likes: 1000, dislikes: 1000 };

// ---------- Tallas ----------

/** Tallas del perfil de cada persona, en el orden en que se muestran. */
export const SIZE_KEYS = ['top', 'bottom', 'jeans', 'dress_suit', 'shoes', 'ring', 'hat', 'other'];

export const SIZE_LABELS = {
  top: 'Parte de arriba',
  bottom: 'Parte de abajo',
  jeans: 'Vaqueros',
  dress_suit: 'Vestido o traje',
  shoes: 'Calzado (EU)',
  ring: 'Anillo',
  hat: 'Gorra o sombrero',
  other: 'Otras tallas',
};

/** Etiquetas cortas para la tarjeta «Tallas y gustos» y las sugerencias del formulario. */
export const SIZE_SHORT_LABELS = {
  top: 'Arriba',
  bottom: 'Abajo',
  jeans: 'Vaqueros',
  dress_suit: 'Vestido o traje',
  shoes: 'Calzado',
  ring: 'Anillo',
  hat: 'Gorra',
  other: 'Otras',
};

export const SIZE_PLACEHOLDERS = {
  top: 'S, M, L…',
  bottom: '38, M…',
  jeans: '28, 30…',
  dress_suit: '38, 48…',
  shoes: '38, 43…',
  ring: '14…',
  hat: 'M, 57 cm…',
  other: 'Guantes: S…',
};

export const CLOTHING_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
export const SHOE_SIZES = Array.from({ length: 15 }, (_, i) => String(34 + i)); // 34 … 48
export const RING_SIZES = Array.from({ length: 13 }, (_, i) => String(10 + i)); // 10 … 22

const SIZE_SPECS = {
  clothing: { label: 'Talla', hint: 'Letra o número (por ejemplo, M o 40).', placeholder: 'M, 40…', suggestions: CLOTHING_SIZES },
  shoes: { label: 'Talla (EU)', hint: 'Numeración europea.', placeholder: '38', suggestions: SHOE_SIZES },
  jewelry: { label: 'Talla de anillo', hint: 'Solo si es un anillo (talla española).', placeholder: '14', suggestions: RING_SIZES },
  accessories: { label: 'Talla o medida', hint: 'Gorras, cinturones, guantes…', placeholder: 'M, 90 cm…', suggestions: ['Única', 'S', 'M', 'L'] },
  beauty: { label: 'Tamaño o tono', hint: 'Por ejemplo, 50 ml o tono 02.', placeholder: '50 ml', suggestions: [] },
  home: { label: 'Medida', hint: 'Por ejemplo, 150 × 200 cm.', placeholder: '150 × 200 cm', suggestions: [] },
  hobby: { label: 'Talla o medida', hint: '', placeholder: '', suggestions: [] },
  other: { label: 'Talla o medida', hint: '', placeholder: '', suggestions: [] },
};

/** Para las categorías sin talla (si un regalo ya tiene una, el campo se sigue mostrando así). */
export const GENERIC_SIZE_SPEC = { label: 'Talla o medida', hint: '', placeholder: '', suggestions: [] };

/**
 * Campo «Talla» del formulario según la categoría: { label, hint, placeholder, suggestions },
 * o null si en esa categoría no tiene sentido (tecnología, libros, experiencias).
 */
export function sizeSpec(category) {
  return SIZE_SPECS[category] || null;
}

/** ¿Tiene sentido preguntar el color en esta categoría? */
export function colorRelevant(category) {
  return category !== 'experience' && category !== 'books';
}

const filled = (value) => String(value ?? '').trim() !== '';

/**
 * ¿Se muestra el campo «Talla» del formulario? Sí en las categorías con talla y, en las
 * demás, si ya tiene algo escrito (al cambiar de categoría nunca se pierde un dato en silencio).
 */
export function showSizeField(category, value) {
  return !!sizeSpec(category) || filled(value);
}

/** ¿Se muestra el campo «Color»? Igual que la talla: también si ya tiene algo escrito. */
export function showColorField(category, value) {
  return colorRelevant(category) || filled(value);
}

const SIZED_CATEGORIES = new Set(['clothing', 'shoes', 'jewelry', 'accessories']);

/** Texto de la ficha de talla de un regalo: «Talla M», «Talla única», «150 × 200 cm»… */
export function sizeChipText(category, size) {
  const value = String(size ?? '').trim();
  if (!value) return '';
  if (!SIZED_CATEGORIES.has(category) || /^talla\b/i.test(value)) return value;
  // «Única» → «Talla única»; las siglas («XL») y los números se dejan como están.
  const word = /^\p{Lu}\p{Ll}+$/u.test(value) ? value.toLocaleLowerCase('es') : value;
  return `Talla ${word}`;
}

/** Tallas del perfil que sirven para cada categoría de regalo. */
const PROFILE_SIZES_BY_CATEGORY = {
  clothing: ['top', 'bottom', 'jeans', 'dress_suit'],
  shoes: ['shoes'],
  jewelry: ['ring'],
  accessories: ['hat', 'other'],
};

/**
 * Tallas guardadas en «Tallas y gustos» que encajan con la categoría, para ofrecerlas en el
 * formulario: [{ key, label, value }] sin repetir valores (solo las que están indicadas).
 */
export function profileSizeSuggestions(category, profile) {
  const keys = PROFILE_SIZES_BY_CATEGORY[category] || [];
  const sizes = (profile && profile.sizes) || {};
  const out = [];
  for (const key of keys) {
    const value = String(sizes[key] ?? '').trim();
    if (value && !out.some((s) => s.value.toLocaleLowerCase('es') === value.toLocaleLowerCase('es'))) {
      out.push({ key, label: SIZE_SHORT_LABELS[key], value });
    }
  }
  return out;
}

// ---------- Enlaces ----------

export const URL_ERROR = 'Escribe el enlace completo, empezando por https:// y sin espacios.';
export const URL_TOO_LONG = `El enlace es demasiado largo (máximo ${GIFT_LIMITS.url} caracteres).`;

// La misma regla que el servidor (^https?://[^[:space:][:cntrl:]<>"]+$, sin distinguir mayúsculas).
const SERVER_URL_RE = /^https?:\/\/[^\s\u0000-\u001f\u007f-\u009f<>"]+$/i;
const HAS_SCHEME_RE = /^[a-z][a-z0-9+-]*:/i; // «tienda.com:8080/x» no es un esquema (lleva punto)

/**
 * ¿Es un enlace que el servidor acepta y que la app mostrará como enlace? http(s), sin
 * espacios ni comillas ni < >, con un dominio con punto («localhost» no vale) y como mucho
 * 2000 caracteres.
 */
export function isValidGiftUrl(value) {
  const v = String(value ?? '');
  if (!v || v.length > GIFT_LIMITS.url || !SERVER_URL_RE.test(v)) return false;
  try {
    const url = new URL(v);
    const host = url.hostname;
    return (url.protocol === 'https:' || url.protocol === 'http:')
      && host.includes('.') && !host.startsWith('.') && !host.endsWith('.');
  } catch {
    return false;
  }
}

// Dónde empieza un enlace dentro de lo pegado: al principio, tras un espacio, tras un signo que
// suele envolverlo («», “”, comillas, <>, paréntesis, corchetes) o tras «Enlace:». Nunca en
// medio de otra dirección: en «tienda.com/r?u=https://otra.com» no se saca el segundo enlace.
// Termina en el primer espacio, comilla doble, < > o comilla tipográfica.
const URL_TOKEN_RE = /(^|[\s«“‘"'<(\[{:])((?:https?:\/\/|www\.)[^\s<>"«»“”‘’]+)/iu;
const LEADING_WRAP_RE = /^[«“‘"'<(\[{]+/u;
const TRAILING_PUNCT_RE = /[.,;:!?'"»”’>]$/u;
const countOf = (text, ch) => text.split(ch).length - 1;

/**
 * Quita lo que suele quedar pegado al final de un enlace en un texto: «.», «,», «!», comillas…
 * y un «)» o «]» solo si no tiene pareja dentro del enlace (…/Abrigo_(prenda) se queda entero).
 */
function trimUrlTail(value) {
  let v = value;
  for (;;) {
    const last = v.slice(-1);
    if (TRAILING_PUNCT_RE.test(last)) v = v.slice(0, -1);
    else if (last === ')' && countOf(v, '(') < countOf(v, ')')) v = v.slice(0, -1);
    else if (last === ']' && countOf(v, '[') < countOf(v, ']')) v = v.slice(0, -1);
    else return v;
  }
}

/**
 * Enlace escrito o pegado por una persona → { value, error, fixed }.
 * - '' → sin enlace.
 * - Se queda solo el enlace (fixed: 'extracted') si viene dentro de un texto («Mira esto:
 *   https://…», «…: www.tienda.es/x»), entre comillas, «», “”, <> o paréntesis, o con un
 *   signo de puntuación pegado al final («https://…/abrigo.»).
 * - Si falta «https://» («zara.com/abrigo»), se añade (fixed: 'scheme').
 * - Otros esquemas (javascript:, data:, ftp:…) o un texto sin enlace dan `error`.
 */
export function normalizeGiftUrl(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return { value: '', error: null, fixed: null };
  const match = raw.match(URL_TOKEN_RE);
  let v;
  if (match) v = match[2];
  else if (/\s/.test(raw)) return { value: raw, error: URL_ERROR, fixed: null };
  else v = raw.replace(LEADING_WRAP_RE, '');
  v = trimUrlTail(v);
  if (!v) return { value: raw, error: URL_ERROR, fixed: null };
  let fixed = v !== raw ? 'extracted' : null;
  if (!HAS_SCHEME_RE.test(v)) {
    v = `https://${v.replace(/^\/+/, '')}`;
    fixed = fixed || 'scheme';
    // Con «https://» delante se lee como se leerá al volver a editarlo (el enlace termina en la
    // primera comilla tipográfica, «, », < o >): así, normalizarlo dos veces da lo mismo y un
    // enlace guardado no cambia al guardar otro campo del regalo.
    const again = v.match(URL_TOKEN_RE);
    const reread = again ? trimUrlTail(again[2]) : v;
    if (reread !== v) {
      v = reread;
      fixed = 'extracted';
    }
  }
  if (v.length > GIFT_LIMITS.url) return { value: v, error: URL_TOO_LONG, fixed };
  if (!isValidGiftUrl(v)) return { value: v, error: URL_ERROR, fixed };
  return { value: v, error: null, fixed };
}

/** Decodifica una etiqueta Punycode (RFC 3492) sin el «xn--» del principio; null si no es válida. */
function punycodeDecode(input) {
  const base = 36;
  const tMin = 1;
  const tMax = 26;
  const maxInt = 0x7fffffff;
  const adapt = (delta, points, first) => {
    let d = first ? Math.floor(delta / 700) : delta >> 1;
    d += Math.floor(d / points);
    let k = 0;
    for (; d > ((base - tMin) * tMax) >> 1; k += base) d = Math.floor(d / (base - tMin));
    return Math.floor(k + ((base - tMin + 1) * d) / (d + 38));
  };
  const digitOf = (c) => (c >= 48 && c < 58 ? c - 22 : c >= 65 && c < 91 ? c - 65 : c >= 97 && c < 123 ? c - 97 : base);
  const output = [];
  let n = 128;
  let i = 0;
  let bias = 72;
  const basic = Math.max(input.lastIndexOf('-'), 0);
  for (let j = 0; j < basic; j += 1) {
    const c = input.charCodeAt(j);
    if (c >= 0x80) return null;
    output.push(c);
  }
  for (let index = basic > 0 ? basic + 1 : 0; index < input.length;) {
    const oldi = i;
    for (let w = 1, k = base; ; k += base) {
      if (index >= input.length) return null;
      const digit = digitOf(input.charCodeAt(index));
      index += 1;
      if (digit >= base || digit > Math.floor((maxInt - i) / w)) return null;
      i += digit * w;
      const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
      if (digit < t) break;
      if (w > Math.floor(maxInt / (base - t))) return null;
      w *= base - t;
    }
    const size = output.length + 1;
    bias = adapt(i - oldi, size, oldi === 0);
    n += Math.floor(i / size);
    i %= size;
    if (n > 0x10ffff) return null;
    output.splice(i, 0, n);
    i += 1;
  }
  try {
    return String.fromCodePoint(...output);
  } catch {
    return null;
  }
}

// Letras latinas de uso habitual (á, ñ, ç, ü, ß, œ…). Un dominio con otras escrituras se deja
// como «xn--…», para que una letra parecida (una «а» cirílica) no se haga pasar por otra.
const LATIN_LABEL_RE = /^[a-z0-9ß-öø-ÿœ-]+$/;

function displayLabel(label) {
  if (!label.startsWith('xn--')) return label;
  const decoded = punycodeDecode(label.slice(4));
  return decoded && /[^\x00-\x7f]/.test(decoded) && LATIN_LABEL_RE.test(decoded) ? decoded : label;
}

/**
 * Dominio para mostrar junto al enlace: «https://www.zara.com/es/…» → «zara.com» ('' si no
 * es http(s)). Un dominio con tildes o eñes se muestra tal cual («ñandú.es», no «xn--…»).
 */
export function urlDomain(url) {
  try {
    const u = new URL(String(url ?? ''));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.hostname.toLowerCase().split('.').map(displayLabel).join('.').replace(/^www\./, '');
  } catch {
    return '';
  }
}

// ---------- Listas: quién ve qué ----------

const isPerson = (value) => value === 'a' || value === 'b';

/** La otra persona del espacio ('a' ↔ 'b'). */
export function partnerOf(person) {
  return person === 'a' ? 'b' : person === 'b' ? 'a' : null;
}

/**
 * Lista que se abre con «regalos» sin indicar cuál: la de la ruta si es válida; si no, la de
 * la otra persona cuando este dispositivo sabe quién lo usa (ahí se buscan ideas); si no, la
 * de la primera persona.
 */
export function defaultPerson(routePerson, me) {
  if (isPerson(routePerson)) return routePerson;
  if (isPerson(me)) return partnerOf(me);
  return 'a';
}

/**
 * Papel de quien mira una lista: 'owner' (es su lista), 'giver' (la otra persona, la que
 * regala) o 'unknown' (este dispositivo no sabe quién lo usa).
 */
export function viewerRole(owner, viewer) {
  if (!isPerson(viewer)) return 'unknown';
  return viewer === owner ? 'owner' : 'giver';
}

const personName = (person, names) => (names && names[person]) || (person === 'b' ? 'Persona B' : 'Persona A');

/** Nombre completo de una lista (título de la página): «Mi lista» o «Lista de Lucía». */
export function listLabel(person, viewer, names) {
  if (isPerson(viewer) && viewer === person) return 'Mi lista';
  return `Lista de ${personName(person, names)}`;
}

/**
 * Texto visible de cada lista en el selector: «Mi lista» o solo el nombre («María Jesús»).
 * A 320 px no cabe «Lista de …» con nombres largos y dos nombres parecidos se verían iguales;
 * la vista añade «Lista de» para el lector de pantalla.
 */
export function listShortLabel(person, viewer, names) {
  if (isPerson(viewer) && viewer === person) return 'Mi lista';
  return personName(person, names);
}

/**
 * ¿Puede este dispositivo añadir, editar, eliminar y marcar como recibidos los regalos de
 * esta lista? Su dueño sí; la otra persona no (solo puede reservar). Si no se sabe quién usa
 * el dispositivo, se permite (sin mostrar reservas).
 */
export function canManageList(owner, viewer) {
  return !isPerson(viewer) || viewer === owner;
}

function laterThan(a, b) {
  const ta = Date.parse(a || '');
  const tb = Date.parse(b || '');
  return Number.isFinite(ta) && Number.isFinite(tb) && ta > tb;
}

/**
 * Qué puede ver y hacer `viewer` ('a', 'b' o null) con la reserva de un regalo:
 * - visible: false para el dueño de la lista y si no se sabe quién usa el dispositivo
 *   (entonces todo lo demás es false: no se puede deducir nada de la reserva).
 * - reserved / mine: está reservado / lo ha reservado quien mira.
 * - canReserve: «Lo regalo yo» (pendiente y sin reservar).
 * - canUnreserve: «Quitar reserva» (pendiente y reservado por quien mira).
 * - hadReserved: ya recibido y lo tenía reservado quien mira. No dice quién lo regaló: el
 *   dueño pudo marcarlo recibido porque se lo regaló otra persona.
 * - changedAfter: updated_at es posterior a la reserva (el dueño lo editó, o lo marcó
 *   recibido y lo devolvió a pendientes); la vista lo afina con changeNoticeVisible().
 */
export function reservationInfo(gift, viewer) {
  const hidden = { visible: false, reserved: false, mine: false, canReserve: false, canUnreserve: false, hadReserved: false, changedAfter: false };
  if (!gift || !isPerson(viewer) || viewer === gift.owner) return hidden;
  const by = isPerson(gift.reserved_by) ? gift.reserved_by : null;
  const wanted = gift.status !== 'received';
  const mine = by === viewer;
  return {
    visible: true,
    reserved: !!by,
    mine,
    canReserve: wanted && !by,
    canUnreserve: wanted && mine,
    hadReserved: !wanted && mine,
    changedAfter: wanted && mine && laterThan(gift.updated_at, gift.reserved_at),
  };
}

/**
 * Copia del regalo tal como la puede ver `viewer`: sin reserved_by ni reserved_at cuando no
 * debe verlos. La vista trabaja siempre con estas copias, así ni siquiera el DOM lleva la
 * reserva a quien recibe el regalo.
 */
export function forViewer(gift, viewer) {
  if (!gift) return gift;
  if (reservationInfo(gift, viewer).visible) return { ...gift };
  return { ...gift, reserved_by: null, reserved_at: null };
}

export function statusOf(gift) {
  return gift && gift.status === 'received' ? 'received' : 'wanted';
}

/** Cuántos regalos de la lista hay pendientes y recibidos (no dice nada de las reservas). */
export function countByStatus(gifts) {
  const counts = { wanted: 0, received: 0 };
  for (const g of gifts || []) counts[statusOf(g)] += 1;
  return counts;
}

const time = (ts) => {
  const t = Date.parse(ts || '');
  return Number.isFinite(t) ? t : 0;
};

/**
 * Orden de la lista: pendientes por prioridad («Me encantaría» primero) y, dentro de cada
 * prioridad, los más nuevos antes; recibidos, el último recibido primero. No depende de las
 * reservas (el orden tampoco debe delatarlas).
 */
export function sortGifts(gifts, status = 'wanted') {
  const list = (gifts || []).slice();
  if (status === 'received') {
    list.sort((a, b) => time(b.received_at) - time(a.received_at) || Number(b.id) - Number(a.id));
  } else {
    const rank = (g) => PRIORITY_RANK[g.priority] ?? 1;
    list.sort((a, b) => rank(a) - rank(b) || time(b.created_at) - time(a.created_at) || Number(b.id) - Number(a.id));
  }
  return list;
}

// ---------- Perfil: tallas y gustos ----------

export const PROFILE_TEXT_KEYS = ['favorite_colors', 'favorite_brands', 'likes', 'dislikes'];

/** Perfil completo aunque el servidor no lo envíe (versión anterior) o le falten claves. */
export function normalizeProfile(raw, person) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const sizesSrc = src.sizes && typeof src.sizes === 'object' ? src.sizes : {};
  const sizes = {};
  for (const key of SIZE_KEYS) sizes[key] = typeof sizesSrc[key] === 'string' ? sizesSrc[key] : '';
  const out = { person, sizes, updated_at: src.updated_at || null };
  for (const key of PROFILE_TEXT_KEYS) out[key] = typeof src[key] === 'string' ? src[key] : '';
  return out;
}

/** ¿Tiene el perfil alguna talla o algún gusto? */
export function profileHasData(profile) {
  if (!profile) return false;
  return SIZE_KEYS.some((k) => filled(profile.sizes && profile.sizes[k]))
    || PROFILE_TEXT_KEYS.some((k) => filled(profile[k]));
}

// ---------- Cambios para enviar (compare-and-set) ----------

export const GIFT_EDIT_KEYS = ['name', 'category', 'brand', 'store', 'size', 'color', 'price_cents', 'url', 'notes', 'priority'];

/** Valor de un campo editable tal como lo compara el formulario (texto recortado, importe o null…). */
export function normalizedGiftValue(key, value) {
  if (key === 'price_cents') return Number.isFinite(value) && value > 0 ? value : null;
  if (key === 'category') return validCategory(value);
  if (key === 'priority') return validPriority(value);
  return String(value ?? '').trim();
}

/**
 * Cambios de un regalo: { changes, base } con solo los campos que difieren de `current`
 * (los valores con los que se abrió el formulario, tal como estaban en el estado). `base`
 * lleva esos valores sin tocar, como pide el servidor para detectar si otro dispositivo
 * los cambió entretanto.
 */
export function giftChanges(current, values) {
  const changes = {};
  const base = {};
  for (const key of GIFT_EDIT_KEYS) {
    if (!(key in values)) continue;
    if (values[key] !== normalizedGiftValue(key, current[key])) {
      changes[key] = values[key];
      base[key] = current[key] === undefined ? null : current[key];
    }
  }
  return { changes, base };
}

/**
 * Cambios del perfil: { changes, base }. Las tallas van como objeto parcial (solo las que
 * cambian), porque el servidor compara cada talla por separado («sizes.shoes»).
 */
export function profileChanges(current, values) {
  const changes = {};
  const base = {};
  for (const key of PROFILE_TEXT_KEYS) {
    if (!(key in values)) continue;
    const before = String(current[key] ?? '');
    if (values[key] !== before.trim()) {
      changes[key] = values[key];
      base[key] = before;
    }
  }
  const sizes = values.sizes || {};
  for (const key of SIZE_KEYS) {
    if (!(key in sizes)) continue;
    const before = String((current.sizes && current.sizes[key]) ?? '');
    if (sizes[key] !== before.trim()) {
      (changes.sizes || (changes.sizes = {}))[key] = sizes[key];
      (base.sizes || (base.sizes = {}))[key] = before;
    }
  }
  return { changes, base };
}

/** ¿Hay algo que enviar? */
export function hasChanges(changes) {
  return Object.keys(changes || {}).length > 0;
}

// ---------- Lo que recuerda el dispositivo de quien regala ----------
// La vista guarda, por espacio y solo en este dispositivo (en las demostraciones, solo en
// memoria), una «memoria» pequeña:
//  - ack: la identidad confirmada con «Soy Daniel, continuar» antes de enseñar reservas. Si
//    la identidad cambia (aquí, en Ajustes o en otra pestaña), se vuelve a preguntar.
//  - mine: { [id]: { name, at, sig, received } } con las reservas de esa persona que este
//    dispositivo ha visto, para avisar si la otra persona quita o recibe algo reservado.
//    at/sig son la versión del regalo ya vista (updated_at y huella de los detalles).
//  - notices: avisos pendientes de leer, [{ id, name, kind: 'deleted' | 'received' }].

const MAX_NOTICES = 10;

export function emptyGiftMemory() {
  return { ack: null, mine: {}, notices: [] };
}

/** Memoria guardada (o cualquier otra cosa) → memoria válida. */
export function normalizeGiftMemory(raw) {
  const out = emptyGiftMemory();
  if (!raw || typeof raw !== 'object') return out;
  if (isPerson(raw.ack)) out.ack = raw.ack;
  if (raw.mine && typeof raw.mine === 'object' && !Array.isArray(raw.mine)) {
    for (const [id, e] of Object.entries(raw.mine)) {
      if (!e || typeof e !== 'object') continue;
      out.mine[id] = {
        name: typeof e.name === 'string' ? e.name : '',
        at: typeof e.at === 'string' ? e.at : null,
        sig: typeof e.sig === 'string' ? e.sig : null,
        received: e.received === true,
      };
    }
  }
  if (Array.isArray(raw.notices)) {
    out.notices = raw.notices
      .filter((n) => n && typeof n === 'object' && (n.kind === 'deleted' || n.kind === 'received'))
      .map((n) => ({ id: String(n.id), name: typeof n.name === 'string' ? n.name : '', kind: n.kind }))
      .slice(-MAX_NOTICES);
  }
  return out;
}

/**
 * Huella de los detalles editables de un regalo (FNV-1a de sus valores normalizados). No
 * cambia al reservarlo ni al marcarlo recibido o pendiente, aunque eso mueva updated_at.
 */
export function giftDetailsSignature(gift) {
  const text = JSON.stringify(GIFT_EDIT_KEYS.map((key) => normalizedGiftValue(key, gift ? gift[key] : null)));
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * ¿Hay que confirmar quién eres antes de enseñar las reservas? Sí cuando quien mira regala
 * (role 'giver'), la lista tiene algo y este dispositivo no ha confirmado esa identidad: así
 * un toque equivocado en «¿Quién usa este dispositivo?» no destapa lo que te han reservado.
 */
export function needsRevealGate(role, viewer, memory, giftCount) {
  return role === 'giver' && giftCount > 0 && (!memory || memory.ack !== viewer);
}

/** «Soy Daniel, continuar»: confirma la identidad; lo recordado de otra identidad se olvida. */
export function confirmIdentity(memory, viewer) {
  const prev = normalizeGiftMemory(memory);
  if (!isPerson(viewer) || prev.ack === viewer) return prev;
  return { ack: viewer, mine: {}, notices: [] };
}

/**
 * Pone al día lo que recuerda el dispositivo de las reservas de `viewer` (solo con la
 * identidad confirmada). Devuelve una memoria nueva, sin tocar la anterior:
 * - Un regalo reservado que desaparece sin haberse recibido → aviso 'deleted'.
 * - Uno reservado que pasa a recibido → aviso 'received' (pudo regalarlo otra persona).
 * - Si vuelve a pendientes con la reserva, su aviso se retira.
 * - Si ya no está reservado por `viewer` (quitó la reserva, quizá en otro dispositivo), se
 *   olvida sin avisar.
 * Mientras updated_at no supera a reserved_at, la versión actual es la de referencia (at/sig).
 */
export function trackReservations(memory, gifts, viewer) {
  const prev = normalizeGiftMemory(memory);
  if (!isPerson(viewer) || prev.ack !== viewer) return prev;
  const partner = partnerOf(viewer);
  const current = new Map();
  for (const g of gifts || []) {
    if (g && g.owner === partner) current.set(String(g.id), g);
  }
  const mine = {};
  let notices = prev.notices.slice();
  const notify = (notice) => {
    notices = [...notices.filter((n) => n.id !== notice.id), notice].slice(-MAX_NOTICES);
  };
  for (const [id, g] of current) {
    if (g.reserved_by !== viewer) continue;
    const before = prev.mine[id] || null;
    const received = g.status === 'received';
    const entry = { name: String(g.name ?? ''), at: before ? before.at : null, sig: before ? before.sig : null, received };
    if (!laterThan(g.updated_at, g.reserved_at)) {
      entry.at = g.updated_at || null;
      entry.sig = giftDetailsSignature(g);
    }
    if (received && before && !before.received) notify({ id, name: entry.name, kind: 'received' });
    if (!received) notices = notices.filter((n) => n.id !== id);
    mine[id] = entry;
  }
  for (const [id, before] of Object.entries(prev.mine)) {
    if (!(id in mine) && !current.has(id) && !before.received) notify({ id, name: before.name, kind: 'deleted' });
  }
  return { ack: prev.ack, mine, notices };
}

/**
 * ¿Se avisa de que el dueño cambió el regalo después de la reserva? Solo si updated_at es
 * posterior a la reserva y quien regala no ha visto ya esta versión: ni pulsó «Entendido» en
 * ella ni tiene los mismos detalles que cuando la vio (marcarlo recibido y deshacerlo también
 * mueve updated_at, pero no cambia nada que revisar).
 */
export function changeNoticeVisible(gift, viewer, memory) {
  if (!gift || !reservationInfo(gift, viewer).changedAfter) return false;
  const entry = memory && memory.ack === viewer && memory.mine ? memory.mine[String(gift.id)] : null;
  if (!entry) return true;
  if (entry.sig && entry.sig === giftDetailsSignature(gift)) return false;
  return !(entry.at && !laterThan(gift.updated_at, entry.at));
}

/** «Entendido» en el aviso de cambios: esta versión del regalo queda vista. */
export function acknowledgeChange(memory, gift, viewer) {
  const prev = normalizeGiftMemory(memory);
  if (!gift || !isPerson(viewer) || prev.ack !== viewer) return prev;
  const id = String(gift.id);
  const entry = prev.mine[id] || { name: String(gift.name ?? ''), received: gift.status === 'received' };
  return { ...prev, mine: { ...prev.mine, [id]: { ...entry, at: gift.updated_at || null, sig: giftDetailsSignature(gift) } } };
}

/** «Entendido» en un aviso de regalo quitado o recibido. */
export function dismissNotice(memory, id) {
  const prev = normalizeGiftMemory(memory);
  return { ...prev, notices: prev.notices.filter((n) => n.id !== String(id)) };
}
