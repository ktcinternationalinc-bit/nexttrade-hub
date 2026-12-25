// ONE BILL ON THE BILLS SCREEN (Max, 25 Dec 2026: "when i click on the bill it just takes me to the generic billing page..instead of the exact
// bill that is in question"). Whoever presses a bill anywhere in the Hub gets that bill, and one line that says what is on the screen.
// target = { id, bill_number, title }: the bill that was pressed.

// how the bill is called in a sentence. A bill without a number is named by its vendor, the first part of what the button said ("Vendor · bill —", "Vendor / No bill number").
export function billName(target) {
  var number = String((target && target.bill_number) || '').trim(); if (number) { return 'Bill ' + number; }
  var title = String((target && target.title) || '').split(/ · | \/ No bill number/)[0].trim(); if (/^bill( without number)?$/i.test(title)) { title = ''; } // a button's word, not a vendor
  return title ? 'The bill of ' + title : 'This bill';
}

var OPENING = ' is opening…';
export function billOpening(target) { return billName(target) + OPENING; }

// now = { bill, read, failed, from }: the bill as the list has it (or null), whether the list was read, whether reading it went wrong,
// and where the bill was pressed, in words ("order 1002-9101").
export function oneBillLine(target, now) {
  var bill = now.bill;
  if (!bill && !now.read) { return { tone: now.failed ? 'bad' : 'plain', text: billName(target) + (now.failed ? ' is not open yet. Press “Try again”.' : OPENING) }; }
  // Bills never sends a deleted bill, nor one this person may not see; which of the two it was is not told apart.
  if (!bill) { return { tone: 'bad', text: billName(target) + ' cannot be shown. It was deleted, or you do not have access to it.' }; }
  var name = billName({ bill_number: bill.bill_number, title: bill.vendor_name });
  if (bill.record_status === 'void') { return { tone: 'bad', text: name + ' is void. It is kept for the record only.' }; }
  return { tone: 'plain', text: name + (now.from ? ', opened from ' + now.from : '') + '. Only this bill is shown.' };
}

export function noBillsAccess(target) { return billName(target) + ' cannot be shown: you do not have access to Bills.'; }
