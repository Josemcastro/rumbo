// Vista «Contrato» (contrato/<id>): un contrato concreto.
// - Borrador: el documento tal como quedará, con «Editar» (editor en la página, ver
//   js/forms/contracts.js) y «Firmar como …».
// - Con una firma: texto bloqueado, «Pendiente de la firma de …» y «Retirar mi firma».
// - Firmado: solo lectura, sello «Firmado por ambos el …», imprimir o guardar en PDF y
//   rescindir de mutuo acuerdo (las dos personas firman la rescisión).
// - Rescindido: se conserva con todas sus firmas, marcado «Rescindido el …».
// El documento se pinta como un acuerdo privado español (REUNIDOS, EXPONEN, CLÁUSULAS…), con
// las firmas dibujadas (trazos SVG saneados) y la huella del contenido al pie. Las fórmulas que
// rodean el texto de la pareja salen de la versión con la que se creó el contrato (docFormat):
// cambiar la redacción de la app no altera lo ya firmado.
// Imprimir pasa por app.print(), que quita el enlace privado de la dirección mientras tanto.

import { h, icon, button, menuButton, notice, nextId, segmented, confirmSheet } from '../ui.js';
import { whoAmIPicker } from '../me.js';
import { templateByKey } from '../contract-templates.js';
import {
  PERSONS, LEGAL_NOTE, ordinalFemUpper, introParagraphs, paragraphs, docFormat, longDate, localDate, longDateTime,
  signatureOf, signaturesOf, hasSigned, missingSigners, partyName, partyNameIncomplete, joinNames,
  sanitizeSignaturePath, signatureViewBox, canonicalContractText, sha256Hex, shortHash, groupedHash, findPlaceholders,
} from '../contracts-utils.js';
import {
  renderDraftEditor, openSignSheet, openWithdrawSheet, openDeleteDraft, statusBadge, legalNote, modeKey,
  hasUnsavedChanges, holesText, restoreDraft, dropEditor,
} from '../forms/contracts.js';
import { renderMissing } from './goals.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function documentTitle(app) {
  const c = app.contract(app.route.id);
  if (!c) return 'Contrato';
  return c.status === 'draft' && app.memory.get(modeKey(c.id)) === 'edit' ? `Editar · ${c.title}` : c.title;
}

export function renderContractView(app) {
  const c = app.contract(app.route.id);
  if (!c) {
    // Recién eliminado desde esta pestaña: enseguida se vuelve a la lista.
    if (String(app.memory.get('ct-deleting')) === String(app.route.id)) return h('div', { class: 'view' });
    return renderMissing(app, 'Este contrato ya no existe', 'Puede que se haya eliminado desde otro dispositivo.',
      { route: { name: 'contracts' }, label: 'Ver los contratos' });
  }
  // Firmado o rescindido: el texto ya nunca se podrá editar, así que se olvida el editor. Si no,
  // se recupera lo que no se llegó a guardar antes de recargar la página (sessionStorage).
  if (c.status === 'signed' || c.status === 'rescinded') {
    dropEditor(app, c.id);
    app.memory.delete(modeKey(c.id));
  } else {
    restoreDraft(app, c.id);
  }
  const format = docFormat(c);
  const editing = !!format && c.status === 'draft' && app.memory.get(modeKey(c.id)) === 'edit';
  let body;
  if (!format) body = newerFormatPanel();
  else if (editing) body = renderDraftEditor(app, c);
  else body = [statePanel(app, c), renderDocument(app, c, format), closingActions(app, c)];
  return h('div', { class: ['view', 'ct-page', editing && 'is-editing'] },
    h('a', { class: 'back-link', href: app.href({ name: 'contracts' }), dataset: { fk: 'ct-back' } }, icon('chevronLeft'), h('span', null, 'Contratos')),
    header(app, c, editing),
    body);
}

/** Contrato creado por una versión más nueva de la app: su texto no se puede mostrar tal cual. */
function newerFormatPanel() {
  return panel('signing', 'alert', 'Recarga la página para ver este contrato',
    'Se creó con una versión más reciente de Rumbo, y esta copia de la app no puede mostrar su texto tal como es ni firmarlo.',
    actions(button('Recargar la página', () => window.location.reload(), { variant: 'primary', iconName: 'refresh', dataset: { fk: 'ct-reload' } })));
}

