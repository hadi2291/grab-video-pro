// GrabVideo Popup Controller
const ENGINE_URL = 'http://127.0.0.1:54321';
let isEngineOnline = false;
let currentTab = null;
let mediaList = [];

// DOM
const engineStatus = document.getElementById('engineStatus');
const mediaCount = document.getElementById('mediaCount');
const btnDownloadAll = document.getElementById('btnDownloadAll');
const mediaListContainer = document.getElementById('mediaList');
const emptyState = document.getElementById('emptyState');
const btnOpenDashboard = document.getElementById('btnOpenDashboard');
const toastEl = document.getElementById('toast');

function isYoutubeUrl(urlStr) {
  if (!urlStr) return false;
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return host.includes('youtube.com') || host.includes('youtu.be') || host.includes('googlevideo.com');
  } catch (e) {
    return false;
  }
}

function extractFileProperties(item) {
  let host = '';
  let shortHost = '';
  try {
    host = new URL(item.url).hostname.replace(/^www\./i, '').toLowerCase();
    const parts = host.split('.');
    shortHost = parts.length >= 2 ? parts[0] : host;
    if (shortHost.length < 3 && parts.length >= 2) {
      shortHost = `${parts[0]}.${parts[1]}`;
    }
  } catch (e) {}

  let quality = '';
  if (item.selectedResolution && item.selectedResolution !== 'auto') {
    quality = /^\d+$/.test(item.selectedResolution) ? `${item.selectedResolution}p` : item.selectedResolution;
  } else {
    const qMatch = (item.url + ' ' + (item.filename || '')).match(/(?:^|[^0-9])(2160p|1440p|1080p|720p|480p|360p|4K|FHD|HD)(?:[^a-z0-9]|$)/i);
    if (qMatch) quality = qMatch[1].toUpperCase().replace('P', 'p');
  }

  const sizeLabel = item.size > 0 ? formatBytes(item.size) : (item.format === 'M3U8' ? 'HLS' : '');
  const tagParts = [quality, shortHost, sizeLabel].filter(Boolean);
  const tagName = tagParts.join(' - ');

  return { host, shortHost, quality, sizeLabel, tagName };
}

function getEffectiveFilename(item) {
  const isYoutube = item.isYoutube || isYoutubeUrl(item.url) || (currentTab && isYoutubeUrl(currentTab.url));
  const props = extractFileProperties(item);
  const tagSuffix = props.tagName ? ` [${props.tagName.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')}]` : '';

  if (!isYoutube && currentTab && currentTab.title) {
    const clean = currentTab.title
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100)
      .replace(/\.(mp4|webm|mkv|m3u8|ts|mp3|m4a|aac|flv|avi|mov|ogg|wav)$/i, '');
    if (clean && clean.length >= 2 && !/^https?:\/\//i.test(clean) && clean.toLowerCase() !== 'new tab') {
      const fmt = (item.format || 'mp4').toLowerCase();
      const ext = (fmt === 'bilibili' || fmt === 'tiktok' || fmt === 'm3u8') ? 'mp4' : fmt;
      return `${clean}${tagSuffix}.${ext}`;
    }
  }
  const baseName = item.filename || 'video.mp4';
  if (tagSuffix && !baseName.includes('[')) {
    const dotIdx = baseName.lastIndexOf('.');
    if (dotIdx > 0) {
      return `${baseName.slice(0, dotIdx)}${tagSuffix}${baseName.slice(dotIdx)}`;
    }
  }
  return baseName;
}

const PRESET_RESOLUTIONS = [
  { value: 'auto', label: 'Terbaik (Auto)' },
  { value: '2160', label: '2160p (4K)' },
  { value: '1440', label: '1440p (2K)' },
  { value: '1080', label: '1080p (Full HD)' },
  { value: '720', label: '720p (HD)' },
  { value: '480', label: '480p (SD)' },
  { value: '360', label: '360p' }
];

const AUDIO_ONLY_FORMATS = new Set(['MP3', 'M4A', 'AAC', 'WAV', 'OGG']);

function isAudioOnlyItem(item) {
  return AUDIO_ONLY_FORMATS.has((item.format || '').toUpperCase());
}

function populateResolutionOptions(selectEl, options, selectedValue) {
  const current = selectedValue || 'auto';
  selectEl.innerHTML = '';
  for (const opt of options) {
    const el = document.createElement('option');
    el.value = opt.value;
    el.textContent = opt.label;
    if (opt.value === current) el.selected = true;
    selectEl.appendChild(el);
  }
}

