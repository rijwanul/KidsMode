// YouTube helpers shared by the phone and the TV. No DOM here, so Node can test them.

const ID = /^[\w-]{11}$/;

// Accepts a link in any common form, or a bare 11-character video id. Returns the id or null.
export function parseVideoId(input) {
  const text = String(input || '').trim();
  if (ID.test(text)) return text;
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(text) ? text : 'https://' + text); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else {
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?]+)/);
      if (m) id = m[1];
    }
  }
  return id && ID.test(id) ? id : null;
}

// What a YouTube player error means, in words for a parent. Codes come from the IFrame player,
// plus our own: 'timesup' (play refused during time's up) and 'network' (player could not load).
export function describeError(code) {
  switch (String(code)) {
    case '101':
    case '150': return "The video's owner doesn't allow it to play outside YouTube. Pick a different video.";
    case '153': return "YouTube refused to play this video here (player configuration). Pick a different video.";
    case '100': return 'This video was not found, or it is private or removed.';
    case '2': return 'That link is not a valid video.';
    case '5': return 'The TV player had a problem with this video. Try again or pick another.';
    case 'network': return "The TV couldn't reach YouTube. Check the TV's internet connection.";
    case 'timermode': return 'This TV is in Timer-only mode. Switch to YouTube mode in the TV settings to play videos.';
    case 'timesup': return "Time's up on the TV. Dismiss it or add time first.";
    default: return 'This video could not be played.';
  }
}

// Asks YouTube (oEmbed, open to browsers) before sending anything to the TV.
// ok:true -> title; ok:false -> reason 'noembed' | 'notfound'; ok:null -> could not tell (offline, blocked): just try it.
export async function checkEmbeddable(id, fetchFn = fetch) {
  try {
    const url = 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id);
    const r = await fetchFn(url);
    if (r.status === 200) { const j = await r.json(); return { ok: true, title: String(j.title || '').slice(0, 100) }; }
    if (r.status === 401 || r.status === 403) return { ok: false, reason: 'noembed' };
    if (r.status === 404 || r.status === 400) return { ok: false, reason: 'notfound' };
    return { ok: null };
  } catch { return { ok: null }; }
}
