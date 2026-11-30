// Utilidades puras de «Planes» (calendario compartido): fechas de calendario sin zonas
// horarias, cuadrícula del mes, repeticiones, textos en español, validación (las mismas
// reglas que supabase/schema.sql) y archivos .ics para añadir un plan al calendario.
// Sin DOM: se prueban en tests/planner-tests.html.
//
// Las fechas son siempre textos «AAAA-MM-DD» de calendario: nunca se leen con new Date(texto)
// (eso las trataría como medianoche UTC y en España saldría el día anterior). Las cuentas se
// hacen con números de día (días desde el 1-1-1970, calculados en UTC, sin horario de verano).

import { MONTH_NAMES, WEEKDAY_NAMES } from './labels.js';

// ---------- Límites y opciones (iguales que en el servidor) ----------

export const TITLE_MAX = 120;
export const PLACE_MAX = 200;
export const NOTES_MAX = 2000;
export const URL_MAX = 2000;
export const DATE_MIN = '1900-01-01';
export const DATE_MAX = '2200-12-31';
/** Primer y último mes que se pueden ver en el calendario (el servidor acepta 1900–2200). */
export const MONTH_MIN = '1900-01';
export const MONTH_MAX = '2200-12';

export const CATEGORY_KEYS = ['plan', 'date', 'trip', 'family', 'friends', 'work', 'health', 'home', 'birthday', 'other'];
export const CATEGORY_LABELS = {
  plan: 'Plan', date: 'Cita', trip: 'Viaje', family: 'Familia', friends: 'Amigos',
  work: 'Trabajo', health: 'Salud', home: 'Hogar', birthday: 'Cumpleaños', other: 'Otro',
};
export const REPEAT_KEYS = ['none', 'weekly', 'monthly', 'yearly'];
export const REPEAT_LABELS = { none: 'No se repite', weekly: 'Cada semana', monthly: 'Cada mes', yearly: 'Cada año' };
export const WHO_KEYS = ['both', 'a', 'b'];
/** Duración máxima de un plan (fin − inicio, en días) según se repita o no. */
export const MAX_SPAN_DAYS = { none: 365, weekly: 6, monthly: 27, yearly: 364 };

export const SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const SHORT_WEEKDAYS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const WEEKDAY_PLURALS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'];

