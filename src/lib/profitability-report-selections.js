const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => object(value) && Object.hasOwn(value, key) ? value[key] : undefined;
const revision = value => Number.isSafeInteger(value) && value >= 0;

export function selectionScopeKey({ basis, month, currency } = {}) {
  if (!['profitability', 'cash'].includes(basis) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') || !/^[A-Z]{3}$/.test(currency || '')) return null;
  return `${basis}:${month}:${currency}`;
}

export function indexReportSelections(documents = []) {
  const index = new Map();
  for (const document of Array.isArray(documents) ? documents : []) {
    if (!object(document)) continue;
    const key = selectionScopeKey(document);
    if (!key || !revision(document.revision) || !object(document.decisions)) continue;
    if (!index.has(key) || document.revision > index.get(key).revision) index.set(key, document);
  }
  return index;
}

// Documents are shared report preferences, never authority to include an ineligible source.
export function resolveReportSelection(documents, scope) {
  const index = documents instanceof Map ? documents : indexReportSelections(documents);
  const document = index.get(selectionScopeKey(scope));
  const valid = value => object(value) && typeof value.included === 'boolean' && revision(value.revision)
    && value.revision <= document.revision;
  const category = own(document?.decisions?.categories, scope.category);
  const item = own(document?.decisions?.items, scope.id) ?? own(document?.decisions?.items, scope.previousId);
  const categoryChoice = valid(category) && (scope.defaultIncluded !== false || !category.included) ? category : null;
  const reset = own(document?.decisions?.items, scope.defaultId);
  const itemChoice = valid(item) && !(valid(reset) && reset.revision >= item.revision) ? item : null;
  const choice = itemChoice && (scope.itemOverride || !categoryChoice || itemChoice.revision > categoryChoice.revision) ? 'item' : categoryChoice ? 'category' : 'default';
  const selected = choice === 'item' ? itemChoice : categoryChoice;
  return { included: selected?.included ?? (scope.defaultIncluded !== false), choice, revision: selected?.revision ?? 0, document_revision: document?.revision ?? 0 };
}

export function reportSelectionMetadata(row, basis, documents, eligible = row.selection_eligible === true, itemOverride = false) {
  const keys = reportSelectionKeys(row, itemOverride);
  const scope = { basis, month: row.month, currency: row.currency, ...keys, itemOverride, defaultIncluded: row.selection_default_included };
  const allowed = ['KTC', 'NextTrade'].includes(row.company) && eligible && !!row.id && !!selectionScopeKey(scope);
  const selected = allowed ? resolveReportSelection(documents, scope) : { included: true, choice: 'default', revision: 0, document_revision: 0 };
  return { selection_eligible: allowed, report_selected: selected.included, selection_basis: basis,
    selection_item_key: keys.id, selection_category_key: keys.category,
    selection_choice: selected.choice, selection_revision: selected.revision, selection_document_revision: selected.document_revision,
    report_excluded: allowed && selected.choice !== 'default' && !selected.included };
}

// Nextrade overlay choices share the report document, never KTC's category keys.
export function reportSelectionKeys(row, itemOverride = false) {
  const prefix = row.company === 'NextTrade' ? 'nexttrade:' : '';
  const id = prefix + row.id;
  // A later reset restores category/default behavior using the existing revisioned store.
  return { id, category: prefix + row.category, previousId: row.previous_selection_id,
    ...(itemOverride ? { defaultId: 'default:' + id } : {}) };
}
