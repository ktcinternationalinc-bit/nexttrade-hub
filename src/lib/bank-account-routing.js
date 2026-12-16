// A provider login gives access. The account itself determines ownership.
export function routeBankAccounts(known, seen, transactions, privateOwner) {
  const owners=Object.create(null), excluded=new Set(), waiting=new Set();
  for (const a of known) {
    const id=a.plaid_account_id;
    if (a.wave_business_id) owners[id]=a.wave_business_id;
    if(a.excluded_wave_business_id && (!owners[id]||a.excluded_wave_business_id===owners[id])) excluded.add(id);
  }
  for (const item of [...seen,...transactions]) {
    const id=item.account_id;
    if(!id) throw new Error('Bank account identifier missing');
    if(!owners[id]&&privateOwner)owners[id]=privateOwner;
    if(!owners[id]&&!excluded.has(id)) waiting.add(id);
  }
  return {owners,waiting,excluded,allowed:transactions.filter(t=>owners[t.account_id]&&!excluded.has(t.account_id))};
}
