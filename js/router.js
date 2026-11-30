// Rutas dentro del fragmento de la URL (la parte tras «#», que nunca llega a ningún servidor):
//   #<secreto>                     → Resumen
//   #<secreto>/objetivos           → Objetivos (todas las pestañas)
//   #<secreto>/objetivos/<id>      → Objetivos de una pestaña
//   #<secreto>/objetivo/<id>       → Detalle de un objetivo
//   #<secreto>/ahorros             → Ahorros
//   #<secreto>/planes              → Planes (calendario compartido; el mes actual)
//   #<secreto>/planes/<AAAA-MM>    → Planes de un mes concreto
//   #<secreto>/regalos             → Regalos (listas de deseos)
//   #<secreto>/regalos/a | b       → Lista de regalos de una de las dos personas
//   #<secreto>/contratos           → Contratos (acuerdos que firmáis los dos)
//   #<secreto>/contrato/<id>       → Un contrato
//   #<secreto>/ajustes             → Ajustes
//   #<secreto>/ajustes/<sección>   → Una página de Ajustes (vosotros, apariencia, pestanas…)
//   #<secreto>/bienvenida          → Enlace recién creado (antes de entrar en el espacio)
// Compatibilidad: la ruta antigua #<secreto>/tab/<id> lleva a #<secreto>/objetivos/<id>.
// Cualquier otra ruta lleva al Resumen.

/** Páginas de Ajustes (el valor es el fragmento de la URL); las mismas claves que PAGES en js/views/settings.js. */
export const SETTINGS_SECTIONS = ['vosotros', 'pestanas', 'enlace', 'apariencia', 'dispositivo', 'sobre'];

const isId = (value) => /^\d+$/.test(value || '');

/** ¿Es «AAAA-MM» un mes válido (mes del 01 al 12)? */
export function isMonthKey(value) {
  return /^[12]\d{3}-(0[1-9]|1[0-2])$/.test(String(value ?? ''));
}

/** ¿Es una de las dos personas del espacio ('a' o 'b')? */
export const isPerson = (value) => value === 'a' || value === 'b';

/**
 * Lee el fragmento. Devuelve { secret, route, legacy }; `legacy` indica que la dirección
 * usaba una ruta antigua y conviene reescribirla con buildHash().
 */
export function parseHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return { secret: null, route: { name: 'home' }, legacy: false };
  const [secret, section, id] = raw.split('/');
  let route;
  let legacy = false;
  if (!section) route = { name: 'summary' };
  else if (section === 'objetivos') route = isId(id) ? { name: 'goals', id: Number(id) } : { name: 'goals' };
  else if (section === 'objetivo' && isId(id)) route = { name: 'goal', id: Number(id) };
  else if (section === 'ahorros') route = { name: 'savings' };
  else if (section === 'planes') route = isMonthKey(id) ? { name: 'planner', month: id } : { name: 'planner' };
  else if (section === 'regalos') route = isPerson(id) ? { name: 'gifts', person: id } : { name: 'gifts' };
  else if (section === 'contratos') route = { name: 'contracts' };
  else if (section === 'contrato') route = isId(id) ? { name: 'contract', id: Number(id) } : { name: 'contracts' };
  else if (section === 'ajustes') route = SETTINGS_SECTIONS.includes(id) ? { name: 'settings', section: id } : { name: 'settings' };
  else if (section === 'bienvenida') route = { name: 'welcome' };
  else if (section === 'tab' && isId(id)) { route = { name: 'goals', id: Number(id) }; legacy = true; }
  else route = { name: 'summary' };
  return { secret, route, legacy };
}

export function routePath(route) {
  switch (route && route.name) {
    case 'goals': return route.id != null ? `/objetivos/${route.id}` : '/objetivos';
    case 'goal': return `/objetivo/${route.id}`;
    case 'savings': return '/ahorros';
    case 'planner': return isMonthKey(route.month) ? `/planes/${route.month}` : '/planes';
    case 'gifts': return isPerson(route.person) ? `/regalos/${route.person}` : '/regalos';
    case 'contracts': return '/contratos';
    case 'contract': return isId(String(route.id ?? '')) ? `/contrato/${route.id}` : '/contratos';
    case 'settings': return route.section ? `/ajustes/${route.section}` : '/ajustes';
    case 'welcome': return '/bienvenida';
    default: return '';
  }
}

export function buildHash(secret, route) {
  return `#${secret}${routePath(route)}`;
}

const ROUTE_KEYS = ['id', 'section', 'month', 'person'];

export function sameRoute(a, b) {
  return !!a && !!b && a.name === b.name && ROUTE_KEYS.every((key) => (a[key] ?? null) === (b[key] ?? null));
}

/** Dirección base de la web (sin fragmento), válida en https://usuario.github.io/repo/. */
export function baseUrl() {
  return location.origin + location.pathname + location.search;
}

/** Enlace completo para compartir: <web>#<secreto>. */
export function spaceLink(secret) {
  return `${baseUrl()}#${secret}`;
}

/**
 * Solo en tests/app-local.html (modo de pruebas con PGlite): nombre de la base de datos
 * local elegida con ?db=<nombre>, para que varias pestañas prueben a la vez cada una con
 * sus datos. Se limpia a [a-z0-9-] y 24 caracteres como máximo; sin parámetro (o si queda
 * vacío) devuelve null y se usa la base de datos de siempre.
 */
export function localTestDb(search = typeof location === 'undefined' ? '' : location.search) {
  let value = null;
  try {
    value = new URLSearchParams(search).get('db');
  } catch {
    return null;
  }
  const clean = String(value || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  return clean || null;
}
