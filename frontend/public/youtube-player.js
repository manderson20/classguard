/* global YT */
// YouTube's own player, for components/classpulse/VideoPlayer.jsx. It loads YouTube's
// script, which ClassGuard's other pages don't allow (see nginx.conf). Nothing here
// covers or changes the player, or stops it from playing: YouTube's terms forbid it.
// After a change, raise the number behind ?v= in youtube-player.html.
(() => {
  const params = new URLSearchParams(location.search);
  const id = params.get('id');
  if (!/^[\w-]{11}$/.test(id || '') || window.parent === window) return;
  const tell = message => window.parent.postMessage({ source: 'classguard-video', ...message }, location.origin);
  let player = null;
  let playing = false;

  const at = () => tell({ type: 'at', at: player.getCurrentTime() || 0, duration: player.getDuration() || 0 });
  window.onYouTubeIframeAPIReady = () => {
    player = new YT.Player('player', {
      host: 'https://www.youtube-nocookie.com',
      videoId: id,
      playerVars: { playsinline: 1, rel: 0, origin: location.origin, start: Math.floor(Number(params.get('start')) || 0) },
      events: {
        onReady: () => { tell({ type: 'ready' }); at(); },
        onError: e => tell({ type: 'error', code: e.data }),
        onStateChange: ({ data }) => {
          if (data === 3) return; // loading, in between
          playing = data === 1;
          tell({ type: data === 0 ? 'ended' : playing ? 'playing' : 'paused' }); // before the time, which can bring a question
          at();
        },
      },
    });
  };
  setInterval(() => { if (playing) at(); }, 200);

  window.addEventListener('message', e => {
    if (e.origin !== location.origin || e.source !== window.parent || !player?.playVideo) return;
    if (e.data.do === 'play') player.playVideo();
    if (e.data.do === 'pause') player.pauseVideo();
    if (e.data.do === 'seek') player.seekTo(Math.max(0, Number(e.data.to) || 0), true);
  });

  const script = document.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.onerror = () => tell({ type: 'error', code: 'blocked' });
  document.head.append(script);
})();