function header(app, c, editing) {
  const template = templateByKey(c.template);
  const created = longDate(localDate(c.created_at));
  const sub = editing
    ? 'Editando el borrador'
    : [template ? template.label : 'Acuerdo', created ? `creado el ${created}` : null].filter(Boolean).join(' · ');
  return h('header', { class: 'view-head view-head-center ct-head' },
    statusBadge(c.status),
    h('h1', { class: 'view-title' }, c.title),
    h('p', { class: 'view-sub' }, sub));
}

// ---------- Estado y acciones ----------

function signButtons(app, c, purpose, where) {
  const names = app.names();
  const me = app.me();
  const missing = missingSigners(c, purpose);
  const ordered = me && missing.includes(me) ? [me, ...missing.filter((p) => p !== me)] : missing;
  return ordered.map((p, i) => {
    const primary = i === 0 && (!me || p === me);
    const label = purpose === 'rescind' ? `Firmar la rescisión como ${names[p]}` : `Firmar como ${names[p]}`;
    const variant = primary ? (purpose === 'rescind' ? 'danger' : 'primary') : 'secondary';
    return button(label, () => openSignSheet(app, c.id, { signer: p, purpose }),
      { variant, iconName: 'signature', dataset: { fk: `ct-sign-${purpose}-${p}-${where}` } });
  });
}

/** «Retirar mi firma» para quien firmó (o para cualquiera si no se sabe quién usa el dispositivo). */
function withdrawButtons(app, c, purpose) {
  const names = app.names();
  const me = app.me();
  return PERSONS.filter((p) => hasSigned(c, p, purpose) && (!me || me === p)).map((p) => {
    const mine = me === p;
    let label;
    if (purpose === 'rescind') label = mine ? 'Retirar mi firma de la rescisión' : `Retirar la firma de ${names[p]} de la rescisión`;
    else label = mine ? 'Retirar mi firma' : `Retirar la firma de ${names[p]}`;
    return button(label, () => openWithdrawSheet(app, c.id, { signer: p, purpose }),
      { iconName: 'undo', dataset: { fk: `ct-withdraw-${purpose}-${p}` } });
  });
}

function printButton(app, label = 'Imprimir o guardar en PDF') {
  return button(label, () => app.print(), { iconName: 'printer', dataset: { fk: 'ct-print' } });
}

/** Selector «¿Quién usa este dispositivo?» cuando aún no se ha indicado (para firmar como tú). */
function whoPicker(app) {
  if (app.me()) return null;
  return h('div', { class: 'ct-who' },
    whoAmIPicker(app, { compact: true, showLegend: true, onChange: () => app.render() }),
    h('p', { class: 'field-hint' }, 'Así este dispositivo propone firmar con tu nombre.'));
}

function panel(tone, iconName, title, text, ...rest) {
  return h('section', { class: ['ct-state', `ct-state-${tone}`], 'aria-label': tone === 'rescinding' ? 'Estado de la rescisión' : 'Estado del contrato' },
    h('span', { class: 'ct-state-icon', 'aria-hidden': 'true' }, icon(iconName)),
    h('p', { class: 'ct-state-title' }, title),
    text ? h('p', { class: 'ct-state-text' }, text) : null,
    rest);
}

function actions(...items) {
  const list = items.flat().filter(Boolean);
  return list.length ? h('div', { class: 'ct-actions' }, list) : null;
}

