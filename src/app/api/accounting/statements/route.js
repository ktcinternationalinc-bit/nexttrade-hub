// /api/accounting/statements — Accounting portal: bank statements & reconciliation (Build 1, Dec 2026).
// The sign-in is checked here first (authorizeBankVisibility: same origin, a verified Bearer token, the accountant fence, the
// verified super admin); everything else is in src/lib/statement-portal-server.js, and who may do what in
// src/lib/statement-portal-rules.js. POST JSON { action, ... }.
// Fails closed with "Database step not installed yet" until sql/accounting-portal-statements.sql is run.
import { createClient } from '@supabase/supabase-js';
import { authorizeBankVisibility } from '../../../../lib/bank-visibility';
import { statementsRequest, signInRefused } from '../../../../lib/statement-portal-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req) {
  var access;
  try { access = await authorizeBankVisibility(req, createClient, process.env); } catch (e) { return signInRefused(e); }
  return statementsRequest(req, access);
}
