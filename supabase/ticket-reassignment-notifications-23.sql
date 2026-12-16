-- AHS.23. Only committed owner changes create mail. No historical replay.
create table public.ticket_reassignment_mail_23 (
  id uuid primary key default gen_random_uuid(),
  recipient uuid not null,
  actor uuid,
  ticket_ids uuid[] not null check (cardinality(ticket_ids) between 1 and 50),
  batch text unique,
  summaries jsonb,
  state text not null default 'pending' check (state in ('pending','sending','sent','superseded','skipped','failed')),
  created_at timestamptz not null default now(),
  next_try timestamptz not null default now(),
  first_try timestamptz,
  attempts int not null default 0,
  lease_token uuid,
  snapshot jsonb,
  last_error text,
  provider_id text unique,
  sent_at timestamptz,
  delivery text,
  delivery_checks int not null default 0
);
create index ticket_mail_pending_23 on public.ticket_reassignment_mail_23 (next_try)
 where state in ('pending','sending');
create index ticket_mail_receipts_23 on public.ticket_reassignment_mail_23 (next_try)
 where state='sent' and delivery_checks < 5;
alter table public.ticket_reassignment_mail_23 enable row level security;
revoke all on public.ticket_reassignment_mail_23 from public, anon, authenticated;
grant select,update on public.ticket_reassignment_mail_23 to service_role;

create function public.queue_ticket_mail_23() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  ticket_label text;
begin
  -- Cancel an unsent handoff even if the same person is assigned again later.
  update public.ticket_reassignment_mail_23
    set state='superseded', snapshot=null
    where recipient=old.assigned_to and state='pending' and ticket_ids=array[new.id];
  if new.assigned_to is null or (new.private_to is not null and new.private_to<>new.assigned_to)
     or (new.is_private is true and new.private_to is distinct from new.assigned_to)
     or not exists(select from public.users where id=new.assigned_to and active is true)
     or exists(select from public.notification_settings where notification_type='ticket_reassigned' and enabled is false)
     or exists(select from public.notification_prefs where user_id=new.assigned_to and notif_type='ticket_reassigned' and enabled is false)
  then return new; end if;

  ticket_label:=case when new.is_confidential or new.is_private or new.private_to is not null then 'a restricted ticket'
                     else coalesce(nullif(new.ticket_number,''),'a ticket') end;
  insert into public.notifications(user_id,type,title,body,read)
    values(new.assigned_to,'ticket_reassigned','Ticket reassigned to you',
           'You now own '||ticket_label||'. Open Tickets to review it.',false);
  if not exists(select from public.notification_settings where notification_type='ticket_reassigned' and email_enabled is false) then
    insert into public.ticket_reassignment_mail_23(recipient,actor,ticket_ids)
      values(new.assigned_to,new.updated_by,array[new.id]);
  end if;
  return new;
end $$;
revoke all on function public.queue_ticket_mail_23() from public,anon,authenticated;
create trigger ticket_owner_mail_23 after update of assigned_to on public.tickets
  for each row when (old.assigned_to is distinct from new.assigned_to)
  execute function public.queue_ticket_mail_23();

-- A timed lease prevents two workers from handing off the same notice. The original
-- contents are fixed for a retry, and the current owner and visibility are rechecked.
create function public.claim_ticket_mail_23() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  job public.ticket_reassignment_mail_23%rowtype;
  addr text; person text; items jsonb; visibility jsonb; payload jsonb; token uuid; reason text;