function attachResolutionControl(item, card, actionsEl) {
  if (isAudioOnlyItem(item)) return null;

  const row = document.createElement('div');
  row.className = 'resolution-row';

  const label = document.createElement('span');
  label.className = 'res-label';
  label.textContent = 'Resolusi';

  const select = document.createElement('select');
  select.className = 'res-select';
  select.title = 'Pilih Resolusi Video';

  if (!item.selectedResolution) item.selectedResolution = 'auto';
  populateResolutionOptions(select, PRESET_RESOLUTIONS, item.selectedResolution);

  select.addEventListener('change', () => {
    item.selectedResolution = select.value;
  });

  row.appendChild(label);
  row.appendChild(select);
  card.insertBefore(row, actionsEl);

  if (isEngineOnline && (item.isPlatform || item.isYoutube || item.format === 'M3U8')) {
    hydrateRealResolutions(item, select, label);
  }

  return select;
}

async function hydrateRealResolutions(item, selectEl, labelEl) {
  try {
    const res = await fetch(`${ENGINE_URL}/api/formats?url=${encodeURIComponent(item.url)}`);
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.resolutions) && data.resolutions.length > 0) {
      const merged = [
        { value: 'auto', label: 'Terbaik (Auto)' },
        ...data.resolutions
      ];
      const keep = merged.some(o => o.value === item.selectedResolution) ? item.selectedResolution : 'auto';
      item.selectedResolution = keep;
      populateResolutionOptions(selectEl, merged, keep);
      if (labelEl) labelEl.textContent = `Resolusi (${data.resolutions.length})`;
    }
  } catch (e) {}
}

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// Check Windows App connection
async function checkEngine() {
  try {
    const res = await fetch(`${ENGINE_URL}/api/status`, { method: 'GET' });
    if (res.ok) {
      isEngineOnline = true;
      engineStatus.className = 'engine-status online';
      engineStatus.innerHTML = '<span class="dot"></span><span>Windows App Siap</span>';
      return;
    }
  } catch (e) {}

  isEngineOnline = false;
  engineStatus.className = 'engine-status offline';
  engineStatus.innerHTML = '<span class="dot"></span><span>App Belum Dibuka</span>';
}

// Load media for current tab
async function loadMedia() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;

  if (!tab) return;

  chrome.runtime.sendMessage({
    type: 'GET_MEDIA_FOR_TAB',
    tabId: tab.id
  }, (response) => {
    mediaList = (response && response.items) || [];
    renderMedia();
  });
}

