import {
  balances, transfers, plan, unresolved, matchCandidates, effectiveMatches
} from './engine.js';

const moneyFormat = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short'
});
const money = value => value == null ? 'Unknown' : moneyFormat.format(value / 100);
const date = value => value ? dateFormat.format(new Date(value)) : 'Unknown';
const eventDate = record => record.timestamp_precision === 'date'
  ? record.occurred_at.slice(0, 10) : date(record.occurred_at);
const cardName = card => card.account_id + ' / •' + card.card_last4;
const eligibleCards = state => state.cards.filter(card =>
  card.status === 'active' && card.reloadable === true && !card.replacement_card_id
);

export function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function card(title) {
  const element = node('article', undefined, 'card');
  element.append(node('h3', title));
  return element;
}

function row(label, value) {
  const element = node('div', undefined, 'row');
  element.append(node('span', label), node('strong', value));
  return element;
}

function button(label, onClick) {
  const element = node('button', label);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

function option(value, label) {
  const element = node('option', label);
  element.value = value;
  return element;
}

function field(label, input, wide = false) {
  const element = node('label', label, wide ? 'wide' : undefined);
  element.append(input);
  return element;
}

export function renderOverview(root, state) {
  root.replaceChildren(node('h2', 'Balances'));
  if (!state.cards.length) {
    root.append(node('p', 'No records yet. Open Workspace to import canonical JSON.', 'card'));
  }
  const grid = node('div', undefined, 'grid');
  for (const balance of balances(state)) {
    const c = balance.card;
    const item = card(cardName(c));
    const reloadable = c.reloadable === null ? 'unknown' : c.reloadable ? 'yes' : 'no';
    item.append(
      node('div', money(balance.balance), 'amount'),
      node('p', c.status + ' · reloadable ' + reloadable, 'muted'),
      node('p', 'Issuer report: ' + date(balance.as_of), 'muted')
    );
    if (balance.alternatives.length > 1) {
      item.append(node('p', 'Conflicting latest reports: ' + balance.alternatives.map(money).join(' / '), 'warn'));
    }
    if (balance.discrepancies.length) {
      const details = node('details');
      details.append(node('summary', balance.discrepancies.length + ' reconciliation warning(s)'));
      for (const gap of balance.discrepancies) {
        const description = gap.type === 'balance_gap'
          ? ' · difference ' + money(gap.delta) : ' · conflicting reports';
        details.append(node('p', date(gap.at) + description, 'muted'));
      }
      item.append(details);
    }
    grid.append(item);
  }
  root.append(grid);
  const evidence = transfers(state);
  const transferCard = card('Transfer evidence');
  transferCard.append(
    row('Matched pairs', String(evidence.pairs.length)),
    row('Unpaired events', String(evidence.unpaired.length))
  );
  for (const pair of evidence.pairs) {
    const label = '•' + pair.from.card_last4 + ' → •' + pair.to.card_last4
      + (pair.linked ? '' : ' (lineage unconfirmed)');
    transferCard.append(row(label, money(pair.amount)));
  }
  root.append(transferCard);
}

function renderProjection(state, c) {
  const projection = plan(state, c.card_id);
  const item = card(cardName(c));
  for (const next of projection.dates) {
    item.append(
      row(date(next.at), money(next.amount)),
      node('p', 'Known-commitment funding estimate: ' + money(next.minimum_additional_funds)
        + ' additional; ' + (next.standard_reload_count ?? '?') + ' × $500 planning loads', 'muted')
    );
  }
  if (!projection.dates.length) {
    item.append(node('p', 'No eligible date found in modeled commitments.', 'warn'));
  }
  if (projection.unknown_exposure) {
    item.append(node('p', 'Unresolved notice exposure (not verified outstanding): '
      + money(projection.unknown_exposure), 'muted'));
  }
  if (projection.warnings.length) {
    item.append(node('p', projection.warnings.join(' · '), 'warn'));
  }
  return item;
}

function renderPending(state, onResolve) {
  const item = card('Unresolved payment notices / plans');
  item.append(node('p', effectiveMatches(state).length
    + ' exact scheduled-to-posted matches; other creation notices require review.', 'muted'));
  for (const account of new Set(state.cards.map(c => c.account_id))) {
    for (const record of unresolved(state, account)) {
      const detail = node('div', undefined, 'notice-item');
      detail.append(
        node('p', account + ' •' + record.card_last4 + ' — ' + money(record.amount_cents) + ' · ' + eventDate(record)),
        node('p', record.scheduled_at ? 'Scheduled: ' + date(record.scheduled_at) : 'Execution unknown', 'muted')
      );
      const actions = node('div', undefined, 'actions');
      const matches = matchCandidates(state, record);
      if (matches.length) {
        const select = node('select');
        select.setAttribute('aria-label', 'Posted payment match');
        for (const posted of matches) {
          select.append(option(posted.fingerprint,
            eventDate(posted) + ' •' + posted.card_last4 + ' ' + money(posted.amount_cents)));
        }
        actions.append(select, button('Confirm match', () => onResolve(record, 'matched', select.value)));
      }
      actions.append(
        button('Not pending', () => onResolve(record, 'not_pending', null)),
        button('Cancelled', () => onResolve(record, 'cancelled', null))
      );
      detail.append(actions);
      item.append(detail);
    }
  }
  return item;
}

function renderPlanForm(cards, onPlan) {
  const item = card('Add planned payment');
  const form = node('form');
  const select = node('select');
  select.setAttribute('aria-label', 'Card');
  for (const c of cards) select.append(option(c.card_id, cardName(c)));
  const amount = node('input');
  Object.assign(amount, { type: 'number', min: '0.01', max: '1000', step: '0.01', value: '1000', required: true });
  amount.setAttribute('aria-label', 'Principal CAD');
  const when = node('input');
  when.placeholder = '2027-06-01T15:00:00-04:00';
  when.required = true;
  when.setAttribute('aria-label', 'Scheduled execution ISO timestamp with offset');
  const save = node('button', 'Save plan', 'primary');
  save.type = 'submit';
  save.disabled = !cards.length;
  form.append(field('Card', select), field('Principal (CAD)', amount),
    field('Scheduled execution (ISO timestamp with offset)', when, true), save);
  form.addEventListener('submit', event => {
    event.preventDefault();
    onPlan(select.value, amount.value, when.value);
  });
  item.append(form);
  return item;
}

export function renderPlanner(root, state, { onPlan, onResolve }) {
  root.replaceChildren(node('h2', 'Next payments'),
    node('p', 'Conditional projections, not issuer authorization. ET · actual processing basis assumed.', 'muted'));
  const cards = eligibleCards(state);
  if (!cards.length) root.append(node('p', 'No confirmed active reloadable card.'));
  const grid = node('div', undefined, 'grid');
  for (const c of cards) grid.append(renderProjection(state, c));
  root.append(grid, renderPending(state, onResolve), renderPlanForm(cards, onPlan));
}

export function renderRecords(root, state, selected, onFilter) {
  root.replaceChildren(node('h2', 'Records'));
  const filter = node('select');
  filter.setAttribute('aria-label', 'Filter card');
  filter.append(option('all', 'All cards'));
  for (const c of state.cards) filter.append(option(c.card_id, cardName(c)));
  filter.value = selected;
  filter.addEventListener('change', () => onFilter(filter.value));
  root.append(field('Filter card', filter));
  const table = node('table');
  const head = node('thead');
  const heading = node('tr');
  for (const label of ['Time (ET)', 'Card', 'Type', 'Amount', 'Reported balance', 'Evidence']) {
    const th = node('th', label);
    th.scope = 'col';
    heading.append(th);
  }
  head.append(heading);
  const body = node('tbody');
  const records = state.records.filter(record => selected === 'all' || record.card_id === selected)
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  for (const record of records) {
    const tr = node('tr');
    const values = [eventDate(record), '•' + record.card_last4, record.type,
      money(record.amount_cents), money(record.reported_balance_cents), record.evidence_status];
    values.forEach((value, index) => tr.append(node('td', value, index === 3 || index === 4 ? 'num' : undefined)));
    body.append(tr);
  }
  table.append(head, body);
  const scroll = node('div', undefined, 'scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Transaction records table');
  scroll.append(table);
  root.append(scroll);
}
