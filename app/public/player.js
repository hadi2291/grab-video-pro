(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const downloadId = params.get('id');

  const videoEl = document.getElementById('videoEl');
  const videoStage = document.getElementById('videoStage');
  const videoTitle = document.getElementById('videoTitle');
  const selectSubtitle = document.getElementById('selectSubtitle');
  const selectSubSize = document.getElementById('selectSubSize');
  const inputLocalSub = document.getElementById('inputLocalSub');
  const btnPip = document.getElementById('btnPip');
  const subtitleOverlay = document.getElementById('subtitleOverlay');
  const subStatusText = document.getElementById('subStatusText');

  let activeTextTrack = null;
  let pipWindowRef = null;

  if (!downloadId) {
    videoTitle.textContent = 'ID Video Tidak Valid';
    subStatusText.textContent = 'Buka player dari tombol Putar di GrabVideo.';
    return;
  }

  // Convert SRT text to WebVTT in-browser for local subtitle files
  function srtToVtt(srtText) {
    const cleaned = srtText.replace(/\r+/g, '').trim();
    const converted = cleaned
      .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
      .replace(/^\d+\n/gm, '');
    return 'WEBVTT\n\n' + converted + '\n';
  }

  function renderActiveCue() {
    if (!activeTextTrack || activeTextTrack.mode === 'disabled') {
      subtitleOverlay.innerHTML = '';
      return;
    }
    const cues = activeTextTrack.activeCues;
    if (cues && cues.length > 0) {
      const lines = Array.from(cues).map(c => c.text).join('\n');
      const span = document.createElement('span');
      span.textContent = lines;
      subtitleOverlay.innerHTML = '';
      subtitleOverlay.appendChild(span);
    } else {
      subtitleOverlay.innerHTML = '';
    }
  }

  function activateTrackByIndex(idx) {
    const tracks = videoEl.textTracks;
    activeTextTrack = null;

    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      t.oncuechange = null;
      if (idx !== -1 && i === idx) {
        t.mode = 'hidden'; // hidden suppresses native cue box while keeping activeCues firing for custom overlay & PiP
        t.oncuechange = renderActiveCue;
        activeTextTrack = t;
      } else {
        t.mode = 'disabled';
      }
    }
    renderActiveCue();
  }

  async function initPlayer() {
    try {
      const listRes = await fetch('/api/downloads');
      if (listRes.ok) {
        const items = await listRes.json();
        const item = items.find(d => d.id === downloadId);
        if (item) {
          videoTitle.textContent = item.filename || item.pageTitle || 'GrabVideo Player';
          document.title = `${videoTitle.textContent} - GrabVideo Player`;
          setupMediaSession(videoTitle.textContent);
        }
      }
    } catch (e) {}

    videoEl.src = `/api/downloads/${encodeURIComponent(downloadId)}/stream`;
    await loadSubtitles();
  }

  async function loadSubtitles() {
    try {
      const res = await fetch(`/api/downloads/${encodeURIComponent(downloadId)}/subtitles`);
      if (!res.ok) throw new Error('Gagal memuat subtitle');
      const data = await res.json();
      const tracks = Array.isArray(data.tracks) ? data.tracks : [];

      selectSubtitle.innerHTML = '';
      const offOpt = document.createElement('option');
      offOpt.value = '-1';
      offOpt.textContent = 'Matikan Subtitle';
      selectSubtitle.appendChild(offOpt);

      if (tracks.length === 0) {
        subStatusText.textContent = 'Subtitle Indonesia tidak ditemukan di file (bisa muat .SRT/.VTT manual).';
        selectSubtitle.value = '-1';
        return;
      }

      let defaultIndex = -1;
      tracks.forEach((t, idx) => {
        const trackEl = document.createElement('track');
        trackEl.kind = 'subtitles';
        trackEl.label = t.label || `Track ${idx + 1}`;
        trackEl.srclang = t.lang || 'id';
        trackEl.src = `/api/downloads/${encodeURIComponent(downloadId)}/subtitles/${encodeURIComponent(t.key)}.vtt`;
        if (t.key === data.defaultTrackKey) {
          trackEl.default = true;
          defaultIndex = idx;
        }
        videoEl.appendChild(trackEl);

        const opt = document.createElement('option');
        opt.value = String(idx);
        opt.textContent = t.isIndonesian ? `🇮🇩 ${t.label} (Default)` : t.label;
        if (idx === defaultIndex) opt.selected = true;
        selectSubtitle.appendChild(opt);
      });

      if (defaultIndex >= 0) {
        activateTrackByIndex(defaultIndex);
        const chosen = tracks[defaultIndex];
        subStatusText.textContent = chosen.isIndonesian
          ? `✅ Subtitle Indonesia aktif otomatis: ${chosen.label}`
          : `Subtitle aktif: ${chosen.label}`;
      }
    } catch (e) {
      subStatusText.textContent = 'Tidak ada subtitle tertanam. Anda bisa muat .SRT/.VTT manual.';
    }
  }

  selectSubtitle.addEventListener('change', () => {
    const idx = parseInt(selectSubtitle.value, 10);
    activateTrackByIndex(Number.isNaN(idx) ? -1 : idx);
    subStatusText.textContent = idx === -1 ? 'Subtitle dimatikan' : `Subtitle: ${selectSubtitle.options[selectSubtitle.selectedIndex].textContent}`;
  });

  selectSubSize.addEventListener('change', () => {
    subtitleOverlay.className = `subtitle-overlay size-${selectSubSize.value}`;
  });

  // Load local .srt / .vtt subtitle
  inputLocalSub.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    const rawText = await file.text();
    const vttText = file.name.toLowerCase().endsWith('.srt') ? srtToVtt(rawText) : rawText;
    const blob = new Blob([vttText], { type: 'text/vtt' });
    const blobUrl = URL.createObjectURL(blob);

    const newIdx = videoEl.textTracks.length;
    const trackEl = document.createElement('track');
    trackEl.kind = 'subtitles';
    trackEl.label = file.name;
    trackEl.srclang = 'id';
    trackEl.src = blobUrl;
    trackEl.default = true;
    videoEl.appendChild(trackEl);

    const opt = document.createElement('option');
    opt.value = String(newIdx);
    opt.textContent = `🇮🇩 ${file.name}`;
    opt.selected = true;
    selectSubtitle.appendChild(opt);

    activateTrackByIndex(newIdx);
    subStatusText.textContent = `✅ Subtitle lokal aktif: ${file.name}`;
  });

  // Picture-in-Picture (Document PiP keeps custom Indonesian subtitles visible even when browser minimized)
  btnPip.addEventListener('click', async () => {
    try {
      if (pipWindowRef && !pipWindowRef.closed) {
        pipWindowRef.close();
        return;
      }

      if ('documentPictureInPicture' in window) {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 560,
          height: 340
        });
        pipWindowRef = pipWin;

        // Copy styles into PiP window
        const link = pipWin.document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'player.css';
        pipWin.document.head.appendChild(link);

        const pipBody = pipWin.document.body;
        pipBody.style.margin = '0';
        pipBody.style.background = '#000';
        pipBody.appendChild(videoStage);

        btnPip.textContent = '🔙 Kembalikan ke Popup';

        pipWin.addEventListener('pagehide', () => {
          const footer = document.querySelector('.player-footer');
          document.getElementById('playerShell').insertBefore(videoStage, footer);
          pipWindowRef = null;
          btnPip.textContent = '📌 Always on Top (PiP)';
        });
      } else if (document.pictureInPictureEnabled) {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else {
          await videoEl.requestPictureInPicture();
        }
      }
    } catch (err) {
      subStatusText.textContent = `PiP tidak tersedia: ${err.message}`;
    }
  });

  // Media Session API for OS background/minimized media controls
  function setupMediaSession(title) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: title,
      artist: 'GrabVideo Player'
    });
    navigator.mediaSession.setActionHandler('play', () => videoEl.play());
    navigator.mediaSession.setActionHandler('pause', () => videoEl.pause());
    navigator.mediaSession.setActionHandler('seekbackward', () => { videoEl.currentTime = Math.max(0, videoEl.currentTime - 10); });
    navigator.mediaSession.setActionHandler('seekforward', () => { videoEl.currentTime = Math.min(videoEl.duration || 0, videoEl.currentTime + 10); });
  }

  initPlayer();
})();