function statePanel(app, c) {
  const names = app.names();
  if (c.status === 'draft') {
    const holes = findPlaceholders(c);
    return h('div', { class: 'ct-state-wrap' },
      panel('draft', 'pencil', 'Aún no lo ha firmado nadie', 'Revisad el texto con calma. Hasta que alguien lo firme, podéis cambiarlo; al firmar, queda fijado.',
        hasUnsavedChanges(app, c.id) ? notice('warning', 'Tienes cambios sin guardar en el editor. Este documento muestra la última versión guardada.') : null,
        holes.length ? notice('info', h('p', null, 'Quedan huecos por completar: ', h('span', { class: 'ct-holes' }, holesText(holes)), '.')) : null,
        PERSONS.some((p) => partyNameIncomplete(partyName(c, p)))
          ? notice('info', 'Para que el contrato identifique bien a las partes, poned nombre y apellidos en «Las partes» al editarlo.')
          : null,
        whoPicker(app),
        actions(
          button(hasUnsavedChanges(app, c.id) ? 'Seguir editando' : 'Editar', () => {
            app.memory.set(modeKey(c.id), 'edit');
            app.render();
            window.scrollTo(0, 0);
          }, { iconName: 'pencil', dataset: { fk: 'ct-edit' } }),
          signButtons(app, c, 'sign', 'top'),
          menuButton({
            label: 'Más opciones del borrador',
            iconName: 'more',
            iconOnly: true,
            buttonClass: 'btn btn-secondary btn-icon',
            dataset: { fk: 'ct-draft-more' },
            items: [
              { label: 'Imprimir el borrador', icon: 'printer', onSelect: () => app.print() },
              { label: 'Eliminar el borrador', icon: 'trash', danger: true, onSelect: () => openDeleteDraft(app, c.id) },
            ],
          }))));
  }
  if (c.status === 'signing') {
    const signed = PERSONS.filter((p) => hasSigned(c, p));
    const missing = missingSigners(c);
    const first = signed.length ? signatureOf(c, signed[0]) : null;
    // Cambios a medias en este dispositivo cuando el otro firmó: ya no se pueden guardar.
    const stranded = hasUnsavedChanges(app, c.id)
      ? notice('warning', h('p', null, 'Tenías cambios sin guardar en este borrador, pero ya tiene una firma y no se pueden guardar. Si se retira la firma, los recuperarás al editarlo.'),
        button('Descartar mis cambios', () => { dropEditor(app, c.id); app.render(); }, { small: true, dataset: { fk: 'ct-drop-edits' } }))
      : null;
    return panel('signing', 'clock', `Pendiente de la firma de ${joinNames(missing.map((p) => names[p]))}`,
      first ? `${names[signed[0]]} lo firmó el ${longDateTime(first.signed_at)}. El texto ya no se puede cambiar; para editarlo, primero hay que retirar esa firma.` : null,
      stranded,
      whoPicker(app),
      actions(signButtons(app, c, 'sign', 'top'), withdrawButtons(app, c, 'sign')));
  }
  if (c.status === 'signed') {
    const rescissions = PERSONS.filter((p) => hasSigned(c, p, 'rescind'));
    const sealed = panel('signed', 'shieldCheck', `Firmado por ambos el ${longDate(localDate(c.signed_at))}`,
      'El texto ya no se puede modificar ni eliminar: queda como constancia de lo que acordasteis.',
      actions(printButton(app), rescissions.length ? null : button('Rescindir de mutuo acuerdo', () => startRescission(app, c), { variant: 'danger-outline', iconName: 'close', dataset: { fk: 'ct-rescind' } })));
    if (!rescissions.length) return sealed;
    const missing = missingSigners(c, 'rescind');
    const s = signatureOf(c, rescissions[0], 'rescind');
    return h('div', { class: 'ct-state-wrap' }, sealed,
      panel('rescinding', 'alert', 'Rescisión pendiente',
        `${names[rescissions[0]]} firmó la rescisión el ${longDateTime(s.signed_at)}. Falta la firma de ${joinNames(missing.map((p) => names[p]))} para dejar el contrato sin efecto.`,
        actions(signButtons(app, c, 'rescind', 'top'), withdrawButtons(app, c, 'rescind'))));
  }
  return panel('rescinded', 'archive', `Rescindido el ${longDate(localDate(c.rescinded_at))}`,
    'Lo dejasteis sin efecto de mutuo acuerdo. El texto y todas las firmas se conservan como constancia.',
    actions(printButton(app)));
}

/** «Rescindir de mutuo acuerdo»: firma directamente quien usa el dispositivo; si no se sabe, se elige. */
function startRescission(app, c) {
  const me = app.me();
  if (me) { openSignSheet(app, c.id, { signer: me, purpose: 'rescind' }); return; }
  const names = app.names();
  const who = segmented({
    legend: '¿Quién firma la rescisión ahora?',
    name: 'ct-rescind-who',
    value: 'a',
    options: PERSONS.map((p) => ({ value: p, label: names[p] })),
  });
  confirmSheet(app, {
    title: 'Rescindir de mutuo acuerdo',
    message: 'Para dejar el contrato sin efecto tenéis que firmar la rescisión los dos. Empieza quien esté ahora con el dispositivo.',
    confirmLabel: 'Continuar',
    successMessage: null,
    build(form) { form.append(who); },
    async onConfirm() {
      const signer = who.getValue() || 'a';
      setTimeout(() => openSignSheet(app, c.id, { signer, purpose: 'rescind' }), 0);
      return true;
    },
  });
}