const DAY_MS = 86400000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^[12]\d{3}-(0[1-9]|1[0-2])$/; // como isMonthKey() de js/router.js
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
// La misma comprobación que hace el servidor con los enlaces.
// eslint-disable-next-line no-control-regex
const URL_RE = /^https?:\/\/[^\s\u0000-\u001f\u007f<>"]+$/i;

/** Categoría válida del plan ('other' si llega algo desconocido). */
export const categoryOf = (event) => (CATEGORY_KEYS.includes(event && event.category) ? event.category : 'other');

// ---------- Fechas de calendario ----------

/** «2026-12-06» → { y: 2026, m: 12, d: 6 }, o null si no es una fecha real (años 1000–9999). */
export function parseISO(iso) {
  const match = ISO_RE.exec(String(iso ?? ''));
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 1000 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

export const isISODate = (iso) => parseISO(iso) !== null;

export function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** Días del mes `m` (1–12) del año `y`. */
export function daysInMonth(y, m) {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] || 0;
}

const pad2 = (n) => String(n).padStart(2, '0');

export function toISO(y, m, d) {
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
}

/** Número de día (días desde el 1-1-1970). NaN si la fecha no es válida. */
export function dayNumber(iso) {
  const p = parseISO(iso);
  return p ? Math.round(Date.UTC(p.y, p.m - 1, p.d) / DAY_MS) : NaN;
}

export function fromDayNumber(n) {
  const date = new Date(n * DAY_MS);
  return toISO(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/** Suma (o resta) días a una fecha. */
export function addDays(iso, days) {
  return fromDayNumber(dayNumber(iso) + days);
}

/** Días que van de `a` a `b` (negativo si `b` es anterior). */
export function diffDays(a, b) {
  return dayNumber(b) - dayNumber(a);
}

/** Día de la semana: 0 = lunes … 6 = domingo (el 1-1-1970 fue jueves). -1 si no es válida. */
export function weekdayOf(iso) {
  const n = dayNumber(iso);
  return Number.isNaN(n) ? -1 : (((n + 3) % 7) + 7) % 7;
}

export const monthKeyOf = (iso) => String(iso).slice(0, 7);

/** ¿Es «AAAA-MM» un mes válido? (las mismas reglas que js/router.js). */
export const isMonthKey = (key) => MONTH_RE.test(String(key ?? ''));

/** Lleva un mes al intervalo que se puede ver (MONTH_MIN … MONTH_MAX). */
export function clampMonth(monthKey) {
  if (monthKey < MONTH_MIN) return MONTH_MIN;
  if (monthKey > MONTH_MAX) return MONTH_MAX;
  return monthKey;
}

/** «2026-12» + 1 → «2027-01». */
export function addMonths(monthKey, n) {
  const [y, m] = String(monthKey).split('-').map(Number);
  const index = y * 12 + (m - 1) + n;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${pad2((index % 12) + 1)}`;
}

/** El mismo día `n` meses después; si ese mes es más corto, su último día (31-01 + 1 → 28-02). */
export function addMonthsToDate(iso, n) {
  const p = parseISO(iso);
  const [y, m] = addMonths(`${p.y}-${pad2(p.m)}`, n).split('-').map(Number);
  return toISO(y, m, Math.min(p.d, daysInMonth(y, m)));
}

export function monthBounds(monthKey) {
  const [y, m] = String(monthKey).split('-').map(Number);
  return { first: toISO(y, m, 1), last: toISO(y, m, daysInMonth(y, m)) };
}

/**
 * Cuadrícula del mes empezando en lunes: semanas de 7 fechas «AAAA-MM-DD», de la semana del
 * día 1 a la del último día (4 a 6 semanas, con días de los meses vecinos en los huecos).
 */
export function monthGrid(monthKey) {
  const { first, last } = monthBounds(monthKey);
  let day = addDays(first, -weekdayOf(first));
  const end = addDays(last, 6 - weekdayOf(last));
  const weeks = [];
  while (day <= end) {
    const week = [];
    for (let i = 0; i < 7; i += 1) {
      week.push(day);
      day = addDays(day, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/**
 * Día que se marca al abrir un mes: el recordado si es de ese mes; si no, hoy (si hoy cae en
 * ese mes) o el día 1.
 */
export function selectedDayFor(remembered, monthKey, today) {
  if (isISODate(remembered) && monthKeyOf(remembered) === monthKey) return remembered;
  if (monthKeyOf(today) === monthKey) return today;
  return `${monthKey}-01`;
}

// ---------- Horas ----------

export const isTime = (value) => TIME_RE.test(String(value ?? ''));

/** «21:30» → 1290 (minutos desde medianoche); NaN si no es una hora. */
export function timeToMinutes(value) {
  const match = TIME_RE.exec(String(value ?? ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}

/** «20:00» + 90 → «21:30»; null si se sale del día (antes de las 0:00 o después de las 23:59). */
export function shiftTime(value, minutes) {
  const total = timeToMinutes(value) + minutes;
  if (!Number.isFinite(total) || total < 0 || total > 23 * 60 + 59) return null;
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

/** Hora local de `date` como «HH:MM». */
export function nowHHMM(date = new Date()) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** «09:15» → «9:15»; «21:00» → «21:00» (como se escriben las horas en España). */
export function formatTime(value) {
  const match = TIME_RE.exec(String(value ?? ''));
  return match ? `${Number(match[1])}:${match[2]}` : '';
}

/** «las 21:00» / «la 1:30»: artículo correcto para la hora. */
function articleTime(value) {
  const text = formatTime(value);
  return text.startsWith('1:') ? `la ${text}` : `las ${text}`;
}

const isTimed = (event) => !!event && !event.all_day && isTime(event.start_time);

// ---------- Repeticiones y ocurrencias ----------
// Un plan que se repite se guarda una sola vez (su primera fecha); aquí se calculan las
// fechas de cada repetición. Cada ocurrencia es { event, start, end, key }: `start` y `end`
// son el primer y el último día que ocupa (iguales si dura un solo día).

/** Días que dura un plan además del primero (0 si es de un solo día). */
export function eventSpanDays(event) {
  if (!event || !event.end_date || !isISODate(event.end_date) || event.end_date <= event.start_date) return 0;
  return diffDays(event.start_date, event.end_date);
}

const repeatOf = (event) => (REPEAT_KEYS.includes(event && event.repeat) ? event.repeat : 'none');

function makeOccurrence(event, start, span) {
  return { event, start, end: span ? addDays(start, span) : start, key: `${event.id}:${start}` };
}

/**
 * Último día que ocupa de verdad una ocurrencia. Un plan con hora que termina a las 0:00 de
 * otro día no llega a ocupar ese día: la cena de 22:00 a 0:00 es solo del primero. Se guarda
 * igual (fin al día siguiente a las 0:00, como en el .ics); esto solo cambia lo que se muestra.
 */
export function lastDayOf(occ) {
  const ev = occ.event;
  return occ.end > occ.start && isTimed(ev) && ev.end_time === '00:00' ? addDays(occ.end, -1) : occ.end;
}

/**
 * Ocurrencias de un plan que tocan el intervalo [from, to] (ambos incluidos), en orden.
 * Semanal: cada 7 días. Mensual: el mismo número de día, saltando los meses que no lo tienen
 * (un día 31 no sale en abril). Anual: el mismo día y mes (el 29 de febrero, solo en años
 * bisiestos). Cada repetición conserva la duración y las horas. `repeat_until` (incluido)
 * es el último día en el que puede empezar una repetición.
 */
export function expandEvent(event, from, to) {
  if (!event || !isISODate(event.start_date) || !isISODate(from) || !isISODate(to) || from > to) return [];
  const start = event.start_date;
  const span = eventSpanDays(event);
  const repeat = repeatOf(event);
  const until = repeat !== 'none' && isISODate(event.repeat_until) ? event.repeat_until : null;
  const out = [];
  const consider = (day) => {
    // Devuelve false cuando ya no puede haber más ocurrencias en el intervalo.
    if (day > to || (until && day > until)) return false;
    if (day >= start && addDays(day, span) >= from) out.push(makeOccurrence(event, day, span));
    return true;
  };

  if (repeat === 'none') {
    consider(start);
    return out;
  }
  // Primera repetición que aún puede tocar el intervalo (la que empieza `span` días antes).
  const earliest = addDays(from, -span) > start ? addDays(from, -span) : start;
  if (repeat === 'weekly') {
    const k0 = Math.max(0, Math.ceil(diffDays(start, earliest) / 7));
    for (let k = k0, guard = 0; guard < 1000; k += 1, guard += 1) {
      if (!consider(addDays(start, k * 7))) break;
    }
  } else if (repeat === 'monthly') {
    const s = parseISO(start);
    const e = parseISO(earliest);
    for (let index = e.y * 12 + e.m - 1, guard = 0; guard < 1200; index += 1, guard += 1) {
      const y = Math.floor(index / 12);
      const m = (index % 12) + 1;
      if (s.d > daysInMonth(y, m)) {
        if (toISO(y, m, 1) > to) break;
        continue;
      }
      if (!consider(toISO(y, m, s.d))) break;
    }
  } else {
    const s = parseISO(start);
    for (let y = parseISO(earliest).y, guard = 0; guard < 400; y += 1, guard += 1) {
      if (s.m === 2 && s.d === 29 && !isLeapYear(y)) {
        if (toISO(y, 1, 1) > to) break;
        continue;
      }
      if (!consider(toISO(y, s.m, s.d))) break;
    }
  }
  return out;
}

/** Orden de los planes: por fecha, los de todo el día primero, luego por hora (como el servidor). */
export function compareOccurrences(a, b) {
  if (a.start !== b.start) return a.start < b.start ? -1 : 1;
  const ta = isTimed(a.event) ? a.event.start_time : '';
  const tb = isTimed(b.event) ? b.event.start_time : '';
  if (ta !== tb) return ta < tb ? -1 : 1;
  return Number(a.event.id) - Number(b.event.id);
}

/** Todas las ocurrencias de varios planes en [from, to], ordenadas. */
export function expandEvents(events, from, to) {
  const out = [];
  for (const event of events || []) out.push(...expandEvent(event, from, to));
  return out.sort(compareOccurrences);
}

/**
 * Orden dentro de un día concreto: arriba lo que ocupa el día entero (planes de todo el día
 * y los de varios días que empezaron antes) y después por hora de inicio.
 */
export function sortForDay(occurrences, day) {
  const key = (occ) => (!isTimed(occ.event) || occ.start !== day ? '' : occ.event.start_time);
  return occurrences.slice().sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka !== kb) return ka < kb ? -1 : 1;
    return compareOccurrences(a, b);
  });
}

/**
 * Mapa día → ocurrencias que lo ocupan (un plan de varios días sale en cada uno de ellos; el
 * día en que termina a las 0:00, no).
 */
export function occurrencesByDay(occurrences, from, to) {
  const map = new Map();
  for (const occ of occurrences) {
    let day = occ.start > from ? occ.start : from;
    const end = lastDayOf(occ);
    const last = end < to ? end : to;
    for (let guard = 0; day <= last && guard < 400; guard += 1) {
      if (!map.has(day)) map.set(day, []);
      map.get(day).push(occ);
      day = addDays(day, 1);
    }
  }
  for (const [day, list] of map) map.set(day, sortForDay(list, day));
  return map;
}

/** La ocurrencia de un plan que empieza exactamente en `startISO`, o null si no la hay. */
export function findOccurrence(event, startISO) {
  if (!isISODate(startISO)) return null;
  return expandEvent(event, startISO, startISO).find((occ) => occ.start === startISO) || null;
}

/**
 * La primera ocurrencia que aún no ha terminado a partir de `fromISO` (mirando hasta 4 años
 * por delante); si no queda ninguna, la primera de todas (la fecha guardada del plan).
 */
export function firstOccurrenceFrom(event, fromISO) {
  if (!event || !isISODate(event.start_date)) return null;
  const base = makeOccurrence(event, event.start_date, eventSpanDays(event));
  if (!isISODate(fromISO) || repeatOf(event) === 'none') return base;
  return expandEvent(event, fromISO, addDays(fromISO, 4 * 366)).find((occ) => lastDayOf(occ) >= fromISO) || base;
}

/**
 * ¿Ha terminado ya esta ocurrencia? Ha terminado si su último día es anterior a hoy o, si
 * termina hoy y tiene hora de fin, cuando esa hora ya ha pasado. Sin hora de fin, se da por
 * terminada al acabar el día.
 */
export function isOccurrenceOver(occ, today, now) {
  if (occ.end < today) return true;
  if (occ.end > today || !isTimed(occ.event) || !isTime(occ.event.end_time) || !isTime(now)) return false;
  return occ.event.end_time <= now;
}

/** ¿Está pasando ahora? (empezó antes de hoy, o hoy a una hora que ya ha llegado, y no ha terminado). */
export function isOccurrenceInProgress(occ, today, now) {
  if (isOccurrenceOver(occ, today, now)) return false;
  if (occ.start < today) return true;
  return occ.start === today && isTimed(occ.event) && isTime(now) && occ.event.start_time <= now;
}

/**
 * Próximos planes: las ocurrencias que aún no han terminado desde hoy hasta dentro de `days`
 * días (incluidas las que empezaron antes y siguen en curso), en orden y como mucho `limit`.
 * Devuelve { items, total }.
 */
export function upcomingOccurrences(events, today, now, { days = 60, limit = 10 } = {}) {
  const all = expandEvents(events, today, addDays(today, days)).filter((occ) => !isOccurrenceOver(occ, today, now));
  return { items: all.slice(0, limit), total: all.length };
}

// ---------- Textos ----------

export function capitalize(text) {
  const s = String(text ?? '');
  return s ? s[0].toLocaleUpperCase('es') + s.slice(1) : s;
}

const yearSuffix = (y, today) => (String(today).slice(0, 4) === String(y) ? '' : ` de ${y}`);

/** «6 de diciembre» (con « de 2027» si no es del año de `today`). */
export function dayMonthLabel(iso, today) {
  const p = parseISO(iso);
  return p ? `${p.d} de ${MONTH_NAMES[p.m - 1]}${yearSuffix(p.y, today)}` : '';
}

/** «sábado, 6 de diciembre» (con el año si no es el de `today`). */
export function longDayLabel(iso, today) {
  const p = parseISO(iso);
  return p ? `${WEEKDAY_NAMES[weekdayOf(iso)]}, ${dayMonthLabel(iso, today)}` : '';
}

export const shortWeekday = (iso) => SHORT_WEEKDAYS[weekdayOf(iso)] || '';
export function shortMonth(iso) {
  const p = parseISO(iso);
  return p ? SHORT_MONTHS[p.m - 1] : '';
}

/** «Hoy», «Mañana» o «Ayer» si corresponde; si no, ''. */
export function relativeDayLabel(iso, today) {
  const diff = diffDays(today, iso);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Mañana';
  if (diff === -1) return 'Ayer';
  return '';
}

/**
 * Intervalo de fechas: «sábado, 6 de diciembre» (un día), «del 12 al 15 de diciembre»,
 * «del 30 de noviembre al 2 de diciembre», «del 30 de diciembre de 2026 al 2 de enero de 2027».
 */
export function dateRangeLabel(start, end, today) {
  if (!end || end === start) return longDayLabel(start, today);
  const a = parseISO(start);
  const b = parseISO(end);
  if (!a || !b) return '';
  if (a.y !== b.y) return `del ${a.d} de ${MONTH_NAMES[a.m - 1]} de ${a.y} al ${b.d} de ${MONTH_NAMES[b.m - 1]} de ${b.y}`;
  if (a.m !== b.m) return `del ${a.d} de ${MONTH_NAMES[a.m - 1]} al ${b.d} de ${MONTH_NAMES[b.m - 1]}${yearSuffix(b.y, today)}`;
  return `del ${a.d} al ${b.d} de ${MONTH_NAMES[b.m - 1]}${yearSuffix(b.y, today)}`;
}

/** Horario de un plan: «Todo el día», «21:00–23:30» o «21:00» (sin hora de fin). */
export function timeRangeLabel(event) {
  if (!isTimed(event)) return 'Todo el día';
  return isTime(event.end_time) ? `${formatTime(event.start_time)}–${formatTime(event.end_time)}` : formatTime(event.start_time);
}

/**
 * Horario de una ocurrencia en un día concreto (listas del día). En un plan con hora que
 * ocupa varios días: «Desde las 21:00» el primero, «Hasta las 2:00» el último y «Todo el día»
 * los de en medio. Si termina a las 0:00, ese día no cuenta: «22:00–0:00» si solo ocupa uno.
 */
export function dayTimeLabel(occ, day) {
  const ev = occ.event;
  if (!isTimed(ev)) return 'Todo el día';
  if (occ.start === lastDayOf(occ)) return timeRangeLabel(ev);
  if (day === occ.start) return `Desde ${articleTime(ev.start_time)}`;
  if (day === occ.end && isTime(ev.end_time)) return `Hasta ${articleTime(ev.end_time)}`;
  return 'Todo el día';
}

/** «Día 2 de 3» en un plan de varios días; '' si dura uno solo. */
export function dayOfSpanLabel(occ, day) {
  const last = lastDayOf(occ);
  if (occ.start === last) return '';
  return `Día ${diffDays(occ.start, day) + 1} de ${diffDays(occ.start, last) + 1}`;
}

/**
 * Horario en la lista de próximos planes (la fecha ya se ve al lado): «21:00–23:30»,
 * «Todo el día», «Del 12 al 15 de diciembre» o «Del 12 al 13 de diciembre · 21:00–2:00».
 */
export function upcomingTimeLabel(occ, today) {
  const last = lastDayOf(occ);
  if (occ.start === last) return timeRangeLabel(occ.event);
  const range = capitalize(dateRangeLabel(occ.start, last, today));
  return isTimed(occ.event) ? `${range} · ${timeRangeLabel(occ.event)}` : range;
}

/**
 * Cuándo es una ocurrencia, en una línea:
 * «sábado, 6 de diciembre · 21:00–23:30», «sábado, 6 de diciembre · Todo el día»,
 * «del 12 al 15 de diciembre» o «viernes, 11 de diciembre, 18:00 – domingo, 13 de diciembre, 12:00».
 */
export function whenLabel(occ, today) {
  const ev = occ.event;
  if (occ.start === lastDayOf(occ)) return `${longDayLabel(occ.start, today)} · ${timeRangeLabel(ev)}`;
  if (!isTimed(ev)) return dateRangeLabel(occ.start, occ.end, today);
  const endTime = isTime(ev.end_time) ? `, ${formatTime(ev.end_time)}` : '';
  return `${longDayLabel(occ.start, today)}, ${formatTime(ev.start_time)} – ${longDayLabel(occ.end, today)}${endTime}`;
}

/**
 * Cómo se repite: «Cada semana, los martes», «Cada mes, el día 31 (los meses que lo tienen)»,
 * «Cada año, el 29 de febrero (solo los años bisiestos)»; con « · hasta el …» si termina.
 * '' si no se repite.
 */
export function repeatLabel(event, today) {
  const repeat = repeatOf(event);
  const p = parseISO(event && event.start_date);
  if (repeat === 'none' || !p) return '';
  let text;
  if (repeat === 'weekly') text = `Cada semana, los ${WEEKDAY_PLURALS[weekdayOf(event.start_date)]}`;
  else if (repeat === 'monthly') text = `Cada mes, el día ${p.d}${p.d > 28 ? ' (los meses que lo tienen)' : ''}`;
  else text = `Cada año, el ${p.d} de ${MONTH_NAMES[p.m - 1]}${p.m === 2 && p.d === 29 ? ' (solo los años bisiestos)' : ''}`;
  if (isISODate(event.repeat_until)) text += ` · hasta el ${dayMonthLabel(event.repeat_until, today)}`;
  return text;
}

/** Opciones de «Repetir» con el detalle según la fecha: «Cada semana (los martes)»… */
export function repeatOptions(startISO) {
  const p = parseISO(startISO);
  return REPEAT_KEYS.map((value) => {
    let label = REPEAT_LABELS[value];
    if (p && value === 'weekly') label += ` (los ${WEEKDAY_PLURALS[weekdayOf(startISO)]})`;
    if (p && value === 'monthly') label += ` (el día ${p.d})`;
    if (p && value === 'yearly') label += ` (el ${p.d} de ${MONTH_NAMES[p.m - 1]})`;
    return { value, label };
  });
}

/** «sin planes», «1 plan», «3 planes». */
export function planCountLabel(n) {
  if (!n) return 'sin planes';
  return n === 1 ? '1 plan' : `${n} planes`;
}

/** Etiqueta accesible de un día del calendario: «sábado, 6 de diciembre: 2 planes». */
export function dayAriaLabel(iso, today, count) {
  return `${longDayLabel(iso, today)}${iso === today ? ' (hoy)' : ''}: ${planCountLabel(count)}`;
}

/** Para quién es el plan: «Ambos» o el nombre de una de las dos personas. */
export function whoLabel(names, who) {
  if (who === 'a') return names.a;
  if (who === 'b') return names.b;
  return 'Ambos';
}

/** Enlace de Apple Maps (abre Mapas en el iPhone y la web de Apple Maps en cualquier otro sitio). */
export function mapsUrl(place) {
  return `https://maps.apple.com/?q=${encodeURIComponent(String(place ?? '').trim())}`;
}

/** Texto corto para un enlace: «https://www.example.com/casa-lola» → «example.com». */
export function linkLabel(url) {
  const match = /^https?:\/\/(?:[^@/?#\s]*@)?([^/?#:\s]+)/i.exec(String(url ?? '').trim());
  const host = match ? match[1].replace(/^www\./i, '').toLowerCase() : '';
  return host || 'Abrir enlace';
}

// ---------- Validación (las mismas reglas que el servidor) ----------

const chars = (text) => Array.from(String(text ?? '')).length;

export const isPlanUrl = (value) => value === '' || (chars(value) <= URL_MAX && URL_RE.test(value));

/** Error de duración de un plan, o null: la fecha de fin no puede ser anterior y hay un máximo. */
export function spanError(start, end, repeat = 'none') {
  if (!isISODate(start) || !isISODate(end)) return null;
  if (end < start) return 'La fecha de fin no puede ser anterior a la de inicio.';
  if (diffDays(start, end) > (MAX_SPAN_DAYS[repeat] ?? MAX_SPAN_DAYS.none)) {
    if (repeat === 'weekly') return 'Un plan que se repite cada semana puede durar como máximo 7 días.';
    if (repeat === 'monthly') return 'Un plan que se repite cada mes puede durar como máximo 28 días.';
    if (repeat === 'yearly') return 'Un plan que se repite cada año puede durar como máximo 365 días.';
    return 'Un plan puede durar como máximo 366 días.';
  }
  return null;
}

function dateError(value, { required, missing }) {
  if (value === null || value === undefined || value === '') return required ? missing : null;
  if (!isISODate(value)) return 'Elige una fecha válida.';
  if (value < DATE_MIN || value > DATE_MAX) return 'La fecha está fuera de rango.';
  return null;
}

/**
 * Comprueba un plan antes de enviarlo. `values` = { title, start_date, end_date, all_day,
 * start_time, end_time, place, url, notes, category, who, repeat, repeat_until } (los vacíos,
 * null). Devuelve { campo: mensaje } (vacío si todo está bien). Los mensajes de las reglas
 * entre campos son los mismos que da el servidor.
 */
export function validatePlan(values) {
  const v = values || {};
  const errors = {};
  const set = (key, message) => { if (message && !errors[key]) errors[key] = message; };
  const repeat = REPEAT_KEYS.includes(v.repeat) ? v.repeat : 'none';

  const title = String(v.title ?? '').trim();
  if (!title) set('title', 'Escribe un título para el plan.');
  else if (chars(title) > TITLE_MAX) set('title', `Usa como máximo ${TITLE_MAX} caracteres.`);

  set('start_date', dateError(v.start_date, { required: true, missing: 'Elige la fecha del plan.' }));
  set('end_date', dateError(v.end_date, { required: false }));
  set('repeat_until', dateError(v.repeat_until, { required: false }));
  if (v.start_time && !isTime(v.start_time)) set('start_time', 'Hora no válida (HH:MM).');
  if (v.end_time && !isTime(v.end_time)) set('end_time', 'Hora no válida (HH:MM).');

  if (!errors.start_date && !errors.end_date && v.end_date) set('end_date', spanError(v.start_date, v.end_date, repeat));
  if (v.all_day) {
    if (v.start_time) set('start_time', 'Un plan de todo el día no lleva hora.');
    if (v.end_time) set('end_time', 'Un plan de todo el día no lleva hora.');
  } else if (!v.start_time) {
    set('start_time', 'Indica la hora de inicio o marca «Todo el día».');
  } else if (v.end_time && isTime(v.start_time) && isTime(v.end_time)
    && (!v.end_date || v.end_date === v.start_date) && v.end_time <= v.start_time) {
    set('end_time', 'La hora de fin debe ser posterior a la de inicio (si termina otro día, indica la fecha de fin).');
  }
  if (v.repeat_until && !errors.repeat_until) {
    if (repeat === 'none') set('repeat_until', 'Solo se indica si el plan se repite.');
    else if (isISODate(v.start_date) && v.repeat_until < v.start_date) set('repeat_until', 'La repetición no puede terminar antes de la fecha del plan.');
  }

  if (chars(String(v.place ?? '').trim()) > PLACE_MAX) set('place', `Usa como máximo ${PLACE_MAX} caracteres.`);
  if (chars(String(v.notes ?? '').trim()) > NOTES_MAX) set('notes', `Usa como máximo ${NOTES_MAX} caracteres.`);
  const url = String(v.url ?? '').trim();
  if (url && !isPlanUrl(url)) set('url', 'Escribe el enlace completo, empezando por https:// y sin espacios.');
  if (v.category && !CATEGORY_KEYS.includes(v.category)) set('category', 'Elige una categoría.');
  if (v.who && !WHO_KEYS.includes(v.who)) set('who', 'Elige para quién es.');
  if (v.repeat && !REPEAT_KEYS.includes(v.repeat)) set('repeat', 'Elige una opción.');
  return errors;
}

// ---------- Formulario ----------

const endsSameDay = (v) => !v.end_date || v.end_date === v.start_date;
const midnightCandidate = (v) => !v.all_day && isTime(v.start_time) && v.start_time !== '00:00' && v.end_time === '00:00' && isISODate(v.start_date);

/**
 * Un plan del mismo día con hora de fin 0:00 (y una hora de inicio posterior) termina a
 * medianoche: se guarda con fin al día siguiente a las 0:00, como pide el servidor, sin tener
 * que marcar «Termina otro día». Devuelve una copia de `values` con esa fecha de fin.
 */
export function withMidnightEnd(values) {
  const v = { ...values };
  if (endsSameDay(v) && midnightCandidate(v)) v.end_date = addDays(v.start_date, 1);
  return v;
}

/** ¿Es un plan que termina a medianoche (fin al día siguiente a las 0:00)? Se edita como de un solo día. */
export function endsAtMidnightNextDay(values) {
  const v = values || {};
  return midnightCandidate(v) && v.end_date === addDays(v.start_date, 1);
}

// ---------- Edición con comprobación de cambios por campo ----------

/**
 * Lo que se envía al guardar: solo los campos que difieren de `base` (los valores del
 * formulario con los que se abrió) y, como base de cada uno, su valor exacto del estado (`raw`).
 */
export function planChanges(keys, values, base, raw) {
  const changes = {};
  const sentBase = {};
  for (const key of keys) {
    if (values[key] !== base[key]) {
      changes[key] = values[key];
      sentBase[key] = raw[key];
    }
  }
  return { changes, base: sentBase };
}

/**
 * Tras un conflicto (otro dispositivo cambió el plan mientras se editaba): `current`, lo que
 * muestra el formulario; `base` y `raw`, con lo que se abrió; `fresh` y `freshRaw`, el plan
 * actual; `conflicts`, los campos que ha rechazado el servidor.
 * - Los campos en conflicto y los que no se han tocado se recargan con el valor actual, que
 *   pasa a ser su base.
 * - Los que se han cambiado sin conflicto conservan lo escrito y su base anterior, para que el
 *   servidor los vuelva a comprobar al guardar.
 * Así, volver a guardar nunca deshace en silencio lo que cambió el otro.
 * Devuelve { reload: campos que hay que recargar en el formulario, base, raw }.
 */
export function mergeAfterConflict({ keys, current, base, raw, fresh, freshRaw, conflicts = [] }) {
  const nextBase = { ...base };
  const nextRaw = { ...raw };
  const reload = [];
  for (const key of keys) {
    if (!conflicts.includes(key) && current[key] !== base[key]) continue;
    nextBase[key] = fresh[key];
    nextRaw[key] = freshRaw[key];
    if (current[key] !== fresh[key]) reload.push(key);
  }
  return { reload, base: nextBase, raw: nextRaw };
}

// ---------- Archivo .ics (iCalendar, RFC 5545) ----------

/**
 * Escapa un texto de iCalendar: \ ; , y saltos de línea (como «\n»). Quita los caracteres de
 * control que el formato no admite (se conserva el tabulador).
 */
export function escapeIcsText(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

const utf8Bytes = (codePoint) => (codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4);

/** Longitud en bytes UTF-8 de un texto. */
export function utf8ByteLength(text) {
  let total = 0;
  for (const ch of String(text ?? '')) total += utf8Bytes(ch.codePointAt(0));
  return total;
}

/**
 * Pliega una línea de iCalendar en trozos de 75 bytes como máximo (CRLF + un espacio al
 * principio de cada continuación), sin partir nunca un carácter de varios bytes.
 */
export function foldIcsLine(line) {
  const parts = [];
  let current = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of String(line)) {
    const size = utf8Bytes(ch.codePointAt(0));
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
      limit = 74; // el espacio inicial de la continuación también cuenta
    }
    current += ch;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** «2026-12-06» → «20261206». */
export const icsDate = (iso) => String(iso).replace(/-/g, '');

/** Fecha y hora en UTC: «20261129T101500Z». */
export function icsUtcStamp(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
}

/** Marca de tiempo ISO del servidor («2026-11-29T10:15:00Z») → «20261129T101500Z», o ''. */
function icsFromIsoTimestamp(ts) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/.exec(String(ts ?? ''));
  return match ? `${match[1]}${match[2]}${match[3]}T${match[4]}${match[5]}${match[6]}Z` : '';
}

const icsTime = (hhmm) => `${hhmm.replace(':', '')}00`;
const FREQ = { weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };

/**
 * Archivo .ics de un plan (con sus repeticiones) para añadirlo al calendario del móvil o del
 * ordenador. Las horas son «flotantes» (hora local, sin zona horaria), como se guardan aquí.
 * Un plan de todo el día usa fechas (VALUE=DATE) con fin exclusivo, como pide el estándar.
 * Las repeticiones mensuales y anuales siguen las mismas reglas que en la app (RFC 5545
 * descarta las fechas que no existen, como un 31 de abril o un 29 de febrero no bisiesto).
 * Opciones: `now` (DTSTAMP) y `categoryLabel`.
 */
export function buildIcs(event, { now = new Date(), categoryLabel = '' } = {}) {
  const ev = event || {};
  const start = ev.start_date;
  const end = ev.end_date && ev.end_date > start ? ev.end_date : start;
  const timed = isTimed(ev);
  const repeat = repeatOf(ev);
  const created = icsFromIsoTimestamp(ev.created_at);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Rumbo//Planes//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:rumbo-plan-${ev.id ?? 'nuevo'}${created ? `-${created}` : ''}@rumbo`,
    `DTSTAMP:${icsUtcStamp(now)}`,
  ];
  if (timed) {
    lines.push(`DTSTART:${icsDate(start)}T${icsTime(ev.start_time)}`);
    if (isTime(ev.end_time)) lines.push(`DTEND:${icsDate(end)}T${icsTime(ev.end_time)}`);
    else if (end !== start) lines.push(`DTEND:${icsDate(addDays(end, 1))}T000000`);
  } else {
    lines.push(`DTSTART;VALUE=DATE:${icsDate(start)}`, `DTEND;VALUE=DATE:${icsDate(addDays(end, 1))}`);
  }
  if (repeat !== 'none') {
    let rule = `FREQ=${FREQ[repeat]}`;
    if (isISODate(ev.repeat_until)) rule += `;UNTIL=${icsDate(ev.repeat_until)}${timed ? 'T235959' : ''}`;
    lines.push(`RRULE:${rule}`);
  }
  lines.push(`SUMMARY:${escapeIcsText(ev.title || 'Plan')}`);
  if (ev.place) lines.push(`LOCATION:${escapeIcsText(ev.place)}`);
  const description = [ev.notes, ev.url].filter(Boolean).join('\n\n');
  if (description) lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
  if (ev.url && isPlanUrl(ev.url)) lines.push(`URL:${ev.url}`);
  if (categoryLabel) lines.push(`CATEGORIES:${escapeIcsText(categoryLabel)}`);
  const modified = icsFromIsoTimestamp(ev.updated_at);
  if (modified) lines.push(`LAST-MODIFIED:${modified}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}

/** Nombre del archivo: «Cena en Casa Lola» → «cena-en-casa-lola.ics» («plan.ics» si queda vacío). */
export function icsFileName(title) {
  const base = String(title ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
  return `${base || 'plan'}.ics`;
}