function renderMedia() {
  if (mediaList.length === 0) {
    emptyState.style.display = 'flex';
    mediaCount.textContent = '0 video ditemukan';
    btnDownloadAll.style.display = 'none';
    return;
  }

  emptyState.style.display = 'none';
  mediaCount.textContent = `${mediaList.length} media ditemukan`;
  btnDownloadAll.style.display = isEngineOnline && mediaList.length > 1 ? 'block' : 'none';

  // Clear existing
  const existing = mediaListContainer.querySelectorAll('.media-card');
  existing.forEach(c => c.remove());

  mediaList.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'media-card';

    if (item.isPlatform || item.isYoutube) {
      // Special Platform Card (YouTube, Bilibili, TikTok)
      const platName = item.platform || 'YOUTUBE';
      const platColor = item.platformColor || '#ef4444';
      const subText = item.hasSubtitles ? `${platName} Video + Sub Indo Terdeteksi` : `${platName} Video Terdeteksi`;

      card.innerHTML = `
        <div class="card-header">
          <div class="title-wrap">
            <div class="media-title" title="${item.title || item.filename}">${item.title || item.filename}</div>
            <div class="media-meta" style="color: ${platColor}; font-weight: 600;">${subText}</div>
          </div>
          <span class="format-tag" style="background: ${platColor}22; color: ${platColor};">${platName}</span>
        </div>
        <div class="card-actions" style="display: grid; grid-template-columns: 1fr 1fr auto auto; gap: 5px;">
          <button class="btn-action-primary btn-yt-mp4" title="Unduh Video MP4 Kualitas Terbaik">
            ⚡ MP4
          </button>
          <button class="btn-action-primary btn-yt-mp3" style="background: linear-gradient(135deg, #8b5cf6, #6366f1);" title="Unduh Audio MP3">
            🎵 MP3
          </button>
          <button class="btn-action-secondary btn-stream" title="Putar Streaming di Player Popup">
            ▶️
          </button>
          <button class="btn-action-secondary btn-copy" title="Salin URL">
            📋
          </button>
        </div>
      `;

      const actionsEl = card.querySelector('.card-actions');
      const resSelect = attachResolutionControl(item, card, actionsEl);

      const btnMp4 = card.querySelector('.btn-yt-mp4');
      btnMp4.addEventListener('click', () => sendToApp({
        url: item.url,
        filename: `${item.title || 'video'}.mp4`,
        format: 'mp4',
        resolution: resSelect ? resSelect.value : 'auto',
        pageTitle: item.title
      }));

      const btnMp3 = card.querySelector('.btn-yt-mp3');
      btnMp3.addEventListener('click', () => sendToApp({
        url: item.url,
        filename: `${item.title || 'audio'}.mp3`,
        format: 'mp3',
        pageTitle: item.title
      }));

      const btnCopy = card.querySelector('.btn-copy');
      btnCopy.addEventListener('click', () => {
        navigator.clipboard.writeText(item.url);
        showToast(`Link ${platName} berhasil disalin!`);
      });

      const btnStreamPlat = card.querySelector('.btn-stream');
      if (btnStreamPlat) {
        btnStreamPlat.addEventListener('click', () => openStreamPlayer(item.url, item.title || item.filename));
      }

    } else {
      // Generic Video Card
      const props = extractFileProperties(item);
      const displayName = getEffectiveFilename(item);
      const sizeText = item.size > 0 ? formatBytes(item.size) : (item.format === 'M3U8' ? 'HLS Stream' : 'Ukuran Otomatis');

      const tagPills = [
        props.quality ? `<span class="prop-tag quality">${props.quality}</span>` : '',
        props.host ? `<span class="prop-tag host" title="${props.host}">${props.shortHost}</span>` : '',
        `<span class="prop-tag">${sizeText}</span>`
      ].filter(Boolean).join('');

      card.innerHTML = `
        <div class="card-header">
          <div class="title-wrap">
            <div class="media-title" title="${displayName}">${displayName}</div>
            <div class="prop-tags">${tagPills}</div>
          </div>
          <span class="format-tag ${item.format}">${item.format}</span>
        </div>
        <div class="card-actions">
          <button class="btn-action-primary" data-index="${index}">
            ⚡ Unduh
          </button>
          <button class="btn-action-secondary btn-stream" data-index="${index}" title="Putar Streaming di Player Popup">
            ▶️ Stream
          </button>
          <button class="btn-action-secondary btn-browser" data-index="${index}" title="Download via Browser">
            ⬇️
          </button>
          <button class="btn-action-secondary btn-copy" data-index="${index}" title="Salin URL">
            📋
          </button>
        </div>
      `;

      const actionsEl = card.querySelector('.card-actions');
      const resSelect = attachResolutionControl(item, card, actionsEl);
      if (resSelect) {
        resSelect.addEventListener('change', () => {
          const titleEl = card.querySelector('.media-title');
          const newName = getEffectiveFilename(item);
          if (titleEl) {
            titleEl.textContent = newName;
            titleEl.title = newName;
          }
        });
      }

      const btnApp = card.querySelector('.btn-action-primary');
      btnApp.addEventListener('click', () => sendToApp({
        ...item,
        resolution: resSelect ? resSelect.value : 'auto'
      }));

      const btnBrowser = card.querySelector('.btn-browser');
      btnBrowser.addEventListener('click', () => downloadInBrowser(item));

      const btnStream = card.querySelector('.btn-stream');
      if (btnStream) {
        btnStream.addEventListener('click', () => openStreamPlayer(item.url, displayName, item.referer));
      }

      const btnCopy = card.querySelector('.btn-copy');
      btnCopy.addEventListener('click', () => {
        navigator.clipboard.writeText(item.url);
        showToast('URL berhasil disalin!');
      });
    }

    mediaListContainer.appendChild(card);
  });
}

