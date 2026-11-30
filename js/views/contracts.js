// Vista «Contratos» (barra: «Contrato»): los acuerdos que escribís y firmáis los dos, en
// secciones «Pendientes de firma», «Borradores», «Firmados» y «Rescindidos», con
// «Nuevo contrato» (elegir plantilla) y la nota legal.

import { h, icon, button, nextId } from '../ui.js';
import { formatDateShort, todayISO } from '../format.js';
import { templateByKey } from '../contract-templates.js';
import {
  PERSONS, longDate, localDate, hasSigned, signatureOf, missingSigners, joinNames,
} from '../contracts-utils.js';
import { openNewContract, statusBadge, legalNote, hasUnsavedChanges } from '../forms/contracts.js';

const SECTIONS = [
  { status: 'signing', title: 'Pendientes de firma' },
  { status: 'draft', title: 'Borradores' },
  { status: 'signed', title: 'Firmados' },
  { status: 'rescinded', title: 'Rescindidos' },
];

export function documentTitle() {
  return 'Contratos';
}

export function renderContractsView(app) {
  const contracts = Array.isArray(app.state.contracts) ? app.state.contracts : [];
  const newButton = button('Nuevo contrato', () => openNewContract(app), { variant: 'primary', iconName: 'plus', dataset: { fk: 'ct-new' } });

  if (!contracts.length) {
    return h('div', { class: 'view ct-list' },
      h('header', { class: 'view-head view-head-center' }, h('h1', { class: 'view-title' }, 'Contratos')),
      h('div', { class: 'empty empty-page ct-empty' },
        icon('contract'),
        h('h2', { class: 'empty-title' }, 'Vuestros acuerdos, por escrito'),
        h('p', { class: 'empty-text' }, 'Escribid lo que acordáis —gastos, tareas, convivencia…—, firmadlo los dos y tendréis constancia de lo que habéis pactado. Una vez firmado, ya no se puede cambiar.'),
        newButton),
      legalNote('ct-legal-list'));
  }

  return h('div', { class: 'view ct-list' },
    h('header', { class: 'view-head view-head-center' },
      h('h1', { class: 'view-title' }, 'Contratos'),
      h('p', { class: 'view-sub' }, 'Vuestros acuerdos por escrito, firmados por los dos.')),
    h('div', { class: 'ct-new-row' }, newButton),
    SECTIONS.map(({ status, title }) => {
      const items = contracts.filter((c) => c.status === status);
      if (!items.length) return null;
      const headingId = nextId('ct-sec');
      return h('section', { class: 'section', 'aria-labelledby': headingId },
        h('h2', { id: headingId, class: 'section-title' }, title, h('span', { class: 'ct-count' }, ` · ${items.length}`)),
        h('div', { class: 'ct-cards' }, items.map((c) => contractCard(app, c))));
    }),
    legalNote('ct-legal-list'));
}

function contractCard(app, c) {
  const names = app.names();
  const me = app.me();
  const today = todayISO();
  const template = templateByKey(c.template);
  const titleId = nextId('ct-card');
  const lines = [];
  let alert = null;

  if (c.status === 'draft') {
    const updated = localDate(c.updated_at);
    lines.push(updated ? `Modificado el ${formatDateShort(updated, today)}` : 'Sin firmar');
    if (hasUnsavedChanges(app, c.id)) alert = 'Tienes cambios sin guardar en este dispositivo';
  } else if (c.status === 'signing') {
    const missing = missingSigners(c);
    const signer = PERSONS.find((p) => hasSigned(c, p));
    const s = signer ? signatureOf(c, signer) : null;
    alert = me && missing.includes(me) ? 'Te falta firmar a ti' : `Falta la firma de ${joinNames(missing.map((p) => names[p]))}`;
    if (s) lines.push(`${names[signer]} firmó el ${formatDateShort(localDate(s.signed_at), today)}`);
  } else if (c.status === 'signed') {
    lines.push(`Firmado por ambos el ${longDate(localDate(c.signed_at))}`);
    if (c.end_date && c.end_date < today) lines.push(`Vigencia terminada el ${formatDateShort(c.end_date, today)}`);
    else if (c.effective_date && c.effective_date > today) lines.push(`Entra en vigor el ${formatDateShort(c.effective_date, today)}`);
    else if (c.end_date) lines.push(`Vigente hasta el ${formatDateShort(c.end_date, today)}`);
    const rescindMissing = missingSigners(c, 'rescind');
    if (rescindMissing.length === 1) alert = `Rescisión pendiente: falta la firma de ${names[rescindMissing[0]]}`;
  } else if (c.status === 'rescinded') {
    lines.push(`Rescindido el ${longDate(localDate(c.rescinded_at))}`);
  }

  return h('article', { class: ['ct-card', `is-${c.status}`], 'aria-labelledby': titleId },
    h('span', { class: 'ct-card-icon', 'aria-hidden': 'true' }, icon(template ? template.icon : 'contract')),
    h('div', { class: 'ct-card-body' },
      h('h3', { class: 'ct-card-title', id: titleId },
        h('a', { class: 'stretched-link', href: app.href({ name: 'contract', id: c.id }), dataset: { fk: `ct-card-${c.id}` } }, c.title)),
      h('div', { class: 'ct-card-badge' }, statusBadge(c.status)),
      lines.map((text) => h('p', { class: 'ct-card-meta' }, text)),
      alert ? h('p', { class: 'ct-card-alert' }, icon(c.status === 'draft' ? 'pencil' : 'signature'), h('span', null, alert)) : null));
}
