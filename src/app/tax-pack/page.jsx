'use client';
// /tax-pack — the ACCOUNTING PORTAL (Max, 11-12 Dec 2026: "I want one fantastic, phenomenal, sharp, professional portal that has all
// this. It combines that history part with the tax packet, with all of it ... comparable or better than QuickBooks and Wave
// Financials"). Everything the Tax pack did is inside it — readiness, the reports with their sources and notes, Excel and PDF, the
// whole-year workbook, the accountant's bank lines and categories, the monthly bank statements and the archived books — under one
// left menu with a company / year / period / basis bar. The accountant's sign-in lands here (src/app/page.jsx sends role accountant
// to /tax-pack) and the accountant fence opens the Tax pack and accountant routes to it; both check every request per company.
// The shell, its menu and its sections: src/components/accounting-portal/.
import AccountingPortal from '../../components/accounting-portal/AccountingPortal';

export default function TaxPackPage() {
  return <AccountingPortal />;
}
