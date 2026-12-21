const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { exec, spawn } = require('child_process');
const storage = require('./storage');
const DownloadManager = require('./downloader');
const logger = require('./logger');

// Global Crash Guards
process.on('uncaughtException', (err) => {
  logger.error('CRASH GUARD', 'Uncaught Exception: ' + (err.message || err), err.stack);
});

process.on('unhandledRejection', (reason) => {
  logger.error('CRASH GUARD', 'Unhandled Rejection', String(reason));
});

const PORT = 54321;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DOWNLOADS_DIR = path.join(__dirname, 'downloads');

const downloader = new DownloadManager({ downloadDir: DOWNLOADS_DIR });

// List of SSE connected clients
const sseClients = new Set();

function broadcastEvent(type, data) {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch (e) {
      sseClients.delete(client);
    }
  }
}

downloader.setCallbacks({
  onProgress: (item) => {
    storage.update(item.id, {
      downloadedBytes: item.downloadedBytes,
      totalBytes: item.totalBytes,
      speed: item.speed,
      eta: item.eta,
      downloadedSegments: item.downloadedSegments,
      totalSegments: item.totalSegments,
      phase: item.phase || 'downloading',
      buildupPercent: item.buildupPercent || 0,
      buildupLabel: item.buildupLabel || ''
    });
    broadcastEvent('progress', item);
  },
  onStatus: (item) => {
    storage.update(item.id, {
      status: item.status,
      filename: item.filename,
      format: item.format,
      speed: item.speed,
      eta: item.eta,
      error: item.error,
      filePath: item.filePath,
      totalBytes: item.totalBytes,
      downloadedBytes: item.downloadedBytes,
      phase: item.phase || item.status,
      buildupPercent: item.buildupPercent || 0,
      buildupLabel: item.buildupLabel || ''
    });
    broadcastEvent('status', item);
  }
});

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Private-Network': 'true'
  });
  res.end(JSON.stringify(data));
}

