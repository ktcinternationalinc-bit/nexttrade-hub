// Render the real CRM panel with synthetic query results. No database, network or email.
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var React = require('react');
var render = require('react-dom/server').renderToStaticMarkup;
require('sucrase/register');
var dates = require('../src/lib/crm-history');
var people = require('../src/lib/crm-people-ids');
var now = Date.now();
function ago(days) { return new Date(now - days * 86400000).toISOString(); }

var rep = '438afdf1-bb9e-474b-8123-42862788cf1e';
var signIn = '3e3aeccf-d8b6-4bb1-a761-d72ce11f91a7';
var other = '65d25a31-f057-45f0-85ab-8dc3472329d2';
var map = people.signInIdMap([{ auth_user_id: signIn, profile_id: rep }]);
var users = [{ id: rep, name: 'Angela Price' }, { id: other, name: 'Sam Lee' }];
// CRMTab supplies only the customers this viewer may open. Every source also
// includes a restricted customer's row to catch missing visibility checks.
var customers = [
  { id: 'history', name: 'Elm Works', created_at: ago(160) },
  { id: 'email', name: 'Cedar Farm', created_at: ago(130) },
  { id: 'notes', name: 'Maple Supply', name_ar: 'القيقب', created_at: ago(100), assigned_rep: other },
  { id: 'visit', name: 'Oak Tools', created_at: ago(120) }
];
var history = [
  { id: 'h1', customer_id: 'history', action: 'updated', changed_at: ago(4), changed_by: rep, changes: { status: { from: 'lead', to: 'active' } } },
  { id: 'h2', customer_id: 'history', action: 'updated', changed_at: ago(8), changed_by: other, changes: { city: { from: 'PrivateCity', to: 'PrivateTown' } } },
  { id: 'h3', customer_id: 'restricted', action: 'updated', changed_at: ago(1), changed_by: rep, changes: { status: { to: 'RestrictedChange' } } }
];
var longNote = 'Quote requested. ' + 'Check quantity and size. '.repeat(8) + 'Include freight.';
var notes = [
  { id: 'n1', customer_id: 'notes', created_at: ago(45), created_by: null, note_text: 'Old inquiry' },
  { id: 'n2', customer_id: 'notes', created_at: ago(1), created_by: signIn, note_text: longNote },
  { id: 'n3', customer_id: 'notes', created_at: ago(7), created_by: 'unmapped', note_text: 'Sample shipped' },
  { id: 'n4', customer_id: 'history', created_at: ago(0), created_by: rep, note_text: '📊 Pipeline stage changed: duplicate' },
  { id: 'n5', customer_id: 'restricted', created_at: ago(1), created_by: rep, note_text: 'RestrictedNote' },
  { id: 'n6', customer_id: 'visit', created_at: ago(0), created_by: rep, note_text: '   ' }
];
function contact(id, customer, type, days, author, text) {
  return { id: id, customer_id: customer, contact_type: type, contacted_at: ago(days), contacted_by: author, notes: text };
}
var contacts = [
  contact('c1', 'email', 'email', 3, other, 'Brochure sent'),
  contact('c2', 'visit', 'visit', 2, signIn, 'Met the buyer'),
  contact('c3', 'restricted', 'visit', 1, rep, 'RestrictedVisit'),
  contact('c4', 'email', 'phone', 0, rep, 'Phone call'),
  contact('c5', 'email', 'whatsapp', 0, rep, 'Opened WhatsApp chat')
];

var state, buttons, opened;
var imports = {
  react: Object.assign({}, React, {
    useState: function (initial) {
      var value = state.shift();
      return [value === undefined ? initial : value, function () {}];
    },
    createElement: function (type, props) {
      var element = React.createElement.apply(React, arguments);
      if (type === 'button' && props && props.onClick) buttons.push(element);
      return element;
    }
  }),
  'crm-history': dates, 'crm-people-ids': people, 'active-users': require('../src/lib/active-users'),
  'et-time': { fmtET: function (iso) { return iso; } }, 'supabase': {}, 'hub-fetch': {}
};
var source = fs.readFileSync(path.join(__dirname, '../src/components/CrmActivityPanel.jsx'), 'utf8');
var code = require('sucrase').transform(source, { transforms: ['imports', 'jsx'], production: true }).code;
var panel = {};
new Function('exports', 'require', code)(panel, function (name) {
  var key = path.basename(name);
  assert.ok(Object.hasOwn(imports, key), 'Unexpected dependency ' + name);
  return imports[key];
});

