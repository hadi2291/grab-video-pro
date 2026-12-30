(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const downloadId = params.get('id');
  const streamUrlParam = params.get('url');
  const streamReferer = params.get('referer') || '';
  const streamTitle = params.get('title') || '';

  const videoEl = document.getElementById('videoEl');
  const videoStage = document.getElementById('videoStage');
  const videoTitle = document.getElementById('videoTitle');
  const playerBadge = document.querySelector('.player-badge');
  const selectSubtitle = document.getElementById('selectSubtitle');
  const selectSubSize = document.getElementById('selectSubSize');
  const qualityControl = document.getElementById('qualityControl');
  const selectQuality = document.getElementById('selectQuality');
  const inputLocalSub = document.getElementById('inputLocalSub');
  const btnPip = document.getElementById('btnPip');
  const subtitleOverlay = document.getElementById('subtitleOverlay');
  const subStatusText = document.getElementById('subStatusText');
  const btnMuteToggle = document.getElementById('btnMuteToggle');
  const volumeSlider = document.getElementById('volumeSlider');
  const volumePct = document.getElementById('volumePct');

  let activeTextTrack = null;
  let pipWindowRef = null;
  let hlsInstance = null;
  let audioHlsInstance = null;
  let syncedAudioEl = null;
  let streamQualities = [];
  let currentQualityIdx = -1;
  let isAutoQuality = true;
  let stallTimer = null;
  let stallTimestamps = [];
  let lastDowngradeAt = 0;
  let lastSeekAt = 0;
  let isSwitchingQuality = false;

  if (!downloadId && !streamUrlParam) {
    videoTitle.textContent = 'ID atau URL Video Tidak Valid';
    subStatusText.textContent = 'Buka player dari tombol Putar atau Stream di GrabVideo.';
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
      const lines = Array.from(cues)
        .map(c => (c.text || '').replace(/\{\\[^}]+\}/g, '').replace(/<[^>]+>/g, '').trim())
        .filter(Boolean)
        .join('\n');
      if (!lines) {
        subtitleOverlay.innerHTML = '';
        return;
      }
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

  function isPlatformUrl(urlStr) {
    try {
      const h = new URL(urlStr).hostname.toLowerCase();
      return ['youtube.com', 'youtu.be', 'bilibili.tv', 'bilibili.com', 'tiktok.com', 'instagram.com', 'x.com', 'twitter.com', 'facebook.com', 'fb.watch'].some(p => h.includes(p));
    } catch (e) {
      return false;
    }
  }

  function setupSyncedAudio(audioProxyUrl, isAudioHls = false) {
    if (audioHlsInstance) {
      audioHlsInstance.destroy();
      audioHlsInstance = null;
    }

    if (syncedAudioEl) {
      syncedAudioEl.pause();
      syncedAudioEl.src = '';
    } else {
      syncedAudioEl = document.createElement('audio');
      syncedAudioEl.preload = 'auto';
      document.body.appendChild(syncedAudioEl);

      const syncAndPlayAudio = () => {
        if (!syncedAudioEl || (!syncedAudioEl.src && !audioHlsInstance)) return;
        if (Math.abs(syncedAudioEl.currentTime - videoEl.currentTime) > 0.35) {
          syncedAudioEl.currentTime = videoEl.currentTime;
        }
        if (!videoEl.paused && syncedAudioEl.paused) {
          syncedAudioEl.play().catch(() => {});
        }
      };

      syncedAudioEl.addEventListener('canplay', syncAndPlayAudio);
      syncedAudioEl.addEventListener('seeked', () => {
        if (!videoEl.paused && syncedAudioEl.paused) {
          syncedAudioEl.play().catch(() => {});
        }
      });

      videoEl.addEventListener('play', () => {
        if (syncedAudioEl && (syncedAudioEl.src || audioHlsInstance)) {
          syncedAudioEl.currentTime = videoEl.currentTime;
          syncedAudioEl.play().catch(() => {});
        }
      });
      videoEl.addEventListener('pause', () => {
        if (syncedAudioEl) syncedAudioEl.pause();
      });
      videoEl.addEventListener('seeking', () => {
        if (syncedAudioEl && (syncedAudioEl.src || audioHlsInstance)) {
          syncedAudioEl.currentTime = videoEl.currentTime;
        }
      });
      videoEl.addEventListener('seeked', () => {
        if (syncedAudioEl && (syncedAudioEl.src || audioHlsInstance)) {
          syncedAudioEl.currentTime = videoEl.currentTime;
          if (!videoEl.paused) syncedAudioEl.play().catch(() => {});
        }
      });
      videoEl.addEventListener('ratechange', () => {
        if (syncedAudioEl) syncedAudioEl.playbackRate = videoEl.playbackRate;
      });
      videoEl.addEventListener('volumechange', () => {
        if (syncedAudioEl) {
          syncedAudioEl.muted = videoEl.muted;
          syncedAudioEl.volume = videoEl.volume;
        }
      });
      videoEl.addEventListener('waiting', () => {
        if (syncedAudioEl) syncedAudioEl.pause();
      });
      videoEl.addEventListener('playing', syncAndPlayAudio);
      videoEl.addEventListener('timeupdate', () => {
        if (!syncedAudioEl || (!syncedAudioEl.src && !audioHlsInstance) || videoEl.paused) return;
        if (syncedAudioEl.paused && syncedAudioEl.readyState >= 2) {
          syncedAudioEl.currentTime = videoEl.currentTime;
          syncedAudioEl.play().catch(() => {});
        } else if (!syncedAudioEl.paused && Math.abs(syncedAudioEl.currentTime - videoEl.currentTime) > 0.6) {
          syncedAudioEl.currentTime = videoEl.currentTime;
        }
      });
    }

    if (isAudioHls && typeof Hls !== 'undefined' && Hls.isSupported()) {
      audioHlsInstance = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
        maxMaxBufferLength: 60
      });
      audioHlsInstance.loadSource(audioProxyUrl);
      audioHlsInstance.attachMedia(syncedAudioEl);
    } else {
      syncedAudioEl.src = audioProxyUrl;
    }

    syncedAudioEl.muted = videoEl.muted;
    syncedAudioEl.volume = videoEl.volume;
    syncedAudioEl.playbackRate = videoEl.playbackRate;
  }

  function buildProxyUrl(rawUrl, referer, customUa = '') {
    let u = `/api/stream-proxy?url=${encodeURIComponent(rawUrl)}`;
    if (referer) u += `&referer=${encodeURIComponent(referer)}`;
    if (customUa) u += `&ua=${encodeURIComponent(customUa)}`;
    return u;
  }

  function playStreamSource(rawUrl, referer, isHlsHint = false, audioUrl = '', customUa = '', audioUa = '', isAudioHls = false) {
    const proxyUrl = buildProxyUrl(rawUrl, referer, customUa);
    const isHls = isHlsHint || rawUrl.toLowerCase().includes('.m3u8');

    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }

    if (audioUrl) {
      setupSyncedAudio(buildProxyUrl(audioUrl, referer, audioUa || customUa), isAudioHls || audioUrl.toLowerCase().includes('.m3u8'));
    }

    if (isHls && typeof Hls !== 'undefined' && Hls.isSupported()) {
      hlsInstance = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        backBufferLength: 15,
        abrEwmaDefaultEstimate: 900000
      });
      hlsInstance.loadSource(proxyUrl);
      hlsInstance.attachMedia(videoEl);
      hlsInstance.on(Hls.Events.MANIFEST_PARSED, (ev, data) => {
        if (streamQualities.length === 0) {
          populateHlsQualities(data && data.levels ? data.levels : hlsInstance.levels);
        }
        videoEl.play().catch((err) => {
          if (err && err.name === 'NotAllowedError') {
            subStatusText.textContent = '⏸️ Klik tombol Play (▶️) di pemutar video untuk memulai streaming.';
          }
        });
      });
      hlsInstance.on(Hls.Events.LEVEL_SWITCHED, (ev, data) => {
        const lvl = hlsInstance.levels && hlsInstance.levels[data.level];
        if (lvl && lvl.height && isAutoQuality && streamQualities.length === 0) {
          const autoOpt = selectQuality.querySelector('option[value="auto"]');
          if (autoOpt) autoOpt.textContent = `Auto (${lvl.height}p)`;
        }
      });
      hlsInstance.on(Hls.Events.ERROR, (ev, data) => {
        if (data && data.fatal) {
          subStatusText.textContent = `Stream HLS bermasalah (${data.details || 'network error'}).`;
        }
      });
    } else {
      videoEl.src = proxyUrl;
      videoEl.play().catch((err) => {
        if (err && err.name === 'NotAllowedError') {
          subStatusText.textContent = '⏸️ Klik tombol Play (▶️) di pemutar video untuk memulai streaming.';
        }
      });
    }
  }

  function populateHlsQualities(levels) {
    if (!levels || levels.length <= 1 || !qualityControl || !selectQuality) return;
    qualityControl.style.display = 'flex';
    selectQuality.innerHTML = '<option value="auto" selected>Auto (Adaptif)</option>';

    levels.forEach((lvl, idx) => {
      const label = lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`;
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = label;
      selectQuality.appendChild(opt);
    });
  }

  function populatePlatformQualities(qualities, initialUrl) {
    streamQualities = Array.isArray(qualities) ? qualities : [];
    if (streamQualities.length === 0 || !qualityControl || !selectQuality) return;

    qualityControl.style.display = 'flex';
    currentQualityIdx = streamQualities.findIndex(q => q.url === initialUrl);
    if (currentQualityIdx === -1) currentQualityIdx = 0;

    const activeQ = streamQualities[currentQualityIdx];
    selectQuality.innerHTML = `<option value="auto" selected>Auto (${activeQ ? activeQ.label : 'Adaptif'})</option>`;

    streamQualities.forEach((q, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = q.label;
      selectQuality.appendChild(opt);
    });
  }

  function switchPlatformQuality(idx, isAutoStepDown = false) {
    if (idx < 0 || idx >= streamQualities.length || idx === currentQualityIdx) return;
    const q = streamQualities[idx];
    const resumeTime = videoEl.currentTime || 0;
    const wasPaused = videoEl.paused;

    isSwitchingQuality = true;
    currentQualityIdx = idx;

    const onMeta = () => {
      videoEl.removeEventListener('loadedmetadata', onMeta);
      if (resumeTime > 0) {
        lastSeekAt = Date.now();
        videoEl.currentTime = resumeTime;
        if (syncedAudioEl) syncedAudioEl.currentTime = resumeTime;
      }
      if (!wasPaused) {
        videoEl.play().catch(() => {});
        if (syncedAudioEl && (syncedAudioEl.src || audioHlsInstance)) {
          syncedAudioEl.currentTime = resumeTime;
          syncedAudioEl.play().catch(() => {});
        }
      }
      setTimeout(() => { isSwitchingQuality = false; }, 1500);
    };

    videoEl.addEventListener('loadedmetadata', onMeta);
    // Use playStreamSource with q.isHls so m3u8_native qualities play via HLS.js (no format error!)
    playStreamSource(q.url, streamReferer, Boolean(q.isHls), '', q.userAgent || '', '');

    if (isAutoQuality) {
      const autoOpt = selectQuality.querySelector('option[value="auto"]');
      if (autoOpt) autoOpt.textContent = `Auto (${q.label})`;
    }

    if (isAutoStepDown) {
      subStatusText.textContent = `⚡ Streaming berat/patah-patah — resolusi otomatis diturunkan ke ${q.label} agar mulus.`;
    } else {
      subStatusText.textContent = `Resolusi diubah ke ${q.label}`;
    }
  }

  function tryAdaptiveDowngrade() {
    if (!isAutoQuality) return;
    const now = Date.now();
    if (now - lastDowngradeAt < 5000) return;

    if (streamQualities.length === 0 && hlsInstance && hlsInstance.levels && hlsInstance.levels.length > 1) {
      const cur = hlsInstance.currentLevel >= 0 ? hlsInstance.currentLevel : hlsInstance.nextLevel;
      if (cur > 0) {
        lastDowngradeAt = now;
        const lower = cur - 1;
        hlsInstance.nextLevel = lower;
        const h = hlsInstance.levels[lower].height;
        subStatusText.textContent = `⚡ Streaming berat — kualitas HLS otomatis diturunkan ke ${h ? h + 'p' : 'lebih rendah'}.`;
      }
      return;
    }

    if (streamQualities.length > 1 && currentQualityIdx < streamQualities.length - 1) {
      lastDowngradeAt = now;
      switchPlatformQuality(currentQualityIdx + 1, true);
    }
  }

  videoEl.addEventListener('seeking', () => {
    lastSeekAt = Date.now();
    clearTimeout(stallTimer);
  });

  videoEl.addEventListener('seeked', () => {
    lastSeekAt = Date.now();
    stallTimestamps = [];
    clearTimeout(stallTimer);
  });

  videoEl.addEventListener('waiting', () => {
    if (downloadId || videoEl.paused || videoEl.seeking || isSwitchingQuality) return;
    if (Date.now() - lastSeekAt < 6000) return;

    const now = Date.now();
    stallTimestamps = stallTimestamps.filter(t => now - t < 15000);
    stallTimestamps.push(now);

    if (stallTimestamps.length >= 2) {
      stallTimestamps = [];
      tryAdaptiveDowngrade();
      return;
    }

    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (!videoEl.paused && !videoEl.seeking && !isSwitchingQuality && (Date.now() - lastSeekAt >= 6000) && videoEl.readyState < 3) {
        tryAdaptiveDowngrade();
      }
    }, 3500);
  });

  videoEl.addEventListener('playing', () => {
    clearTimeout(stallTimer);
  });

  if (selectQuality) {
    selectQuality.addEventListener('change', () => {
      const val = selectQuality.value;
      if (val === 'auto') {
        isAutoQuality = true;
        if (hlsInstance && streamQualities.length === 0) hlsInstance.currentLevel = -1;
        subStatusText.textContent = 'Mode Resolusi: Auto (Adaptif)';
        return;
      }

      isAutoQuality = false;
      const idx = parseInt(val, 10);
      if (Number.isNaN(idx)) return;

      if (streamQualities.length === 0 && hlsInstance) {
        hlsInstance.currentLevel = idx;
        const lvl = hlsInstance.levels && hlsInstance.levels[idx];
        subStatusText.textContent = `Resolusi dikunci ke ${lvl && lvl.height ? lvl.height + 'p' : 'Level ' + (idx + 1)}`;
      } else {
        switchPlatformQuality(idx, false);
      }
    });
  }

  videoEl.addEventListener('error', () => {
    const err = videoEl.error;
    const codeMap = {
      1: 'Pemutaran dibatalkan',
      2: 'Kesalahan jaringan saat mengambil stream',
      3: 'Gagal mendekode video',
      4: 'Format atau sumber stream tidak didukung / diblokir'
    };
    const msg = (err && codeMap[err.code]) || 'Gagal memutar stream video';
    subStatusText.textContent = `❌ ${msg}`;
  });

  function attachStreamSubtitles(subList) {
    selectSubtitle.innerHTML = '';
    const offOpt = document.createElement('option');
    offOpt.value = '-1';
    offOpt.textContent = 'Matikan Subtitle';
    selectSubtitle.appendChild(offOpt);

    if (!subList || subList.length === 0) {
      subStatusText.textContent = 'Streaming aktif. Subtitle tidak tersedia (bisa muat .SRT/.VTT manual).';
      selectSubtitle.value = '-1';
      return;
    }

    let defaultIndex = -1;
    subList.forEach((s, idx) => {
      const trackEl = document.createElement('track');
      trackEl.kind = 'subtitles';
      trackEl.label = s.label || `Track ${idx + 1}`;
      trackEl.srclang = s.lang || 'id';
      trackEl.src = `/api/stream-proxy?url=${encodeURIComponent(s.url)}`;
      if (s.isIndonesian && defaultIndex === -1) {
        trackEl.default = true;
        defaultIndex = idx;
      }
      videoEl.appendChild(trackEl);

      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = s.isIndonesian ? `🇮🇩 ${s.label} (Default)` : s.label;
      if (idx === defaultIndex) opt.selected = true;
      selectSubtitle.appendChild(opt);
    });

    if (defaultIndex >= 0) {
      activateTrackByIndex(defaultIndex);
      subStatusText.textContent = `✅ Streaming + Subtitle Indonesia aktif: ${subList[defaultIndex].label}`;
    } else {
      subStatusText.textContent = 'Streaming aktif. Pilih subtitle atau muat .SRT/.VTT manual.';
    }
  }

  async function initPlayer() {
    if (downloadId) {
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
      return;
    }

    // Live Streaming Mode (?url=...)
    if (playerBadge) playerBadge.textContent = 'LIVE STREAM';
    let targetUrl = streamUrlParam;
    if (/fbcdn\.net|bilivideo\.com/i.test(targetUrl) && isPlatformUrl(streamReferer)) {
      targetUrl = streamReferer;
    }
    let displayTitle = streamTitle || 'Streaming Video';
    videoTitle.textContent = displayTitle;
    document.title = `${displayTitle} - GrabVideo Stream`;
    setupMediaSession(displayTitle);

    if (isPlatformUrl(targetUrl)) {
      subStatusText.textContent = 'Mengekstrak stream & subtitle Indonesia dari platform...';
      try {
        const res = await fetch(`/api/stream-resolve?url=${encodeURIComponent(targetUrl)}&referer=${encodeURIComponent(streamReferer)}`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.streamUrl) {
          if (data.title) {
            videoTitle.textContent = data.title;
            document.title = `${data.title} - GrabVideo Stream`;
            setupMediaSession(data.title);
          }
          playStreamSource(data.streamUrl, streamReferer, data.isHls, data.audioUrl || '', data.userAgent || '', data.audioUserAgent || '', Boolean(data.audioIsHls));
          populatePlatformQualities(data.qualities || [], data.streamUrl);
          attachStreamSubtitles(data.subtitles || []);
          return;
        }
        subStatusText.textContent = `Gagal memuat stream platform: ${data.error || 'format tidak tersedia'}`;
        return;
      } catch (e) {
        subStatusText.textContent = `Gagal menghubungi server stream: ${e.message}`;
        return;
      }
    }

    playStreamSource(targetUrl, streamReferer, false);
    attachStreamSubtitles([]);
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

  function updateSoundUI() {
    const isMuted = videoEl.muted || videoEl.volume === 0;
    const pct = isMuted ? 0 : Math.round(videoEl.volume * 100);
    if (btnMuteToggle) btnMuteToggle.textContent = isMuted ? '🔇' : (pct < 50 ? '🔉' : '🔊');
    if (volumeSlider) volumeSlider.value = String(pct);
    if (volumePct) volumePct.textContent = `${pct}%`;
  }

  function applyVolume(vol, muted) {
    videoEl.volume = vol;
    videoEl.muted = muted;
    if (syncedAudioEl) {
      syncedAudioEl.volume = vol;
      syncedAudioEl.muted = muted;
      if (!videoEl.paused && syncedAudioEl.paused && (syncedAudioEl.src || audioHlsInstance)) {
        syncedAudioEl.currentTime = videoEl.currentTime;
        syncedAudioEl.play().catch(() => {});
      }
    }
    updateSoundUI();
  }

  if (btnMuteToggle) {
    btnMuteToggle.addEventListener('click', () => {
      const nextMuted = !(videoEl.muted || videoEl.volume === 0);
      const nextVol = (!nextMuted && videoEl.volume === 0) ? 1 : videoEl.volume;
      applyVolume(nextVol, nextMuted);
    });
  }

  if (volumeSlider) {
    volumeSlider.addEventListener('input', () => {
      const val = Math.max(0, Math.min(100, parseInt(volumeSlider.value, 10) || 0));
      applyVolume(val / 100, val === 0);
    });
  }

  videoEl.addEventListener('volumechange', updateSoundUI);
  updateSoundUI();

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
        pipBody.style.height = '100vh';
        pipBody.style.display = 'flex';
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