function serveStatic(req, res, pathname) {
  let safePath = pathname === '/' ? '/index.html' : pathname;
  let fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    fullPath = path.join(PUBLIC_DIR, 'index.html');
  }

  const ext = path.extname(fullPath).toLowerCase();
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
  };

  const contentType = mimeTypes[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*'
  });
  fs.createReadStream(fullPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;

  // Handle CORS pre-flight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Private-Network': 'true',
      'Access-Control-Max-Age': '86400'
    });
    return res.end();
  }

  // SSE Stream
  if (req.method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    res.write('\n');
    sseClients.add(res);

    res.on('error', () => {
      sseClients.delete(res);
    });

    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // API: Health / Ping
  if (req.method === 'GET' && pathname === '/api/status') {
    return sendJson(res, 200, {
      online: true,
      version: '1.0.0',
      activeDownloads: downloader.activeJobs.size,
      downloadDir: DOWNLOADS_DIR
    });
  }

  // API: Open downloads directory
  if (req.method === 'POST' && pathname === '/api/downloads/dir/open-folder') {
    exec(`explorer.exe "${DOWNLOADS_DIR}"`);
    return sendJson(res, 200, { success: true });
  }

  // API: Inspect available video resolutions for URL
  if (req.method === 'GET' && pathname === '/api/formats') {
    const targetUrl = (reqUrl.searchParams.get('url') || '').trim();
    if (!targetUrl) {
      return sendJson(res, 400, { error: 'Parameter url diperlukan.' });
    }
    const resolutions = await downloader.getAvailableResolutions(targetUrl);
    return sendJson(res, 200, { url: targetUrl, resolutions });
  }

  // API: Get all downloads
  if (req.method === 'GET' && pathname === '/api/downloads') {
    return sendJson(res, 200, storage.getAll());
  }

  // API: Create new download
  if (req.method === 'POST' && pathname === '/api/downloads') {
    const body = await parseBody(req);
    const url = (body.url || '').trim();

    if (!url) {
      return sendJson(res, 400, { error: 'URL video diperlukan.' });
    }

    let detectedFormat = downloader.detectExtension(url);
    if (body.format) {
      detectedFormat = body.format.toLowerCase();
    }

    const targetExt = detectedFormat === 'm3u8' ? 'mp4' : detectedFormat;
    const isYoutube = downloader.isYoutubeUrl(url) || downloader.isYoutubeUrl(body.pageUrl);
    const rawPageTitle = typeof body.pageTitle === 'string' ? body.pageTitle.trim() : '';
    const isValidPageTitle = Boolean(
      rawPageTitle &&
      rawPageTitle.length >= 2 &&
      !/^https?:\/\//i.test(rawPageTitle) &&
      rawPageTitle.toLowerCase() !== 'new tab'
    );

    let sourceHost = '';
    try {
      sourceHost = (body.sourceHost || new URL(url).hostname || '').replace(/^www\./i, '').toLowerCase();
    } catch (e) { }

    const reqRes = typeof body.resolution === 'string' && body.resolution.trim() ? body.resolution.trim() : 'auto';
    const resLabel = reqRes !== 'auto' ? (/^\d+$/.test(reqRes) ? `${reqRes}p` : reqRes) : '';
    const shortHost = sourceHost ? sourceHost.split('.')[0] : '';
    const computedTag = (typeof body.tagName === 'string' && body.tagName.trim())
      ? downloader.sanitizeFilename(body.tagName.trim())
      : [resLabel, shortHost].filter(Boolean).join(' - ');

    let cleanFilename = '';
    if (!isYoutube && isValidPageTitle) {
      const strippedTitle = downloader.sanitizeFilename(rawPageTitle)
        .replace(/\.(mp4|webm|mkv|m3u8|ts|mp3|m4a|aac|flv|avi|mov|ogg|wav)$/i, '')
        .slice(0, 100)
        .trim();
      if (strippedTitle.length >= 2) {
        const tagPart = computedTag ? ` [${computedTag}]` : '';
        cleanFilename = `${strippedTitle}${tagPart}.${targetExt}`;
      }
    }

    if (!cleanFilename && body.filename) {
      cleanFilename = downloader.sanitizeFilename(body.filename);
    }
    if (!cleanFilename) {
      try {
        const u = new URL(url);
        const base = path.basename(u.pathname);
        if (base && base.length > 2) {
          cleanFilename = downloader.sanitizeFilename(base);
        }
      } catch (e) { }
    }

    if (!cleanFilename || cleanFilename.length < 3) {
      cleanFilename = `video_${Date.now()}.${targetExt}`;
    }

    if (!/\.(mp4|webm|mkv|m3u8|ts|mp3|m4a|aac|flv|avi|mov|ogg|wav)$/i.test(cleanFilename)) {
      cleanFilename += `.${targetExt}`;
    }

    const extPart = path.extname(cleanFilename);
    const basePart = cleanFilename.slice(0, cleanFilename.length - extPart.length);
    const activeNames = new Set(
      storage.getAll()
        .filter(d => d.status !== 'error' && d.status !== 'cancelled')
        .map(d => d.filename)
    );
    let uniqueFilename = cleanFilename;
    let suffix = 2;
    while (fs.existsSync(path.join(DOWNLOADS_DIR, uniqueFilename)) || activeNames.has(uniqueFilename)) {
      uniqueFilename = `${basePart} (${suffix})${extPart}`;
      suffix++;
    }
    cleanFilename = uniqueFilename;

    const item = {
      id: crypto.randomUUID(),
      url,
      filename: cleanFilename,
      tagName: computedTag,
      sourceHost,
      format: detectedFormat,
      resolution: reqRes,
      pageTitle: isValidPageTitle ? rawPageTitle : cleanFilename,
      hasPageTitle: isValidPageTitle,
      pageUrl: body.pageUrl || '',
      headers: body.headers || {},
      status: 'queued',
      downloadedBytes: 0,
      totalBytes: 0,
      speed: 0,
      eta: null,
      filePath: path.join(DOWNLOADS_DIR, cleanFilename),
      createdAt: new Date().toISOString()
    };

    storage.add(item);
    broadcastEvent('added', item);

    // Auto-start download
    downloader.start(item);

    return sendJson(res, 201, item);
  }

  // API: Actions on download item (/api/downloads/:id/:action)
  const actionMatch = pathname.match(/^\/api\/downloads\/([^/]+)\/(start|pause|cancel|open-file|open-folder)$/);
  if (actionMatch && req.method === 'POST') {
    const [, id, action] = actionMatch;
    const item = storage.getById(id);

    if (!item) {
      return sendJson(res, 404, { error: 'Download tidak ditemukan.' });
    }

    if (action === 'start') {
      downloader.start(item);
      return sendJson(res, 200, { success: true, item });
    }

    if (action === 'pause') {
      downloader.pause(item);
      return sendJson(res, 200, { success: true, item });
    }

    if (action === 'cancel') {
      downloader.cancel(item);
      return sendJson(res, 200, { success: true, item });
    }

    if (action === 'open-file') {
      if (item.filePath && fs.existsSync(item.filePath)) {
        exec(`start "" "${item.filePath}"`);
        return sendJson(res, 200, { success: true });
      } else {
        return sendJson(res, 404, { error: 'File tidak ditemukan di disk.' });
      }
    }

    if (action === 'open-folder') {
      if (item.filePath && fs.existsSync(item.filePath)) {
        exec(`explorer.exe /select,"${item.filePath}"`);
        return sendJson(res, 200, { success: true });
      } else {
        exec(`explorer.exe "${DOWNLOADS_DIR}"`);
        return sendJson(res, 200, { success: true });
      }
    }
  }

  // API: Bulk delete downloads
  if (req.method === 'POST' && pathname === '/api/downloads/bulk-delete') {
    const body = await parseBody(req);
    const ids = Array.isArray(body.ids) ? body.ids : [];
    const deletePhysicalFile = Boolean(body.deleteFile);

    if (ids.length === 0) {
      return sendJson(res, 400, { error: 'Daftar ID yang akan dihapus kosong.' });
    }

    const existingItems = ids.map(id => storage.getById(id)).filter(Boolean);
    for (const item of existingItems) {
      downloader.delete(item, deletePhysicalFile);
    }

    const removed = storage.removeMany(existingItems.map(i => i.id));
    const removedIds = removed.map(i => i.id);
    broadcastEvent('bulk-removed', { ids: removedIds, deleteFile: deletePhysicalFile });

    return sendJson(res, 200, { success: true, deletedCount: removedIds.length, ids: removedIds });
  }

  // API: Stream video file with HTTP Range support for Player Popup
  const streamMatch = pathname.match(/^\/api\/downloads\/([^/]+)\/stream$/);
  if (streamMatch && req.method === 'GET') {
    const item = storage.getById(streamMatch[1]);
    if (!item || !item.filePath || !fs.existsSync(item.filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('File video tidak ditemukan.');
    }

    const filePath = item.filePath;
    const stat = fs.statSync(filePath);
    const fileSize = stat.size;
    const ext = path.extname(filePath).toLowerCase();
    const mediaMimeMap = {
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mkv': 'video/x-matroska',
      '.mov': 'video/quicktime',
      '.ts': 'video/mp2t',
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.ogg': 'audio/ogg',
      '.wav': 'audio/wav'
    };
    const contentType = mediaMimeMap[ext] || 'video/mp4';
    const range = req.headers.range;

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      if (isNaN(start) || start >= fileSize || end >= fileSize || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
        return res.end();
      }
      const chunkSize = (end - start) + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*'
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Accept-Ranges': 'bytes',
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*'
      });
      fs.createReadStream(filePath).pipe(res);
    }
    return;
  }

  // API: Inspect embedded & sidecar subtitles (auto-detect Indonesian default)
  const subsListMatch = pathname.match(/^\/api\/downloads\/([^/]+)\/subtitles$/);
  if (subsListMatch && req.method === 'GET') {
    const item = storage.getById(subsListMatch[1]);
    if (!item || !item.filePath || !fs.existsSync(item.filePath)) {
      return sendJson(res, 404, { error: 'File tidak ditemukan.', tracks: [] });
    }

    const tracks = await collectSubtitleTracks(item.filePath);
    const indoTrack = tracks.find(t => t.isIndonesian);
    return sendJson(res, 200, {
      tracks,
      defaultTrackKey: indoTrack ? indoTrack.key : (tracks[0] ? tracks[0].key : null)
    });
  }

  // API: Serve subtitle track as WebVTT
  const subVttMatch = pathname.match(/^\/api\/downloads\/([^/]+)\/subtitles\/([^/]+)\.vtt$/);
  if (subVttMatch && req.method === 'GET') {
    const item = storage.getById(subVttMatch[1]);
    const trackKey = decodeURIComponent(subVttMatch[2]);
    if (!item || !item.filePath || !fs.existsSync(item.filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }

    const tracks = await collectSubtitleTracks(item.filePath);
    const track = tracks.find(t => t.key === trackKey);
    if (!track) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Subtitle track not found');
    }

    res.writeHead(200, {
      'Content-Type': 'text/vtt; charset=utf-8',
      'Access-Control-Allow-Origin': '*'
    });

    if (track.type === 'sidecar' && track.ext === '.vtt') {
      return fs.createReadStream(track.sidecarPath).pipe(res);
    }

    const ffmpegPath = path.join(__dirname, 'bin', 'ffmpeg.exe');
    if (!fs.existsSync(ffmpegPath)) {
      return res.end('WEBVTT\n\n');
    }

    const ffArgs = track.type === 'sidecar'
      ? ['-y', '-i', track.sidecarPath, '-f', 'webvtt', 'pipe:1']
      : ['-y', '-i', item.filePath, '-map', `0:s:${track.streamOrder}`, '-f', 'webvtt', 'pipe:1'];

    const proc = spawn(ffmpegPath, ffArgs, { windowsHide: true });
    proc.stdout.pipe(res);
    proc.on('error', () => {
      if (!res.writableEnded) res.end('WEBVTT\n\n');
    });
    return;
  }

  // API: Delete download
  const deleteMatch = pathname.match(/^\/api\/downloads\/([^/]+)$/);
  if (deleteMatch && req.method === 'DELETE') {
    const id = deleteMatch[1];
    const deletePhysicalFile = reqUrl.searchParams.get('deleteFile') === 'true';
    const item = storage.getById(id);

    if (item) {
      downloader.delete(item, deletePhysicalFile);
      storage.remove(id);
      broadcastEvent('removed', { id, deletePhysicalFile });
      return sendJson(res, 200, { success: true, id });
    } else {
      return sendJson(res, 404, { error: 'Download tidak ditemukan.' });
    }
  }

  // Serve static UI assets
  if (req.method === 'GET') {
    return serveStatic(req, res, pathname);
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

function isIndonesianSub(lang = '', title = '') {
  const l = String(lang).toLowerCase().trim();
  const t = String(title).toLowerCase().trim();
  return l === 'id' || l === 'ind' || l === 'in' || l.includes('indonesian') ||
    t.includes('indonesia') || t.includes('indo') || t.includes('bahasa');
}

async function collectSubtitleTracks(videoPath) {
  const tracks = [];
  const ffprobePath = path.join(__dirname, 'bin', 'ffprobe.exe');

  // 1. Probe embedded subtitle streams via ffprobe
  if (fs.existsSync(ffprobePath)) {
    const embedded = await new Promise((resolve) => {
      const proc = spawn(ffprobePath, [
        '-v', 'quiet',
        '-print_format', 'json',
        '-show_streams',
        '-select_streams', 's',
        videoPath
      ], { windowsHide: true });

      let out = '';
      const timer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch (e) {}
        resolve([]);
      }, 6000);

      proc.stdout.on('data', d => { out += d.toString(); });
      proc.on('close', () => {
        clearTimeout(timer);
        try {
          const parsed = JSON.parse(out);
          resolve(Array.isArray(parsed.streams) ? parsed.streams : []);
        } catch (e) {
          resolve([]);
        }
      });
      proc.on('error', () => { clearTimeout(timer); resolve([]); });
    });

    embedded.forEach((s, idx) => {
      const tags = s.tags || {};
      const lang = tags.language || 'und';
      const title = tags.title || '';
      const indo = isIndonesianSub(lang, title);
      tracks.push({
        key: `emb_${idx}`,
        type: 'embedded',
        streamOrder: idx,
        lang: indo ? 'id' : lang,
        label: title || (indo ? 'Indonesia (Embedded)' : `Track #${idx + 1} (${lang.toUpperCase()})`),
        isIndonesian: indo
      });
    });
  }

  // 2. Scan sidecar .srt / .vtt files in same directory
  try {
    const dir = path.dirname(videoPath);
    const baseName = path.basename(videoPath, path.extname(videoPath)).toLowerCase();
    const files = fs.readdirSync(dir);
    let sidecarIdx = 0;
    for (const f of files) {
      const ext = path.extname(f).toLowerCase();
      if (ext !== '.srt' && ext !== '.vtt') continue;
      const fLower = f.toLowerCase();
      if (fLower.startsWith(baseName)) {
        const indo = isIndonesianSub(fLower, fLower);
        tracks.push({
          key: `side_${sidecarIdx++}`,
          type: 'sidecar',
          ext,
          sidecarPath: path.join(dir, f),
          lang: indo ? 'id' : 'und',
          label: indo ? `Indonesia (${f})` : f,
          isIndonesian: indo
        });
      }
    }
  } catch (e) {}

  return tracks;
}

server.listen(PORT, '127.0.0.1', () => {
  console.log('==================================================================');
  logger.ok('ENGINE', `GrabVideo Engine AKTIF pada http://127.0.0.1:${PORT}`);
  logger.info('FOLDER', `Direktori Unduhan: ${DOWNLOADS_DIR}`);
  logger.info('LOG', `File log tersimpan di: ${path.join(__dirname, 'engine.log')}`);
  console.log('==================================================================');
  console.log('Jendela ini menampilkan log live untuk analisis unduhan video.');
  console.log('');
});
