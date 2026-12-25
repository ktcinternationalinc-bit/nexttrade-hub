// The Nextrade order page: the words it uses for each stage, and where each section is on the page (Max 10 Dec 2026: "a button that
// will take me to the exact place where i can update or fix the issue"). The anchors are the ids the stage forms already have on the
// live order page (…/admin/orders/edit-order/<id>, in the production baseline of 14 Nov): the browser opens the page at that section.
// Pure, no imports — safe for the screens and the server. SWC-safe (var + concatenation).
export var STAGE_WORDS = { pending: 'Order created', preload: 'Pre-Load Ready', shipping_in_process: 'Shipping In Process', shipped: 'Shipped',
  post_loading_documentation: 'Post Load Documentation', end_stage: 'End Stage', closed: 'Closed', cancelled: 'Cancelled' };

export var NEXTRADE_SECTIONS = {
  order_details: { label: 'Order details (top of the page)', anchor: '' },
  preload: { label: 'Pre-Load Ready', anchor: 'preload_status_submission' },
  shipping_in_process: { label: 'Shipping In Process', anchor: 'shipping_in_process_status_submission' },
  shipped: { label: 'Shipped', anchor: 'shipped_status_submission' },
  post_loading_documentation: { label: 'Post Load Documentation', anchor: 'post_loading_documentation_status_submission' },
  end_stage: { label: 'End Stage', anchor: 'end_stage_status_submission' },
  closed: { label: 'Closed', anchor: 'closed_status_submission' },
  hub: { label: 'the Hub', anchor: '' }
};
export var NOT_SENT_WORDS = 'not sent to the Hub — check in Nextrade';

// The order queue page of one order in Nextrade (…/admin/orders/pending-order-queue/<id>, there since the 14 Nov baseline). v55.83-AKC
export function queueLink(orderLink) {
  var m = String(orderLink || '').match(/^(https:\/\/[^\s#]+\/admin\/orders)\/edit-order\/(\d+)$/);
  return m ? m[1] + '/pending-order-queue/' + m[2] : null;
}

export function sectionLabel(section) { return (NEXTRADE_SECTIONS[section] || {}).label || String(section || ''); }

// The link to one section of an order's Nextrade page. orderLink = …/admin/orders/edit-order/<id>; null when the warehouse address is
// not known or the section is in the Hub (nothing to open in Nextrade).
export function sectionLink(orderLink, section) {
  if (!orderLink || section === 'hub' || !/^https:\/\/[^\s#]+\/admin\/orders\/edit-order\/\d+$/.test(String(orderLink))) { return null; }
  var s = NEXTRADE_SECTIONS[section] || {};
  return String(orderLink) + (s.anchor ? '#' + s.anchor : '');
}
