// GrabVideo - Service Worker Background Sniffer
const tabMedia = new Map(); // tabId -> Array of media items

const storageReady = (async () => {
  try {
    if (chrome.storage && chrome.storage.session) {
      const data = await chrome.storage.session.get('tabMedia');
      if (data && data.tabMedia && typeof data.tabMedia === 'object') {
        for (const [k, v] of Object.entries(data.tabMedia)) {
          const id = parseInt(k, 10);
          if (!Number.isNaN(id) && Array.isArray(v)) {
            tabMedia.set(id, v);
          }
        }
      }
    }
  } catch (e) {}
})();

function persistTabMedia() {
  try {
    if (chrome.storage && chrome.storage.session) {
      chrome.storage.session.set({ tabMedia: Object.fromEntries(tabMedia) }).catch(() => {});
    }
  } catch (e) {}
}

function isYoutubeUrl(urlStr) {
  if (!urlStr) return false;
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return host.includes('youtube.com') || host.includes('youtu.be') || host.includes('googlevideo.com');
  } catch (e) {
    return false;
  }
}

function sanitizeTitleFilename(rawTitle, ext = 'mp4') {
  const clean = (rawTitle || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  if (!clean || clean.length < 2 || /^https?:\/\//i.test(clean) || clean.toLowerCase() === 'new tab') {
    return null;
  }
  const cleanExt = (ext || 'mp4').replace(/^\./, '').toLowerCase();
  const withoutTrailingExt = clean.replace(/\.(mp4|webm|mkv|m3u8|ts|mp3|m4a|aac|flv|avi|mov|ogg|wav)$/i, '').trim();
  return `${withoutTrailingExt || clean}.${cleanExt}`;
}

function getExtension(url) {
  const clean = url.split('?')[0].toLowerCase();
  const match = clean.match(/\.(mp4|webm|m3u8|ts|mp3|m4a|aac|flv|mkv|mov|ogg|wav)$/i);
  return match ? match[1].toLowerCase() : null;
}

function getHeader(headers, name) {
  if (!headers) return null;
  const target = name.toLowerCase();
  for (const h of headers) {
    if (h.name.toLowerCase() === target) {
      return h.value;
    }
  }
  return null;
}

// Sniff requests via chrome.webRequest
chrome.webRequest.onResponseStarted.addListener(
  (details) => {
    if (details.tabId <= 0) return;

    let url = details.url;
    if (url.startsWith('chrome') || url.includes('127.0.0.1:54321') || url.includes('localhost:54321')) {
      return;
    }

    // Strip byte-range chunk query params (e.g. Facebook fbcdn bytestart/byteend) so full file from byte 0 is captured
    try {
      const parsed = new URL(url);
      if (parsed.searchParams.has('bytestart') || parsed.searchParams.has('byteend')) {
        parsed.searchParams.delete('bytestart');
        parsed.searchParams.delete('byteend');
        url = parsed.toString();
      }
    } catch (e) {}

    const contentType = (getHeader(details.responseHeaders, 'content-type') || '').toLowerCase();
    const contentLength = parseInt(getHeader(details.responseHeaders, 'content-length') || '0', 10);
    const contentDisposition = getHeader(details.responseHeaders, 'content-disposition') || '';

    let ext = getExtension(url);
    const isVideoMime = contentType.includes('video/') ||
      contentType.includes('application/vnd.apple.mpegurl') ||
      contentType.includes('application/x-mpegurl') ||
      contentType.includes('application/dash+xml');
    const isAudioMime = contentType.includes('audio/');
    const isMediaRequest = details.type === 'media';
    const isLargeOctetStream = (contentType.includes('application/octet-stream') || contentType.includes('binary/octet-stream')) &&
      contentLength >= 512 * 1024;
    const isM3u8LikeUrl = /m3u8|\/master\.txt|\/playlist\.txt/i.test(url);

    if (isVideoMime || isM3u8LikeUrl) {
      if (!ext) {
        if (contentType.includes('mp4')) ext = 'mp4';
        else if (contentType.includes('webm')) ext = 'webm';
        else if (contentType.includes('mpegurl') || isM3u8LikeUrl) ext = 'm3u8';
        else ext = 'mp4';
      }
    } else if (isAudioMime) {
      if (!ext) {
        if (contentType.includes('mpeg') || contentType.includes('mp3')) ext = 'mp3';
        else if (contentType.includes('mp4') || contentType.includes('m4a')) ext = 'm4a';
        else ext = 'mp3';
      }
    } else if (isMediaRequest || isLargeOctetStream) {
      if (!ext) ext = 'mp4';
    }

    if (!ext && !isVideoMime && !isAudioMime && !isMediaRequest && !isLargeOctetStream && !isM3u8LikeUrl) {
      return;
    }

    // Filter tiny snippet unless m3u8
    if (contentLength > 0 && contentLength < 50 * 1024 && ext !== 'm3u8') {
      return;
    }

    let fallbackFilename = '';
    if (contentDisposition) {
      const match = contentDisposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
      if (match) fallbackFilename = decodeURIComponent(match[1]);
    }
    if (!fallbackFilename) {
      try {
        const u = new URL(url);
        const base = u.pathname.split('/').pop();
        if (base && base.length > 2) {
          fallbackFilename = decodeURIComponent(base);
        }
      } catch (e) {}
    }
    if (!fallbackFilename) {
      fallbackFilename = `media_${Date.now()}.${ext || 'mp4'}`;
    }

    const mediaExt = (ext || 'mp4').toLowerCase();
    chrome.tabs.get(details.tabId, (tab) => {
      if (chrome.runtime.lastError) return;
      const usePageTitle = tab && !isYoutubeUrl(tab.url) && !isYoutubeUrl(url);
      const titleFilename = usePageTitle ? sanitizeTitleFilename(tab.title, mediaExt) : null;

      addMediaItem(details.tabId, {
        url,
        filename: titleFilename || fallbackFilename,
        pageTitle: (tab && tab.title) || '',
        format: mediaExt.toUpperCase(),
        size: contentLength,
        contentType,
        referer: details.initiator || details.documentUrl || (tab && tab.url) || '',
        source: 'network',
        timestamp: Date.now()
      });
    });
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

function getTwimgVideoKey(urlStr) {
  if (!urlStr || !urlStr.includes('video.twimg.com')) return null;
  const m = urlStr.match(/\/((?:amplify_video|ext_tw_video)\/\d+)\//i);
  return m ? m[1] : null;
}

function isTwimgSubPlaylist(urlStr) {
  if (!urlStr || !urlStr.includes('video.twimg.com')) return false;
  return /\/pl\/(?:mp4a|avc1|hevc|vp9)\//i.test(urlStr);
}

function addMediaItem(tabId, item) {
  let list = tabMedia.get(tabId);
  if (!list) {
    list = [];
    tabMedia.set(tabId, list);
  }

  // On X/Twitter, skip audio-only (mp4a) & video-only (avc1) sub-playlists when the Master Playlist for the same video is present
  if (isTwimgSubPlaylist(item.url)) {
    const key = getTwimgVideoKey(item.url);
    const master = key && list.find(m => getTwimgVideoKey(m.url) === key && !isTwimgSubPlaylist(m.url));
    if (master) {
      master.timestamp = Date.now();
      persistTabMedia();
      return;
    }
    item.isSubPlaylist = true;
    item.isAudioOnly = /\/pl\/mp4a\//i.test(item.url);
  } else {
    // If Master Playlist arrives after a sub-playlist, replace the sub-playlists for the same video
    const key = getTwimgVideoKey(item.url);
    if (key) {
      list = list.filter(m => !(getTwimgVideoKey(m.url) === key && isTwimgSubPlaylist(m.url)));
      tabMedia.set(tabId, list);
    }
  }

  // If item is a platform item (YouTube, Bilibili, TikTok), put at top
  if (item.isPlatform || item.isYoutube) {
    list = list.filter(m => !m.isPlatform && !m.isYoutube);
    list.unshift(item);
    tabMedia.set(tabId, list);
    persistTabMedia();
    updateBadge(tabId);
    return;
  }

  // Avoid duplicates (refresh timestamp so most recently played/buffered stream is prioritized)
  const existing = list.find(m => m.url === item.url);
  if (existing) {
    if (item.size && !existing.size) existing.size = item.size;
    existing.timestamp = Date.now();
    persistTabMedia();
    return;
  }

  list.push(item);
  persistTabMedia();
  updateBadge(tabId);
  chrome.runtime.sendMessage({ type: 'MEDIA_UPDATED', tabId }).catch(() => {});
}

function updateBadge(tabId) {
  const list = tabMedia.get(tabId) || [];
  const count = list.length;
  if (count > 0) {
    chrome.action.setBadgeText({ tabId, text: count.toString() });
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#ef4444' }); // YouTube-friendly red/blue
  } else {
    chrome.action.setBadgeText({ tabId, text: '' });
  }
}

// Clear or update tab media on navigation
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading') {
    tabMedia.delete(tabId);
    persistTabMedia();
    updateBadge(tabId);
  } else if (changeInfo.title && tab && !isYoutubeUrl(tab.url)) {
    const list = tabMedia.get(tabId);
    if (list) {
      for (const item of list) {
        if (!item.isYoutube) {
          const ext = (item.format || 'mp4').toLowerCase();
          const newName = sanitizeTitleFilename(changeInfo.title, ext);
          if (newName) {
            item.filename = newName;
            item.pageTitle = changeInfo.title;
          }
        }
      }
      persistTabMedia();
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabMedia.delete(tabId);
  persistTabMedia();
});

// Messages from content script or popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if ((message.type === 'YOUTUBE_MEDIA_FOUND' || message.type === 'PLATFORM_MEDIA_FOUND') && sender.tab) {
    const tabId = sender.tab.id;
    addMediaItem(tabId, message.item);
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'DOM_MEDIA_FOUND' && sender.tab) {
    const tabId = sender.tab.id;
    const usePageTitle = !isYoutubeUrl(sender.tab.url);
    for (const item of message.items) {
      const fmt = (item.format || 'mp4').toLowerCase();
      const titleFilename = usePageTitle ? sanitizeTitleFilename(sender.tab.title, fmt) : null;
      addMediaItem(tabId, {
        url: item.url,
        filename: titleFilename || item.filename || `video_${Date.now()}.${fmt}`,
        format: fmt.toUpperCase(),
        size: 0,
        contentType: '',
        source: 'dom',
        pageTitle: sender.tab.title || '',
        timestamp: Date.now()
      });
    }
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'GET_MEDIA_FOR_TAB') {
    storageReady.then(() => {
      const list = tabMedia.get(message.tabId) || [];
      sendResponse({ items: list });
    });
    return true;
  }

  if (message.type === 'CLEAR_TAB_MEDIA') {
    tabMedia.delete(message.tabId);
    persistTabMedia();
    updateBadge(message.tabId);
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'TRIGGER_INLINE_DOWNLOAD' && sender.tab) {
    const tabId = sender.tab.id;
    let targetItem = message.item || {};

    const isYoutube = isYoutubeUrl(sender.tab.url) || isYoutubeUrl(targetItem.url);

    // If video was blob: on generic site, pick most recently sniffed network stream (prefer Master M3U8 over sub-playlists)
    if (!targetItem.url) {
      const list = tabMedia.get(tabId) || [];
      if (list.length > 0) {
        const sortedByRecent = list.slice().sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        const best = sortedByRecent.find(m => m.format === 'M3U8' && !m.isSubPlaylist && !isTwimgSubPlaylist(m.url)) ||
                     sortedByRecent.find(m => m.format === 'M3U8' && !m.isAudioOnly) ||
                     sortedByRecent.find(m => m.format === 'M3U8') ||
                     sortedByRecent.find(m => (m.size || 0) > 0) ||
                     sortedByRecent[0];
        if (best) {
          const fmt = (targetItem.format || best.format || 'mp4').toLowerCase();
          const titleFilename = !isYoutube ? sanitizeTitleFilename(sender.tab.title, fmt === 'm3u8' ? 'mp4' : fmt) : null;
          targetItem = {
            url: best.url,
            filename: titleFilename || targetItem.filename || best.filename,
            format: fmt,
            resolution: targetItem.resolution || 'auto',
            pageTitle: sender.tab.title || targetItem.pageTitle || best.filename,
            referer: best.referer || sender.url || sender.tab.url || ''
          };
        }
      }
    } else if (!isYoutube) {
      const fmt = (targetItem.format || getExtension(targetItem.url) || 'mp4').toLowerCase();
      const titleFilename = sanitizeTitleFilename(sender.tab.title, fmt === 'm3u8' ? 'mp4' : fmt);
      if (titleFilename) {
        targetItem.filename = titleFilename;
      }
    }

    if (!targetItem.url) {
      sendResponse({ ok: false, error: 'Putar video sebentar agar stream terdeteksi.' });
      return true;
    }

    const isIframe = sender.frameId && sender.frameId > 0;
    const resolvedPageTitle = (isIframe ? sender.tab.title : (targetItem.pageTitle || sender.tab.title)) || '';

    fetch('http://127.0.0.1:54321/api/downloads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: targetItem.url,
        filename: targetItem.filename || `${sender.tab.title || 'video'}.mp4`,
        format: targetItem.format || null,
        resolution: targetItem.resolution || 'auto',
        pageTitle: resolvedPageTitle,
        pageUrl: sender.tab.url || '',
        headers: {
          'Referer': targetItem.referer || sender.url || sender.tab.url || '',
          'User-Agent': navigator.userAgent
        }
      })
    })
      .then(async (res) => {
        if (res.ok) {
          sendResponse({ ok: true });
        } else {
          const data = await res.json().catch(() => ({}));
          sendResponse({ ok: false, error: data.error || 'Gagal mengirim ke App' });
        }
      })
      .catch(() => {
        sendResponse({ ok: false, error: 'Buka aplikasi GrabVideo Windows dulu!' });
      });

    return true; // keep message channel open for async fetch
  }
});