begin
  for job in select * from public.ticket_reassignment_mail_23
      where state in ('pending','sending') and next_try<=now()
      order by next_try,created_at,id limit 20 for update skip locked
  loop
    reason:=null;
    select btrim(u.email),btrim(u.name) into addr,person from public.users u
      where u.id=job.recipient and u.active is true;
    if job.attempts>=8 or job.first_try < now()-interval '23 hours' then
      reason:='retry_limit';
    elsif nullif(addr,'') is null then reason:='no_active_mailbox';
    elsif exists(select from public.users where active is true and id<>job.recipient and lower(btrim(email))=lower(addr)) then reason:='shared_mailbox';
    elsif exists(select from public.notification_settings where notification_type='ticket_reassigned' and (enabled is false or email_enabled is false))
      or exists(select from public.notification_prefs where user_id=job.recipient and notif_type='ticket_reassigned' and enabled is false)
    then reason:='disabled';
    end if;
    select jsonb_agg(
      case when t.is_confidential or t.is_private or t.private_to is not null
        then jsonb_build_object('restricted',true)
        else jsonb_build_object('restricted',false,'number',t.ticket_number,'title',
          left(coalesce(job.summaries->>t.ticket_number,t.title),450),'status',t.status)
      end order by t.ticket_number,t.id),
      jsonb_object_agg(t.id,coalesce(t.is_confidential,false) or coalesce(t.is_private,false) or t.private_to is not null)
    into items,visibility from public.tickets t
    where t.id=any(job.ticket_ids) and t.assigned_to=job.recipient
      and (t.private_to is null or t.private_to=job.recipient)
      and (t.is_private is not true or t.private_to=job.recipient);
    payload:=jsonb_build_object('id',job.id,'name',person,'email',addr,'items',items,'visibility',visibility);
    if items is null then reason:='ownership_or_access_changed';
    elsif job.snapshot is not null and (job.snapshot->>'email' is distinct from addr
          or job.snapshot->'visibility' is distinct from visibility)
    then reason:='recipient_or_access_changed'; end if;
    if reason is not null then
      update public.ticket_reassignment_mail_23 set
        state=case when reason='retry_limit' then 'failed' else 'skipped' end,
        last_error=reason,snapshot=null,lease_token=null where id=job.id;
      continue;
    end if;
    token:=gen_random_uuid();
    update public.ticket_reassignment_mail_23 set lease_token=token,
      attempts=attempts+1,first_try=coalesce(first_try,now()),state='sending',
      snapshot=coalesce(snapshot,payload),next_try=now()+interval '100 seconds'
      where id=job.id;
    return coalesce(job.snapshot,payload)||jsonb_build_object('token',token);
  end loop;
  return null;
end $$;
revoke all on function public.claim_ticket_mail_23() from public,anon,authenticated;
grant execute on function public.claim_ticket_mail_23() to service_role;

create function public.finish_ticket_mail_23(p_id uuid,p_token uuid,p_outcome text,p_provider text,p_error text)
returns boolean language plpgsql security definer set search_path='' as $$
declare job public.ticket_reassignment_mail_23%rowtype; finished text;
begin
  select * into job from public.ticket_reassignment_mail_23
    where id=p_id and lease_token=p_token and state='sending' for update;
  if not found then return false; end if;
  finished:=case when p_outcome='sent' and nullif(p_provider,'') is not null then 'sent'
    when p_outcome='retry' and job.attempts<8 then 'pending' else 'failed' end;
  update public.ticket_reassignment_mail_23
    set state=finished, lease_token=null,
      last_error=case when finished<>'sent' then left(p_error,80) end,
      provider_id=case when finished='sent' then p_provider end,
      sent_at=case when finished='sent' then now() end,
      next_try=case when finished='sent' then now()+interval '5 seconds'
                    else now()+interval '1 minute'*power(2,job.attempts-1) end,
      snapshot=case when finished='pending' then snapshot end,
      summaries=case when finished='pending' then summaries end
    where id=p_id;
  if finished<>'pending' then
    insert into public.notification_log(user_id,notif_type,subject,sent,triggered_by)
      values(job.recipient,'ticket_reassigned','Ticket reassignment ('||jsonb_array_length(job.snapshot->'items')||')',
        finished='sent',(select id from public.users where id=job.actor));
  end if;
  return true;
end $$;
revoke all on function public.finish_ticket_mail_23(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.finish_ticket_mail_23(uuid,uuid,text,text,text) to service_role;