function screen(view, options) {
  var f = options || {};
  buttons = [];
  opened = null;
  state = ['60d', view, f.who || 'all', true, history.slice(), notes.slice(), true, '', f.query || '',
    { rows: contacts.slice(), incomplete: false }, false, 0, f.order || 'desc'];
  var props = { customers: customers, users: users, lang: 'en', isAdmin: false,
    canSeeContact: function () { return false; }, onOpen: function (customer) { opened = customer; } };
  var html = render(React.createElement(panel.CrmPeopleContext.Provider, { value: { map: map } },
    React.createElement(panel.default, props)));
  // Exclude the filters themselves from assertions about displayed results.
  var text = html.replace(/<select\b[^>]*>[\s\S]*?<\/select>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  assert.doesNotMatch(text, /RestrictedNote|RestrictedVisit|RestrictedChange|PrivateCity|PrivateTown|duplicate|Phone call|Opened WhatsApp chat/);
  return text;
}
function ordered(text, labels) {
  var last = -1;
  labels.forEach(function (label) {
    var position = text.indexOf(label);
    assert.ok(position > last, 'Missing or misplaced ' + label + ' in ' + text);
    last = position;
  });
}

assert.equal(dates.periodStart('60d', now), ago(60));
assert.equal(dates.inPeriod(ago(60), ago(60)), true);
assert.equal(dates.inPeriod(ago(61), ago(60)), false);

var events = [
  { cid: 'mixed', kind: 'note', at: ago(2) },
  { cid: 'mixed', kind: 'updated', at: ago(1) },
  { cid: 'gone', kind: 'deleted', at: ago(0) },
  { cid: 'mixed', kind: 'note', at: ago(3) }
];
assert.deepEqual(dates.activityByCustomer(events, 'asc'), [{ latest: events[1], notes: 2, edits: 1 }],
  'Reversing presentation order must preserve the latest activity and both counts');

var summary = screen();
var names = ['Maple Supply', 'Oak Tools', 'Cedar Farm', 'Elm Works'];
names.forEach(function (name) {
  assert.equal(summary.split(name).length - 1, 1, 'Expected one customer summary for ' + name);
});
ordered(summary, names);
ordered(screen('customers', { order: 'asc' }), names.slice().reverse());
var byOther = screen('customers', { who: other });
ordered(byOther, ['Cedar Farm', 'Elm Works']);
assert.doesNotMatch(byOther, /Maple Supply|Oak Tools/, 'Filter on the author, independent of assigned rep');

var feed = screen('notes');
ordered(feed, ['Quote requested', 'Met the buyer', 'Brochure sent', 'Sample shipped', 'Old inquiry']);
assert.ok(feed.includes(longNote), 'The full note must be readable beyond the old 160 character limit');
assert.ok(feed.includes(ago(1)) && feed.includes('Angela Price'), 'Show when and by whom the note was written');
assert.match(feed, /Visit/);
assert.match(feed, /Email/);
assert.match(feed, /Author not recorded/);
assert.match(feed, /Unknown author/);
assert.doesNotMatch(feed, /Elm Works|unmapped/);
var customerButton = buttons.find(function (b) { return render(b).includes('Maple Supply'); });
assert.ok(customerButton, 'A note must offer a clickable customer');
customerButton.props.onClick();
assert.equal(opened, customers[2], 'Open the matching full CRM customer object');

var byRep = screen('notes', { who: rep });
assert.ok(byRep.includes(longNote) && byRep.includes('Met the buyer'));
assert.doesNotMatch(byRep, /Brochure sent|Sample shipped|Old inquiry/);
var search = screen('notes', { query: 'FREIGHT' });
assert.ok(search.includes(longNote));
assert.doesNotMatch(search, /Met the buyer|Brochure sent|Sample shipped|Old inquiry/);
var byCustomer = screen('notes', { query: 'oak tools' });
assert.match(byCustomer, /Met the buyer/);
assert.doesNotMatch(byCustomer, /Quote requested|Brochure sent/);
console.log('CRM customer summaries and team notes passed');
