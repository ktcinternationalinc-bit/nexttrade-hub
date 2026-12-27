// What a person sees while the Hub opens (Max 27 Dec 2026: "IT BRINGS UP THE OLD DASHBOARD WITH THE 3 PICTURES FOR ABOUT 5 SECONDS").
// The main page asks here. "Not known yet who this is" is never treated as "this person uses the old menu".
//   s.loading       the sign-in itself is still being read
//   s.person        'reading' | 'known' | 'failed'
//   s.menuReadFor   the answer of s.mayUseNew for which the person's choice (new or old menu) was read; null = not read yet
//   s.mayUseNew     may this person use the new menu · s.newMenu = the new menu is on
//   s.menuAnswered  the small questions that each add a line to the menu are all answered
//   s.listsReady    the big lists (invoices, treasury, customers …) were read
//   s.waited        since the person is known: 1 = after 1.2 seconds, 2 = after 4 seconds
export var MENU_WAIT_MS = 1200; export var OLD_HOME_WAIT_MS = 4000;

export function mayOpen(s) {
  if (s.loading || s.person !== 'known') { return false; } // who is it?
  if (s.menuReadFor !== s.mayUseNew) { return false; } // which menu did this person choose?
  if (s.newMenu) { return s.menuAnswered === true || s.waited >= 1; } // the new Home reads its own numbers and says … meanwhile
  return s.listsReady === true || s.waited >= 2; // the old Home is made of the big lists
}

// a screen made of the big lists, opened in the first seconds: it says that it is still reading, never 0
export var LISTS_TABS = ['sales', 'customers', 'treasury', 'checks', 'debts', 'warehouse', 'inventory', 'egyptbank', 'reports', 'quotes', 'import', 'crm'];
export function mustWaitForLists(tab, newMenu, listsReady) { return listsReady !== true && (LISTS_TABS.indexOf(tab) >= 0 || (tab === 'dashboard' && !newMenu)); }
