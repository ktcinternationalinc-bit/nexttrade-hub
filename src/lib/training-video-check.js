// Training videos (Max, 30 Dec 2026): before a big upload, try the video in THIS browser. An iPhone .mov in HEVC, an .avi or an
// .mkv often does not play in a browser on Windows computers; the Add panel then says so in plain words (videoWarning) and how
// to fix it. Nothing is sent anywhere: the file is read from the person's own computer. Browser only; doc / urlApi for tests.
// → Promise<{ playable: true | false | null (could not tell), seconds: number | null }>
export function checkVideoInBrowser(file, doc, urlApi, waitMs) {
  return new Promise(function (resolve) {
    var d = doc || (typeof document !== 'undefined' ? document : null);
    var U = urlApi || (typeof URL !== 'undefined' ? URL : null);
    if (!file || !d || !U || typeof U.createObjectURL !== 'function') { resolve({ playable: null, seconds: null }); return; }
    var v; var url;
    try { v = d.createElement('video'); url = U.createObjectURL(file); } catch (e) { resolve({ playable: null, seconds: null }); return; }
    var done = false; var seconds = null; var frameTimer = null;
    function finish(playable) {
      if (done) { return; }
      done = true;
      clearTimeout(timer); clearTimeout(frameTimer);
      try { v.removeAttribute('src'); if (typeof v.load === 'function') { v.load(); } } catch (e) { /* nothing to free */ }
      try { U.revokeObjectURL(url); } catch (e) { /* nothing to free */ }
      resolve({ playable: playable, seconds: seconds });
    }
    var timer = setTimeout(function () { finish(null); }, waitMs || 8000);
    v.muted = true;
    v.preload = 'auto';
    v.onloadedmetadata = function () {
      seconds = isFinite(v.duration) && v.duration > 0 ? v.duration : null;
      // sound but no picture = the browser cannot decode the video track (typical for HEVC on Windows)
      if (!(v.videoWidth > 0)) { finish(false); return; }
      // the size is known; give the first picture a moment, then call it playable
      frameTimer = setTimeout(function () { finish(true); }, 3000);
    };
    v.onloadeddata = function () { if (v.videoWidth > 0) { finish(true); } };
    v.onerror = function () { finish(false); };
    v.src = url;
  });
}
