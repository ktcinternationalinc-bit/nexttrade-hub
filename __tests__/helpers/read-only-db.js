// A stand-in for the Supabase client that can ONLY read. Any insert / update / upsert / delete / rpc throws, so a test that runs through
// it proves that nothing was written. It gives back only the columns that were asked for, keeps a list of the tables that were read, and
// a table can be made to fail (db.broken[name] = 'message').
function val(r, col) { var c = String(col); if (c.indexOf('->') < 0) { return r[c]; } var p = c.split(/->>?/); var v = r; p.forEach(function (k) { v = v === null || v === undefined ? v : v[k]; }); return v; }
function cmp(a, b) { if (typeof a === 'number' || typeof b === 'number') { return Number(a) - Number(b); } a = String(a); b = String(b); return a < b ? -1 : a > b ? 1 : 0; }
function like(v, pat) { return v !== null && v !== undefined && new RegExp('^' + String(pat).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '[\\s\\S]*') + '$', 'i').test(String(v)); }
var OPS = {
  eq: function (v, x) { return v !== null && v !== undefined && String(v) === String(x); }, neq: function (v, x) { return v !== null && v !== undefined && String(v) !== String(x); },
  gt: function (v, x) { return v !== null && v !== undefined && cmp(v, x) > 0; }, gte: function (v, x) { return v !== null && v !== undefined && cmp(v, x) >= 0; }, lt: function (v, x) { return v !== null && v !== undefined && cmp(v, x) < 0; }, lte: function (v, x) { return v !== null && v !== undefined && cmp(v, x) <= 0; },
  is: function (v, x) { return x === null || x === 'null' ? v === null || v === undefined : String(v) === String(x); }, like: like, ilike: like, in: function (v, x) { return (Array.isArray(x) ? x : String(x).replace(/^\(|\)$/g, '').split(',').map(function (t) { return t.replace(/^"|"$/g, ''); })).map(String).indexOf(String(v)) >= 0; }
};
function Query(db, name) { this.db = db; this.name = name; this.tests = []; this.sorts = []; this.cols = '*'; }
['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is', 'like', 'ilike', 'in'].forEach(function (op) { Query.prototype[op] = function (c, x) { this.tests.push(function (r) { return OPS[op](val(r, c), x); }); return this; }; });
Query.prototype.not = function (c, op, x) { this.tests.push(function (r) { var v = val(r, c); return op === 'is' ? !OPS.is(v, x) : v !== null && v !== undefined && !OPS[op](v, x); }); return this; };
Query.prototype.or = function (text) { var parts = String(text).split(/,(?![^()]*\))/); this.tests.push(function (r) { return parts.some(function (p) { var b = p.split('.'); return OPS[b[1]] ? OPS[b[1]](val(r, b[0]), b.slice(2).join('.')) : false; }); }); return this; };
Query.prototype.select = function (cols) { this.cols = cols || '*'; return this; };
Query.prototype.order = function (c, o) { this.sorts.push([c, o && o.ascending === false ? -1 : 1]); return this; };
Query.prototype.limit = function (n) { this.max = n; return this; };
Query.prototype.range = function (a, b) { this.from = a; this.to = b; return this; };
Query.prototype.maybeSingle = function () { this.one = 1; return this; }; Query.prototype.single = function () { this.one = 2; return this; };
Query.prototype.abortSignal = function () { return this; };
['insert', 'update', 'upsert', 'delete'].forEach(function (w) { Query.prototype[w] = function () { this.db.writes.push(this.name); throw new Error('READ ONLY: ' + w + ' on ' + this.name); }; });
Query.prototype.then = function (ok, no) { var self = this; return Promise.resolve().then(function () { return self.run(); }).then(ok, no); };
Query.prototype.run = function () {
  var db = this.db; var self = this; db.reads[this.name] = (db.reads[this.name] || 0) + 1; if (db.broken[this.name]) { return { data: null, error: { message: db.broken[this.name] } }; }
  if (!db.tables[this.name]) { return { data: null, error: { code: '42P01', message: 'relation "' + this.name + '" does not exist' } }; }
  var rows = db.tables[this.name].filter(function (r) { return self.tests.every(function (t) { return t(r); }); });
  if (this.sorts.length) { rows = rows.slice().sort(function (a, b) { for (var i = 0; i < self.sorts.length; i++) { var x = val(a, self.sorts[i][0]); var y = val(b, self.sorts[i][0]); if (x === y) { continue; } if (x === null || x === undefined) { return 1; } if (y === null || y === undefined) { return -1; } var c = cmp(x, y); if (c) { return c * self.sorts[i][1]; } } return 0; }); }
  if (this.from !== undefined) { rows = rows.slice(this.from, Math.min(this.to + 1, this.from + 1000)); } else { rows = rows.slice(0, Math.min(this.max || 1000, 1000)); }
  if (this.cols !== '*' && this.cols.indexOf('(') < 0) { var cols = this.cols.split(',').map(function (c) { var t = c.trim(); var m = t.match(/^(\w+):(.+)$/); return m ? [m[1], m[2]] : [t, t]; }); rows = rows.map(function (r) { var o = {}; cols.forEach(function (c) { var v = c[0] === '*' ? undefined : val(r, c[1]); if (c[0] === '*') { Object.assign(o, r); } else { o[c[0]] = v === undefined ? null : v; } }); return o; }); }
  else { rows = rows.map(function (r) { return Object.assign({}, r); }); }
  if (this.one) { return rows.length > 1 || (this.one === 2 && !rows.length) ? { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } } : { data: rows[0] || null, error: null }; }
  return { data: rows, error: null, count: rows.length };
};
function readOnlyDb(tables) { return { tables: tables, writes: [], reads: {}, broken: {}, from: function (n) { return new Query(this, n); }, rpc: function (n) { this.writes.push('rpc ' + n); throw new Error('READ ONLY: rpc ' + n); } }; }
module.exports = { readOnlyDb: readOnlyDb };
