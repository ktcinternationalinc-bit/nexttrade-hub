// Connect Gmail from a signed-in screen (5 Dec 2026, Max: "Yes, close them now"). The popup is opened at once (so the browser
// does not block it), then the signed-in screen asks /api/gmail/connect-start for a signed 15-minute link for THIS person and
// sends the popup there. A user id in the address is no longer accepted by /api/gmail/connect. Client-side only.
import { hubFetch } from './hub-fetch';

export async function openGmailConnect() {
  var popup = null;
  try { popup = window.open('about:blank', '_blank', 'width=600,height=700'); } catch (e) { popup = null; }
  function fail(msg) {
    try { if (popup && !popup.closed) popup.close(); } catch (e) { /* ignore */ }
    alert('Could not start the Gmail connection: ' + msg);
  }
  try {
    var r = await hubFetch('/api/gmail/connect-start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok || !j || !j.url) { fail((j && j.error) || ('HTTP ' + r.status)); return; }
    if (popup && !popup.closed) { popup.location.href = j.url; }
    else { window.open(j.url, '_blank', 'width=600,height=700'); }
  } catch (e) {
    fail((e && e.message) || 'network error');
  }
}