/** Después del documento: firmar (si falta alguien) y la nota legal. */
function closingActions(app, c) {
  const open = c.status === 'draft' || c.status === 'signing';
  const buttons = open ? signButtons(app, c, 'sign', 'bottom') : [];
  return h('div', { class: 'ct-closing' },
    buttons.length ? h('div', { class: 'ct-closing-sign' },
      h('p', { class: 'ct-closing-text' }, '¿Lo habéis leído entero y estáis de acuerdo?'),
      h('div', { class: 'ct-actions' }, buttons)) : null,
    legalNote());
}

// ---------- Documento ----------

function signatureSvg(d, label) {
  const clean = sanitizeSignaturePath(d);
  if (!clean) return h('span', { class: 'ct-sig-invalid' }, 'Firma no disponible');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', signatureViewBox(clean));
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('class', 'ct-sig-svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', clean);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2.5');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

function signatureBlock(c, person, purpose) {
  const s = signatureOf(c, person, purpose);
  const name = partyName(c, person);
  return h('div', { class: ['ct-sig', s ? 'is-signed' : 'is-pending'] },
    h('p', { class: 'ct-sig-party' }, name),
    h('div', { class: 'ct-sig-box' }, s ? signatureSvg(s.signature_svg, `Firma de ${s.typed_name}`) : null),
    h('p', { class: 'ct-sig-name' }, 'Fdo.: ', s ? s.typed_name : name),
    h('p', { class: 'ct-sig-date' }, s ? `Firmado el ${longDateTime(s.signed_at)}` : 'Pendiente de firma'));
}

/** Comprueba la huella también en este dispositivo (una vez por versión del contrato). */
function localCheck(app, c) {
  const key = `ct-verify-${c.id}-${c.content_hash}-${c.updated_at}`;
  const cached = app.memory.get(key);
  if (cached) return cached;
  app.memory.set(key, 'pending');
  sha256Hex(canonicalContractText(c))
    .then((hex) => {
      app.memory.set(key, hex === null ? 'unavailable' : hex === c.content_hash ? 'ok' : 'mismatch');
      if (app.route.name === 'contract' && String(app.route.id) === String(c.id)) app.render();
    })
    .catch(() => app.memory.set(key, 'unavailable'));
  return 'pending';
}

function verification(app, c) {
  if (c.status === 'draft') {
    return h('p', { class: 'ct-verify is-draft' }, icon('info'),
      h('span', null, 'Borrador: la huella cambia cada vez que se modifica el texto. Con la primera firma queda fijada.'));
  }
  const local = localCheck(app, c);
  if (c.integrity_ok === true && local !== 'mismatch') {
    // En papel no se imprime (styles/contracts.css): podría leerse como una certificación.
    const of = signaturesOf(c, 'sign').length === 1 ? 'de la firma' : 'de las firmas';
    return h('p', { class: 'ct-verify is-ok' }, icon('shieldCheck'),
      h('span', null, h('strong', null, 'Contenido verificado. '),
        local === 'ok'
          ? `El texto coincide con la huella ${of}; comprobado también en este dispositivo.`
          : `El texto coincide con la huella ${of}.`));
  }
  return h('p', { class: 'ct-verify is-bad' }, icon('alert'),
    h('span', null, h('strong', null, 'No se ha podido verificar el contenido. '),
      'El texto guardado no coincide con la huella registrada al firmar: puede que se haya modificado fuera de Rumbo.'));
}

function docFooter(app, c) {
  const memKey = `ct-hash-${c.id}`;
  const open = !!app.memory.get(memKey);
  const fullId = nextId('ct-hash');
  const toggle = h('button', {
    type: 'button', class: 'ct-hash-toggle', 'aria-expanded': String(open), 'aria-controls': fullId,
    dataset: { fk: `ct-hash-toggle-${c.id}` },
  }, open ? 'Ocultar' : 'Ver completa');
  toggle.addEventListener('click', () => {
    app.memory.set(memKey, !open);
    app.render();
  });
  const draft = c.status === 'draft';
  return h('footer', { class: 'ct-doc-foot' },
    h('p', { class: ['ct-hash-label', !draft && 'ct-only-screen'] }, 'Huella digital del contenido (SHA-256)'),
    draft ? null : h('p', { class: 'ct-hash-label ct-only-print' }, 'Huella SHA-256 registrada por Rumbo (sin verificación de identidad)'),
    h('p', { class: 'ct-hash-row' },
      h('code', { class: 'ct-hash-short', title: c.content_hash }, shortHash(c.content_hash)),
      toggle),
    h('code', { id: fullId, class: 'ct-hash-full', hidden: !open }, groupedHash(c.content_hash)),
    verification(app, c),
    // En pantalla la nota va bajo el documento (.ct-closing); en papel, al pie del documento.
    h('p', { class: 'ct-doc-legal ct-only-print' }, LEGAL_NOTE));
}

/** Marca sobre el título: borrador, pendiente de una firma o rescindido. */
function ribbon(c) {
  if (c.status === 'draft') return h('p', { class: 'ct-doc-ribbon' }, 'Borrador · sin firmar');
  if (c.status === 'signing') {
    const missing = joinNames(missingSigners(c).map((p) => partyName(c, p)));
    return h('p', { class: 'ct-doc-ribbon' }, `Pendiente de firma · falta la firma de ${missing}`);
  }
  if (c.status === 'rescinded') return h('p', { class: 'ct-doc-ribbon is-rescinded' }, `Rescindido el ${longDate(localDate(c.rescinded_at))}`);
  return null;
}

/** El documento, con las fórmulas `f` de su versión (docFormat). */
function renderDocument(app, c, f) {
  const intro = introParagraphs(c.intro);
  const clauses = Array.isArray(c.clauses) ? c.clauses : [];
  const signedOn = c.signed_at ? localDate(c.signed_at) : null;
  const rescissions = signaturesOf(c, 'rescind');
  const heading = (text) => h('h3', { class: 'ct-doc-heading' }, text);
  const [before, between, after] = f.parties;

  return h('article', { class: ['ct-doc', `is-${c.status}`], 'aria-label': 'Texto del contrato' },
    ribbon(c),
    h('h2', { class: 'ct-doc-title' }, c.title),
    h('p', { class: 'ct-doc-place' }, f.placeDate(c, signedOn)),
    heading(f.headings.parties),
    h('p', null, before, h('strong', null, c.party_a_name), between, h('strong', null, c.party_b_name), after),
    h('p', null, intro.length ? f.capacity : `${f.capacity} ${f.agreeWithoutRecitals}`),
    intro.length ? [
      heading(f.headings.recitals),
      h('div', { class: 'ct-doc-exponen' }, intro.map((p) => h('p', null,
        p.numeral ? h('span', { class: 'ct-doc-num' }, `${p.numeral}.`) : null, p.numeral ? ' ' : null, p.text))),
      h('p', null, f.agreeAfterRecitals),
    ] : null,
    heading(f.headings.clauses),
    h('div', { class: 'ct-doc-clauses' }, clauses.map((cl, i) => {
      const title = String(cl.title || '').trim();
      return h('section', { class: 'ct-doc-clause' },
        h('h4', { class: 'ct-doc-clause-title' },
          h('span', { class: 'ct-doc-ordinal' }, `${ordinalFemUpper(i + 1)}.`),
          title ? ` ${title}${/[.:;!?…]$/.test(title) ? '' : '.'}` : null),
        paragraphs(cl.body).map((p) => h('p', null, p)));
    })),
    h('p', { class: 'ct-doc-vigencia' }, f.term(c)),
    h('p', { class: 'ct-doc-closing' }, f.closing(c)),
    h('section', { class: 'ct-doc-sigs', 'aria-labelledby': `ct-sigs-${c.id}` },
      h('h3', { id: `ct-sigs-${c.id}`, class: 'visually-hidden' }, 'Firmas'),
      h('div', { class: 'ct-sigs' }, PERSONS.map((p) => signatureBlock(c, p, 'sign')))),
    rescissions.length || c.status === 'rescinded' ? h('section', { class: 'ct-doc-rescission' },
      heading(f.headings.rescission),
      h('p', null, c.status === 'rescinded' ? f.rescinded(longDate(localDate(c.rescinded_at))) : f.rescissionPending),
      h('div', { class: 'ct-sigs' }, PERSONS.map((p) => signatureBlock(c, p, 'rescind')))) : null,
    docFooter(app, c));
}
