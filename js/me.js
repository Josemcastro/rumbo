// «¿Quién usa este dispositivo?»: preferencia de ESTE dispositivo, nunca se envía a ningún
// sitio. Sirve para firmar como tú, reservar regalos para la otra persona y que no veas las
// sorpresas que te preparan.
// Va ligada a cada espacio: elegir a alguien en una demostración (o en otro espacio abierto en
// este navegador) no cambia quién eres en el vuestro. js/app.js indica el espacio abierto con
// setMeScope():
//  - espacio real: se guarda en localStorage con la clave «rumbo.me:<espacio>» ('a' o 'b'; sin
//    valor = sin indicar). <espacio> lo compone app.js con la base de datos (en
//    tests/app-local.html, también el nombre de ?db=) y el id del espacio, que no cambia al
//    regenerar el enlace;
//  - demostración: solo en memoria, mientras dure la visita (las demostraciones no se recuerdan);
//  - sin espacio abierto: nadie.
//
//   setMeScope(fn)                  → fn() devuelve { key, persist } del espacio abierto, o null
//   getMe()                         → 'a' | 'b' | null
//   setMe('a' | 'b' | null)         → guarda (null = «Sin indicar») y devuelve el valor guardado
//   whoAmIPicker(app, opciones)     → selector accesible con los dos nombres y «Sin indicar»

import { h, icon, nextId } from './ui.js';

const BASE_KEY = 'rumbo.me';
// Demostraciones, o si el navegador no deja guardar (modo privado estricto): solo en esta visita.
const memory = new Map(); // clave del espacio → 'a' | 'b'
let resolveScope = () => null;

/**
 * Indica cómo saber el espacio abierto: `fn()` devuelve { key, persist } o null.
 * `key` identifica el espacio en este dispositivo; `persist: false` (demostraciones) lo deja
 * solo en memoria.
 */
export function setMeScope(fn) {
  resolveScope = typeof fn === 'function' ? fn : () => null;
}

function currentScope() {
  let scope = null;
  try { scope = resolveScope(); } catch { scope = null; }
  if (!scope || scope.key === null || scope.key === undefined || scope.key === '') return null;
  return { key: `${BASE_KEY}:${scope.key}`, persist: scope.persist !== false };
}

const clean = (value) => (value === 'a' || value === 'b' ? value : null);

/** Quién usa este dispositivo en el espacio abierto: 'a', 'b' o null (sin indicar). */
export function getMe() {
  const scope = currentScope();
  if (!scope) return null;
  let stored = null;
  if (scope.persist) {
    try { stored = clean(localStorage.getItem(scope.key)); } catch { /* sin almacenamiento */ }
  }
  // En memoria solo queda lo que no se pudo guardar (o lo de una demostración).
  return stored || clean(memory.get(scope.key));
}

/**
 * Guarda quién usa este dispositivo en el espacio abierto ('a', 'b' o null para «Sin indicar»).
 * Devuelve el valor guardado (null si no hay ningún espacio abierto).
 */
export function setMe(value) {
  const scope = currentScope();
  if (!scope) return null;
  const v = clean(value);
  let saved = false;
  if (scope.persist) {
    try {
      if (v) localStorage.setItem(scope.key, v);
      else localStorage.removeItem(scope.key);
      saved = true;
    } catch { /* sin almacenamiento: solo durante esta visita */ }
  }
  if (saved || !v) memory.delete(scope.key);
  else memory.set(scope.key, v);
  return v;
}

/** Inicial para el círculo de cada persona («A»/«B» si aún no tiene nombre). */
function initialOf(app, person) {
  const space = (app.state && app.state.space) || {};
  const raw = String((person === 'a' ? space.name_a : space.name_b) || '').trim();
  if (!raw) return person.toUpperCase();
  let first = raw[0];
  try {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      first = new Intl.Segmenter('es', { granularity: 'grapheme' }).segment(raw)[Symbol.iterator]().next().value.segment;
    } else {
      first = Array.from(raw)[0];
    }
  } catch { /* se queda con el primer carácter */ }
  return first.toLocaleUpperCase('es');
}

/**
 * Selector «¿Quién usa este dispositivo?» (radios nativos: flechas del teclado, lector de
 * pantalla). Al elegir, guarda el valor con setMe() y llama a onChange(valor).
 * Opciones:
 *  - onChange(value)   'a' | 'b' | null, tras guardarlo.
 *  - compact           false: lista como la de Ajustes (círculo con la inicial y ✓).
 *                      true: control segmentado en una sola línea, para usarlo dentro de una vista.
 *  - legend            Texto de la leyenda (por defecto «¿Quién usa este dispositivo?»).
 *  - showLegend        Muestra la leyenda (por defecto, solo en la lista; en compacto queda
 *                      oculta a la vista pero la lee el lector de pantalla).
 *  - includeUnset      Incluye «Sin indicar» (por defecto true).
 * Devuelve el <fieldset>; fieldset.getValue() devuelve el valor actual.
 */
export function whoAmIPicker(app, {
  onChange = null, compact = false, legend = '¿Quién usa este dispositivo?', showLegend = !compact, includeUnset = true,
} = {}) {
  const names = app.names();
  const current = getMe() || '';
  const groupName = nextId('me');
  const options = [
    { value: 'a', label: names.a },
    { value: 'b', label: names.b },
    includeUnset ? { value: '', label: 'Sin indicar' } : null,
  ].filter(Boolean);

  const fieldset = h('fieldset', { class: ['who-picker', compact && 'is-compact'] },
    h('legend', { class: showLegend ? 'who-legend' : 'visually-hidden' }, legend));
  const list = h('div', { class: compact ? 'who-seg' : 'settings-list who-list' });
  for (const opt of options) {
    const id = nextId('me-opt');
    const input = h('input', {
      type: 'radio', name: groupName, id, value: opt.value, checked: opt.value === current,
      class: 'visually-hidden', dataset: { fk: `me-${opt.value || 'none'}${compact ? '-c' : ''}` },
    });
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const value = setMe(opt.value || null);
      if (onChange) onChange(value);
    });
    const label = compact
      ? h('label', { for: id, class: 'who-seg-option' }, h('span', { class: 'who-seg-text' }, opt.label))
      : h('label', { for: id, class: 'settings-row has-icon who-row' },
        h('span', { class: ['who-avatar', !opt.value && 'is-unset'], 'aria-hidden': 'true' },
          opt.value ? initialOf(app, opt.value) : icon('user')),
        h('span', { class: 'settings-row-title' }, opt.label),
        h('span', { class: 'who-check', 'aria-hidden': 'true' }, icon('check')));
    list.append(h('div', { class: 'who-option' }, input, label));
  }
  fieldset.append(list);
  fieldset.getValue = () => getMe();
  return fieldset;
}