// Send item to Windows Desktop App Engine
async function sendToApp(item) {
  const props = extractFileProperties(item);
  try {
    const res = await fetch(`${ENGINE_URL}/api/downloads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: item.url,
        filename: getEffectiveFilename(item),
        tagName: props.tagName,
        sourceHost: props.host,
        format: item.format ? item.format.toLowerCase() : null,
        resolution: item.resolution || item.selectedResolution || 'auto',
        pageTitle: item.pageTitle || (currentTab ? currentTab.title : ''),
        pageUrl: currentTab ? currentTab.url : '',
        headers: {
          'Referer': item.referer || (currentTab ? currentTab.url : ''),
          'User-Agent': navigator.userAgent
        }
      })
    });

    if (res.ok) {
      isEngineOnline = true;
      engineStatus.className = 'engine-status online';
      engineStatus.innerHTML = '<span class="dot"></span><span>Windows App Siap</span>';
      showToast('✅ Berhasil dikirim ke Windows App!');
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || 'Gagal mengirim ke App');
    }
  } catch (err) {
    isEngineOnline = false;
    engineStatus.className = 'engine-status offline';
    engineStatus.innerHTML = '<span class="dot"></span><span>App Belum Dibuka</span>';
    showToast('Buka Windows App (Start-GrabVideo.bat) dulu!', 3000);
  }
}

// Download directly in browser fallback
function downloadInBrowser(item) {
  const filename = getEffectiveFilename(item);
  if (chrome.downloads && chrome.downloads.download) {
    chrome.downloads.download({
      url: item.url,
      filename: filename,
      conflictAction: 'uniquify',
      saveAs: false
    }, (downloadId) => {
      if (chrome.runtime.lastError || !downloadId) {
        const a = document.createElement('a');
        a.href = item.url;
        a.download = filename;
        a.target = '_blank';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    });
  } else {
    const a = document.createElement('a');
    a.href = item.url;
    a.download = filename;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  showToast('Memulai unduhan di browser...');
}

// Batch download all
btnDownloadAll.addEventListener('click', async () => {
  if (!isEngineOnline) {
    showToast('Buka Windows App terlebih dahulu!');
    return;
  }

  let sent = 0;
  for (const item of mediaList) {
    try {
      await fetch(`${ENGINE_URL}/api/downloads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: item.url,
          filename: getEffectiveFilename(item),
          format: item.format ? item.format.toLowerCase() : null,
          resolution: item.selectedResolution || 'auto',
          pageTitle: item.pageTitle || (currentTab ? currentTab.title : ''),
          pageUrl: currentTab ? currentTab.url : ''
        })
      });
      sent++;
    } catch (e) {}
  }
  showToast(`✅ ${sent} video dikirim ke Windows App!`);
});

function isSocialVideoPageUrl(urlStr) {
  if (!urlStr) return false;
  try {
    const u = new URL(urlStr);
    const h = u.hostname.toLowerCase();
    const p = u.pathname.toLowerCase();
    if (h.includes('facebook.com') && (/^\/(?:reel\/|watch|share\/[vr]\/)/.test(p) || /\/videos\/\d+/i.test(p))) return true;
    if (h.includes('fb.watch')) return true;
    if (h.includes('instagram.com') && /^\/(?:reel|reels|p|tv)\//.test(p)) return true;
    if (h.includes('tiktok.com') && /\/(?:video|photo)\/\d+/.test(p)) return true;
    if ((h.includes('x.com') || h.includes('twitter.com')) && /\/status\/\d+/.test(p)) return true;
    if (h.includes('bilibili.tv') && /\/(?:play|video)\/\d+/.test(p)) return true;
    if (h.includes('youtube.com') && (p === '/watch' || p.startsWith('/shorts/'))) return true;
    if (h.includes('youtu.be') && p.length > 1) return true;
  } catch (e) {}
  return false;
}

function openStreamPlayer(streamUrl, title = '', referer = '') {
  const tabUrl = currentTab ? currentTab.url : '';
  const ref = referer || tabUrl;
  // If user clicked Stream on a sniffed DASH video-only CDN fragment (e.g. fbcdn.net) from a social video page, resolve the page URL so audio is included
  const isCdnFragment = /fbcdn\.net|bilivideo\.com|googlevideo\.com/i.test(streamUrl);
  const effectiveUrl = (isCdnFragment && isSocialVideoPageUrl(tabUrl)) ? tabUrl : streamUrl;

  const playerUrl = `${ENGINE_URL}/player.html?url=${encodeURIComponent(effectiveUrl)}&referer=${encodeURIComponent(ref)}&title=${encodeURIComponent(title || 'Streaming Video')}`;
  if (chrome.windows && chrome.windows.create) {
    chrome.windows.create({
      url: playerUrl,
      type: 'popup',
      width: 920,
      height: 580
    });
  } else {
    chrome.tabs.create({ url: playerUrl });
  }
}

// Open Dashboard
btnOpenDashboard.addEventListener('click', () => {
  chrome.tabs.create({ url: ENGINE_URL });
});

// Toast notification
function showToast(text, duration = 2500) {
  toastEl.textContent = text;
  toastEl.style.display = 'block';
  setTimeout(() => {
    toastEl.style.display = 'none';
  }, duration);
}

// Real-time update when background sniffer detects new media while popup is open
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'MEDIA_UPDATED' && currentTab && message.tabId === currentTab.id) {
    loadMedia();
  }
});

// Init
checkEngine().then(() => {
  loadMedia();
});
