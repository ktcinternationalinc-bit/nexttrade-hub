import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
export const tx = randomUUID(), actor = randomUUID(), customer = randomUUID(), other = randomUUID(), parked = randomUUID();
export const setup = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE bank_transactions(id uuid PRIMARY KEY,account_id text,posted_date date,date date,business_id uuid,wave_business_id text,
 direction text,iso_currency text,pending boolean,review_status text,transfer_group_id uuid,amount numeric,amount_abs numeric,
 classification text,accounting_customer_id uuid,updated_by uuid,reviewed_at timestamptz,reviewed_by uuid);
CREATE TABLE accounting_customers(id uuid PRIMARY KEY,business_id uuid,wave_business_id text);
CREATE TABLE accounting_invoice_payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bank_transaction_id uuid,amount numeric,voided boolean,sync_status text);
CREATE TABLE bank_transaction_splits(bank_transaction_id uuid,split_amount numeric,linked_type text);
CREATE TABLE customer_credits(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid,wave_business_id text,accounting_customer_id uuid,
 source_transaction_id uuid,amount numeric,status text,notes text,created_by uuid);
CREATE TABLE unapplied_deposits(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),business_id uuid,wave_business_id text,bank_transaction_id uuid,
 customer_id uuid,accounting_customer_id uuid,amount numeric,status text,notes text,created_by uuid,updated_by uuid,created_at timestamptz DEFAULT now());
CREATE TABLE hub_audit_log(actor_id uuid,action text,entity text,entity_id text,details jsonb);
CREATE TABLE exclusive_deposits(id uuid PRIMARY KEY,kind text);
CREATE FUNCTION hub_bank_line_exclusive_use(uuid) RETURNS text LANGUAGE sql AS 'SELECT kind FROM public.exclusive_deposits WHERE id=$1';
INSERT INTO bank_transactions(id,account_id,date,wave_business_id,direction,iso_currency,pending,review_status,amount_abs)
 VALUES ('${tx}','acct','2026-06-18','A','in','USD',false,'unreviewed',100);
INSERT INTO accounting_customers VALUES ('${customer}',null,'A'),('${other}',null,'B');
INSERT INTO accounting_invoice_payments(bank_transaction_id,amount,voided,sync_status) VALUES
 ('${tx}',60,false,'pending'),('${tx}',50,true,'pending'),('${tx}',25,false,'reversed');
INSERT INTO bank_transaction_splits VALUES ('${tx}',60,'invoice'),('${tx}',5,'expense');
INSERT INTO unapplied_deposits(id,bank_transaction_id,amount,status,wave_business_id) VALUES ('${parked}','${tx}',25,'open','A');
`;
export const installer = readFileSync(new URL('../../sql/bank-remainder-credit-atomic.sql', import.meta.url),'utf8');
