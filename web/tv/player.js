// Thin wrapper over the YouTube IFrame player. Reports problems to the controller, never throws.
const API = 'https://www.youtube.com/iframe_api';
let apiPromise = null;

function loadApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (!apiPromise) {
    apiPromise = new Promise((resolve, reject) => {
      window.onYouTubeIframeAPIReady = resolve;
      const s = document.createElement('script');
      s.src = API;
      s.onerror = () => { apiPromise = null; reject(new Error('api')); };
      document.head.appendChild(s);
      setTimeout(() => { if (!(window.YT && window.YT.Player)) { apiPromise = null; reject(new Error('timeout')); } }, 12000);
    });
  }
  return apiPromise;
}

// onError(code), onState('playing'|'paused'|'ended')
export function createPlayer(el, { onError, onState }) {
  let yt = null;
  let wanted = null; // the video the controller asked for last; a late answer for an old one is ignored

  async function ensure() {
    await loadApi();
    if (yt) return yt;
    yt = await new Promise((resolve) => {
      const p = new window.YT.Player(el, {
        host: 'https://www.youtube-nocookie.com',
        width: '100%',
        height: '100%',
        playerVars: { autoplay: 1, controls: 0, rel: 0, modestbranding: 1, playsinline: 1, fs: 0, disablekb: 1, iv_load_policy: 3, origin: location.origin },
        events: {
          onReady: () => resolve(p),
          onError: (e) => onError(e.data),
          onStateChange: (e) => {
            if (e.data === 0) onState('ended');
            else if (e.data === 1) onState('playing');
            else if (e.data === 2) onState('paused');
          },
        },
      });
    });
    return yt;
  }

  return {
    async load(id) {
      wanted = id;
      try {
        const p = await ensure();
        if (wanted === id) p.loadVideoById(id);
      } catch { if (wanted === id) onError('network'); }
    },
    stop() { wanted = null; if (yt) yt.stopVideo(); },
    pause() { if (yt) yt.pauseVideo(); },
    resume() { if (yt) yt.playVideo(); },
  };
}
