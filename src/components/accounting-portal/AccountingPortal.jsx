'use client';
// THE ACCOUNTING PORTAL — /tax-pack (Max, 11-12 Dec 2026: "I want one fantastic, phenomenal, sharp, professional portal that has all
// this. It combines that history part with the tax packet, with all of it ... So now when I give the accounting to his access, he
// looks at it and says, wow, this is like QuickBooks or better than Wave." — and: "Just make sure that we have all the spots").
// A QuickBooks-style shell: the left menu (Home, Banking, Sales, Purchases, Reports, Journal entries, Taxes, Close the books, History,
// Documents), the top bar (company, year, period, KTC Cash / Accrual, the person and sign-out), and every report downloadable as
// Excel and PDF. The accountant's sign-in lands here; the accountant is fenced to the Tax pack and accountant routes, and BOTH check
// every request per company on the server — this screen only shows what they answered. READ-ONLY apart from what those routes allow.
import React, { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import BankStatementsPortal from '../BankStatementsPortal'; // Accounting portal Build 1: real statement PDFs + reconcile (the server decides per company)
import { TP_COMPANIES, TP_BASES, TP_WORKBOOK, TP_PORTAL_REPORTS, periodOf, yearsFor, yearPeriod, yearName, monthNames, fiscalEnd, fiscalYearOf } from '../../lib/tax-pack-reports';
import { useCategoryPulse } from '../CategoryPicker';
import { usePortalRefresh } from './portal-refresh';
// KTC: Cash / Accrual switch (Max 9 Dec 2026: "a button that shows us based on accrual and based on cash" — cash is what the taxes are
// filed on, so it is the default). Nextrade and RTM are cash only, so the switch is not shown for them.
import { AccountantBank, AccountantCategories, accountantCall } from '../AccountantPanels';
import { archiveScope } from '../KtcWaveArchivePanel';
import { THEME, PORTAL_CSS, FONT, ctl, on } from './portal-theme';
import { REPORT_SECTIONS, DATA_SECTIONS, PNL_VIEWS, companiesFor, itemVisible, portalMenu, firstItem, itemOf, sectionCompanies } from './portal-menu';
import { fetchReport, fetchScope, fileName, toExcel, printDoc } from './portal-export';
import { ReportView } from './PortalReports';
import PortalHome from './PortalHome';
import { Tax1099, Payroll } from './PortalTax';
import PortalHistory from './PortalHistory';
import PortalIncomeExpenses from './PortalIncomeExpenses'; // v55.83-AGW: Income & expenses — by category, the lines, change a line’s category
// The Data build's sections (each takes { company, from, to, scope, theme }); default or named export, whichever the file has
import * as TransactionsPart from './PortalTransactions';
import * as SalesPart from './PortalSales';
import * as PurchasesPart from './PortalPurchases';
import * as JournalPart from './PortalJournal';
import * as ClosePart from './PortalClose';
import * as DocumentsPart from './PortalDocuments';

var C = THEME;
var DATA_PARTS = { transactions: TransactionsPart.default || TransactionsPart.PortalTransactions, sales: SalesPart.default || SalesPart.PortalSales, purchases: PurchasesPart.default || PurchasesPart.PortalPurchases,
  journal: JournalPart.default || JournalPart.PortalJournal, close: ClosePart.default || ClosePart.PortalClose, documents: DocumentsPart.default || DocumentsPart.PortalDocuments };
function cacheKey(company, report, p, basis, extra) { return [company, report, p.from, p.to, basis === 'accrual' ? 'accrual' : 'cash', extra ? JSON.stringify(extra) : ''].join('|'); }
var COUNT_HEAD = /^(Payments|Lines|Days|Matched transactions|Change %)$/;

// The PDF: only the report, black on white, with its header; the browser's Save as PDF adds nothing else (page numbers from @page)
function PrintSheet(props) {
  var doc = props.doc;
  if (!doc) { return <div id="tp-print" />; }
  var rows = doc.rows || []; var hasHead = rows.length > 1 && rows[0].length > 1 && rows[0].every(function (c) { return typeof c === 'string'; });
  var headRow = hasHead ? rows[0] : null; var body = hasHead ? rows.slice(1) : rows; var width = Math.max.apply(null, rows.map(function (r) { return r.length; }).concat([1]));
  var counts = {}; (headRow || []).forEach(function (h, i) { if (COUNT_HEAD.test(h)) { counts[i] = true; } });
  function show(c, i) { return typeof c === 'number' ? (counts[i] ? String(c) : c.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) : String(c == null ? '' : c); }
  return <div id="tp-print">
    <h1>{doc.heading}</h1>
    {doc.meta.map(function (m, i) { return <div key={i} className={/^Note:/.test(m) ? 'tp-note' : 'tp-meta'}>{m}</div>; })}
    <table>
      {headRow && <thead><tr>{headRow.map(function (h, i) { return <th key={i} className={i > 0 && !/^(Group|Source|Account|Description|Customer \/ vendor|Reference|Bank account|Area|What|Status|Number|Date|Due|Payee|First|Last|Looks like|Accounts|Check|Sources|Customer|Month)$/.test(h) ? 'n' : ''}>{h}</th>; })}</tr></thead>}
      <tbody>{body.map(function (r, i) { return <tr key={i} className={r.length === 1 ? 'h' : ''}>{r.map(function (c, j) { return <td key={j} className={typeof c === 'number' ? 'n' : ''} colSpan={r.length === 1 ? width : undefined}>{show(c, j)}</td>; })}</tr>; })}</tbody>
    </table>
    <div className="tp-foot">Made from the Hub. Read only.</div>
  </div>;
}

function currentTaxYear(company) {
  const years = yearsFor(company);
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/New_York' });
  const current = fiscalYearOf(company, today);
  return years.includes(current) ? current : years[years.length - 1];
}

export default function AccountingPortal() {
  var [signedIn, setSignedIn] = useState(null);
  var [email, setEmail] = useState('');
  var [company, setCompany] = useState('ktc');
  var [year, setYear] = useState(() => currentTaxYear('ktc'));
  var yearPicked = useRef(false);
  var [kind, setKind] = useState('year');
  var [part, setPart] = useState('1');
  var [cFrom, setCFrom] = useState(() => yearPeriod('ktc', year).from);
  var [cTo, setCTo] = useState(() => yearPeriod('ktc', year).to);
  var [section, setSection] = useState('home');
  var [categoryFocus, setCategoryFocus] = useState('');
  var [pnlView, setPnlView] = useState('profit_loss');
  var [res, setRes] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState('');
  var [allowed, setAllowed] = useState(null); // companies switched on for this person (null = still asking the server)
  var [tpScope, setTpScope] = useState(null); // the Tax pack scope: payroll, name, accountant
  var [acct, setAcct] = useState(null); // accountant access per company (reports / bank / categories / categories_edit)
  var [histBooks, setHistBooks] = useState(null); // the archived books the server opens for this person
  var [basis, setBasis] = useState('cash'); // KTC only; cash is what the taxes are filed on
  var [printing, setPrinting] = useState(null);
  var [navOpen, setNavOpen] = useState(false);
  var readNumber = useRef(0);
  var cache = useRef({}); // answers already read this visit (reports are read-only; "Refresh" reads again)
  function forgetAnswers() { cache.current = {}; } // a line moved (Income & expenses): every report reads the books again

  useEffect(function () { supabase.auth.getSession().then(function (s) { var ses = s && s.data && s.data.session; setSignedIn(!!ses); setEmail((ses && ses.user && ses.user.email) || ''); }); }, []);
  useEffect(function () {
    if (signedIn !== true) { return; }
    archiveScope().then(setHistBooks);
    accountantCall({ action: 'scope' }).then(function (a) {
      var sc = a && a.ok ? a : null; setAcct(sc || { companies: {} });
      // no Reports company switched on (and the scope was read): the Tax pack itself is not asked
      if (sc && !companiesFor(sc, 'reports').length) { setAllowed([]); return null; }
      return fetchScope().then(function (j) {
        if (j && j.ok && Array.isArray(j.companies)) { var list = j.companies.filter(function (k) { return !!TP_COMPANIES[k]; }); setTpScope(j); setAllowed(list); if (list.length && list.indexOf(company) < 0) { pickCompany(list[0]); } }
        else { setAllowed([]); setErr((j && j.error) || 'Could not check which companies are open to you.'); }
      });
    });
  }, [signedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  var menuCtx = { allowed: allowed || [], acct: acct, histBooks: histBooks || [], payroll: !!(tpScope && tpScope.payroll === true) };
  var ready = allowed !== null && acct !== null && histBooks !== null;
  var menu = portalMenu(menuCtx);
  function canOpen(key) { return itemVisible(key, menuCtx); }
  // once the scopes are read: land on the first spot this person may open
  useEffect(function () { if (ready && !canOpen(section)) { var f = firstItem(menuCtx); if (f) { setSection(f); } } }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  var mayOpen = !!(allowed && allowed.indexOf(company) >= 0);
  // the companies the chosen spot opens for this person, and whether the company on screen is one of them (year + period follow it)
  var secCos = ready ? sectionCompanies(section, menuCtx) : (allowed || []);
  var openHere = secCos.indexOf(company) >= 0;
  useEffect(function () { if (ready && secCos.length && secCos.indexOf(company) < 0) { pickCompany(secCos[0]); } }, [ready, section]); // eslint-disable-line react-hooks/exhaustive-deps
  var period = periodOf(year, kind, part, cFrom, cTo, company);
  // RTM's tax year is 1 Nov – 31 Oct: the year buttons, quarters and months follow the company chosen
  function clearReport() { forgetAnswers(); readNumber.current++; setRes(null); setErr(''); if (busy === 'Reading…') { setBusy(''); } }
  function pickYear(c, y) { var p = yearPeriod(c, y); clearReport(); setYear(y); setCFrom(p.from); setCTo(p.to); }
  function pickCompany(k) {
    if (k === company) return;
    setCompany(k);
    if (kind === 'custom') {
      clearReport();
      if (!yearsFor(k).includes(year)) setYear(currentTaxYear(k));
      return;
    }
    pickYear(k, yearPicked.current && yearsFor(k).includes(year) ? year : currentTaxYear(k));
  }
  var bothBases = TP_COMPANIES[company] && TP_COMPANIES[company].both_bases === true;
  function pickBasis(b) { if (b === basis) return; clearReport(); setBasis(b); }
  function go(key, options) {
    setCategoryFocus(options && options.categoryFocus || '');
    if (options && options.period) { setKind('custom'); setCFrom(options.period.from); setCTo(options.period.to); clearReport(); }
    setSection(key); setNavOpen(false); if (key !== section) { clearReport(); } if (typeof window !== 'undefined' && window.scrollTo) { window.scrollTo(0, 0); }
  }

  var reportKey = section === 'profit_loss' ? pnlView : (REPORT_SECTIONS[section] ? section : null);
  function show(rep, b, force) {
    var r = rep || reportKey; var useBasis = b || basis;
    if (r !== 'list_1099' && !period) { setErr('Choose a valid period.'); return; }
    var currentRead = ++readNumber.current;
    var dates = r === 'list_1099' ? { from: year + '-01-01', to: year + '-12-31' } : period;
    var k = cacheKey(company, r, dates, useBasis);
    if (!force && cache.current[k]) { setRes(cache.current[k]); setErr(''); setBusy(''); return; }
    setBusy('Reading…'); setErr(''); setRes(null);
    fetchReport(company, r, dates, useBasis).then(function (j) {
      if (currentRead !== readNumber.current) { return; }
      if (j && j.ok) { cache.current[k] = j; setRes(j); } else { setErr((j && j.error) || 'Could not load.'); }
      setBusy('');
    });
  }
  // a report opens as soon as its spot is chosen, and follows the company, year and period
  useEffect(function () { if (reportKey && mayOpen && (period || reportKey === 'list_1099')) { show(reportKey, null, true); } }, [reportKey, company, period ? period.from : '', period ? period.to : '', basis, year, mayOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  var [refreshVersion, setRefreshVersion] = useState(0);
  var autoRead = !!(ready && mayOpen && openHere && (period || reportKey === 'list_1099') &&
    (reportKey || section === 'home' || section === 'payroll'));
  var refresh = usePortalRefresh([section, reportKey, company, year, basis, period?.from, period?.to].join('|'),
    autoRead, !!busy || !!printing, function (accept) {
      forgetAnswers();
      if (!reportKey) { setRefreshVersion(v => v + 1); return; }
      var n = ++readNumber.current;
      var dates = reportKey === 'list_1099' ? { from: year + '-01-01', to: year + '-12-31' } : period;
      var answers = cache.current;
      return fetchReport(company, reportKey, dates, basis).then(function (j) {
        if (n !== readNumber.current || answers !== cache.current || !accept()) return;
        if (!j || !j.ok) { setRes(null); setErr((j && j.error) || 'Could not refresh this report.'); return; }
        answers[cacheKey(company, reportKey, dates, basis)] = j;
        setRes(j); setErr('');
      });
    });
  useCategoryPulse(() => accountantCall({ action: 'category_pulse', company: company }), refresh.changed, autoRead);

  const [statementVersion, setStatementVersion] = useState(0);
  useCategoryPulse(() => accountantCall({ action: 'category_pulse', company }), () => {
    forgetAnswers();
    setStatementVersion(v => v + 1);
  }, ready && section === 'statements');

  // the portal's other reads (Home, the lines behind an amount, payroll files), with the company and basis on screen
  function ask(rep, extra, p, noCache) {
    var dates = p || period; if (!dates) { return Promise.resolve({ ok: false, error: 'Choose a valid period.' }); }
    var k = cacheKey(company, rep, dates, basis, extra);
    if (!noCache && cache.current[k]) { return Promise.resolve(cache.current[k]); }
    var answers = cache.current;
    return fetchReport(company, rep, dates, basis, extra).then(function (j) { if (j && j.ok && !noCache && answers === cache.current) { answers[k] = j; } return j; });
  }
  function wholeYear() {
    forgetAnswers();
    var p = periodOf(year, 'year', null, null, null, company); var list = []; var i = 0;
    setErr(''); setBusy('Building the whole-year workbook…');
    function next() {
      if (i >= TP_WORKBOOK.length) { return toExcel(list, TP_COMPANIES[company].short + (bothBases ? '-' + basis : '') + '-Tax-pack-' + yearName(company, year) + '.xlsx').catch(function () { setErr('The Excel file could not be made.'); }).then(function () { setBusy(''); }); }
      var k = TP_WORKBOOK[i++]; setBusy('Building the whole-year workbook… ' + TP_PORTAL_REPORTS[k] + ' (' + i + ' of ' + TP_WORKBOOK.length + ')');
      var dates = k === 'list_1099' ? { from: year + '-01-01', to: year + '-12-31' } : p;
      var ck = cacheKey(company, k, dates, basis);
      var got = cache.current[ck] ? Promise.resolve(cache.current[ck]) : fetchReport(company, k, dates, basis);
      return got.then(function (j) { if (j && j.ok) { cache.current[ck] = j; } list.push(j && j.ok ? j : { ok: false, company: company, report: k, from: dates.from, to: dates.to, basis: TP_COMPANIES[company].basis, error: (j && j.error) || 'not available' }); return next(); });
    }
    next();
  }
  function excel(r, suffix) { toExcel([r], fileName(r, 'xlsx').replace(/\.xlsx$/, (suffix || '') + '.xlsx')).catch(function () { setErr('The Excel file could not be made.'); }); }
  function pdf(r) { setPrinting(printDoc(r)); }
  // "Download PDF": the browser's print window with only the report in it — choose "Save as PDF"
  useEffect(function () {
    if (!printing) { return; }
    var old = document.title; document.title = printing.title;
    function done() { document.title = old; setPrinting(null); }
    window.addEventListener('afterprint', done);
    var t = setTimeout(function () { window.print(); }, 60);
    return function () { clearTimeout(t); window.removeEventListener('afterprint', done); document.title = old; };
  }, [printing]);
  var ctx = { ask: ask, onExcel: excel, onPdf: pdf, onOpen: go, canOpen: canOpen, snapshot: res };

  if (signedIn === false) { return <div style={{ background: C.bg, minHeight: '100vh', color: C.text, padding: 24, fontFamily: FONT, fontSize: 15 }}>Sign in first: <a href="/" style={{ color: '#93c5fd' }}>open the Hub sign-in</a>, then come back to /tax-pack.</div>; }
  var here = itemOf(section);
  var Part = DATA_SECTIONS[section] ? DATA_PARTS[section] : null;
  var who = (tpScope && tpScope.name) || email;
  return (
    <>
      <div id="tp-app" style={{ background: C.bg, color: C.text, fontFamily: FONT, fontSize: 14, minHeight: '100vh' }}>
        <style>{PORTAL_CSS}</style>
        <div className="tp-shell">
          <nav className={'tp-nav' + (navOpen ? ' tp-nav-open' : '')} aria-label="Accounting portal menu">
            <div style={{ padding: '16px 14px 10px', borderBottom: '1px solid ' + C.line }}>
              <div className="tp-brand"><span className="tp-mark">KTC</span><span style={{ fontSize: 17, fontWeight: 800, letterSpacing: 0.2 }}>Tax portal</span></div>
              <div style={{ color: C.dim, fontSize: 12, marginTop: 2 }}>{TP_COMPANIES[company] ? TP_COMPANIES[company].label : ''}</div>
            </div>
            {!ready && <div style={{ color: C.dim, fontSize: 13, padding: 14 }}>Checking what is open to you…</div>}
            {menu.map(function (g) {
              var single = g.items.length === 1 && g.items[0][1] === g.label;
              return <div key={g.key}>
                {!single && <div className="tp-group">{g.label}</div>}
                {g.items.map(function (t) { return <button key={t[0]} type="button" className="tp-item" aria-current={section === t[0] ? 'page' : undefined} onClick={function () { go(t[0]); }} style={single ? { paddingLeft: 14, fontWeight: 700, marginTop: 6 } : null}>{t[1]}</button>; })}
              </div>;
            })}
          </nav>
          <div className="tp-main">
            <header className="tp-top">
              <button type="button" className="tp-menu-toggle" aria-expanded={navOpen} onClick={function () { setNavOpen(!navOpen); }} style={ctl}>☰ Menu</button>
              <span role="group" aria-label="Company" style={{ display: 'inline-flex', gap: 0 }}>
                {allowed === null && <span style={{ color: C.dim, fontSize: 13 }}>Checking your companies…</span>}
                {secCos.map(function (k) { return <button key={k} type="button" aria-pressed={company === k} onClick={function () { pickCompany(k); }} style={Object.assign({}, ctl, { marginRight: -1 }, company === k ? on : {})}>{TP_COMPANIES[k].short}</button>; })}
              </span>
              {openHere && <span role="group" aria-label="Year" style={{ display: 'inline-flex', gap: 0, alignItems: 'center' }}>
                {yearsFor(company).map(function (y) { var yp = yearPeriod(company, y); return <button key={y} type="button" aria-pressed={year === y} title={yp.from + ' → ' + yp.to} onClick={function () { yearPicked.current = true; if (y !== year || kind === 'custom') { setKind('year'); pickYear(company, y); } }} style={Object.assign({}, ctl, { marginRight: -1 }, year === y ? on : {})}>{yearName(company, y)}</button>; })}
                {fiscalEnd(company) < 12 && <span style={{ color: C.dim, fontSize: 12, marginLeft: 8 }}>tax year 1 Nov – 31 Oct</span>}
              </span>}
              {openHere && <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <select style={ctl} value={kind} onChange={function (e) { setKind(e.target.value); setPart('1'); clearReport(); }} aria-label="Period">
                  <option value="year">Whole year</option><option value="quarter">Quarter</option><option value="month">Month</option><option value="custom">Custom dates</option>
                </select>
                {kind === 'quarter' && <select style={ctl} value={part} onChange={function (e) { setPart(e.target.value); clearReport(); }} aria-label="Quarter">{['1', '2', '3', '4'].map(function (q) { return <option key={q} value={q}>Q{q}</option>; })}</select>}
                {kind === 'month' && <select style={ctl} value={part} onChange={function (e) { setPart(e.target.value); clearReport(); }} aria-label="Month">{monthNames(company).map(function (m, i) { return <option key={m} value={String(i + 1)}>{m}</option>; })}</select>}
                {kind === 'custom' && <><input type="date" style={Object.assign({}, ctl, { colorScheme: 'dark' })} value={cFrom} onChange={function (e) { setCFrom(e.target.value); clearReport(); }} aria-label="From" /><input type="date" style={Object.assign({}, ctl, { colorScheme: 'dark' })} value={cTo} onChange={function (e) { setCTo(e.target.value); clearReport(); }} aria-label="To" /></>}
                <span style={{ color: period ? C.dim : '#f87171', fontSize: 13 }}>{period ? period.from + ' → ' + period.to : 'invalid period'}</span>
              </span>}
              {bothBases && <span role="group" aria-label="Basis" style={{ display: 'inline-flex', gap: 0, alignItems: 'center' }}>
                <span style={{ color: C.dim, fontSize: 12, marginRight: 6 }}>Basis</span>
                {['cash', 'accrual'].map(function (b) { return <button key={b} type="button" aria-pressed={basis === b} disabled={!!busy} onClick={function () { pickBasis(b); }} style={Object.assign({}, ctl, { padding: '7px 12px', marginRight: -1 }, basis === b ? on : {})}>{TP_BASES[b]}{b === 'cash' ? ' (taxes)' : ''}</button>; })}
              </span>}
              {mayOpen && <button type="button" disabled={!!busy || !mayOpen} onClick={wholeYear} style={Object.assign({}, ctl, { borderColor: C.ok })} title="Every report of the year in one Excel workbook, a sheet each">Whole {yearName(company, year)} → one Excel</button>}
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 12, alignItems: 'center' }}>
                {who && <span style={{ color: C.text, fontSize: 13, fontWeight: 600 }} title="Signed in">{who}</span>}
                {tpScope && tpScope.accountant !== true && <a href="/" style={{ color: '#93c5fd', fontSize: 13 }}>← Back to the Hub</a>}
                <button type="button" onClick={function () { supabase.auth.signOut().then(function () { window.location.href = '/'; }); }} style={Object.assign({}, ctl, { padding: '5px 10px' })}>Sign out</button>
              </span>
            </header>
            <main className="tp-body">
              {busy && busy !== 'Reading…' && <div role="status" style={{ background: '#111', border: '1px solid ' + C.line, padding: '6px 10px', marginBottom: 10, color: C.dim }}>{busy}</div>}
              {autoRead && <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <button type="button" style={ctl} disabled={!!busy || refresh.refreshing} onClick={refresh.manual}>{refresh.refreshing ? 'Refreshing…' : 'Refresh'}</button>
                <span style={{ color: C.dim, fontSize: 12 }}>Updates automatically while this tab is visible.</span>
              </div>}
              {section === 'home' && mayOpen && <PortalHome company={company} period={period} yearPeriod={yearPeriod(company, year)} basis={basis} ask={ask} onOpen={go} canOpen={canOpen} mayOpen={mayOpen} theme={THEME} refreshVersion={refreshVersion} />}
              {section === 'statements' && ((allowed && allowed.length > 0) || companiesFor(acct, 'statements').length > 0) && <div><h2 style={{ fontSize: 20, margin: '0 0 4px' }}>{here.item[1]}</h2><div style={{ color: C.dim, fontSize: 14, marginBottom: 6 }}>{here.item[2]}</div><BankStatementsPortal refreshVersion={statementVersion} /></div>}
              {section === 'bank' && <AccountantBank companies={companiesFor(acct, 'bank')} scope={acct && acct.companies} windowFrom={acct && acct.window_from} />}
              {section === 'categories' && <AccountantCategories companies={companiesFor(acct, 'categories')} />}
              {Part && <Part key={section + company} company={company} from={period ? period.from : ''} to={period ? period.to : ''} scope={acct} theme={THEME} onChanged={forgetAnswers} onCategorize={mayOpen ? function () { go('income_expenses'); } : null}
                onPeriod={function (p) { setKind('custom'); setCFrom(p.from); setCTo(p.to); clearReport(); }} />}
              {section === 'payroll' && mayOpen && canOpen('payroll') && <Payroll key={company} company={company} period={period || yearPeriod(company, year)} ask={ask} theme={THEME} refreshVersion={refreshVersion} />}
              {section === 'history' && histBooks && histBooks.length > 0 && <PortalHistory books={histBooks} />}
              {section === 'income_expenses' && mayOpen && <PortalIncomeExpenses key={company} company={company} period={period} basis={basis} ask={ask} acct={acct} initialFocus={categoryFocus} superAdmin={!!(tpScope && tpScope.super_admin === true)} onChanged={forgetAnswers} />}
              {reportKey && <div>
                {section === 'profit_loss' && <div role="tablist" aria-label="Profit & Loss view" style={{ display: 'flex', gap: 0, marginBottom: 12 }}>
                  {PNL_VIEWS.map(function (v) { return <button key={v[0]} type="button" role="tab" aria-selected={pnlView === v[0]} onClick={function () { setPnlView(v[0]); }} style={Object.assign({}, ctl, { marginRight: -1 }, pnlView === v[0] ? on : {})}>{v[1]}</button>; })}
                </div>}
                {!mayOpen && allowed && <div style={{ color: C.dim }}>No company is open to you here yet — the super admin switches on KTC, Nextrade or RTM for each person.</div>}
                {busy === 'Reading…' && <div style={{ color: C.dim }}>Reading {TP_PORTAL_REPORTS[reportKey]}…</div>}
                {err && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', marginBottom: 12, fontWeight: 600 }}>{err}</div>}
                {res && mayOpen && res.company === company && res.report === reportKey && (res.report === 'list_1099'
                  ? <Tax1099 res={res} ctx={ctx} />
                  : <ReportView res={res} ctx={ctx} />)}
              </div>}
              {!reportKey && err && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', margin: '12px 0', fontWeight: 600 }}>{err}</div>}
              {ready && !menu.length && <div style={{ color: C.dim, fontSize: 15 }}>Nothing in the accounting portal is switched on for you yet. The super admin switches on each company (Settings → Users).</div>}
            </main>
          </div>
        </div>
      </div>
      <PrintSheet doc={printing} />
    </>
  );
}
