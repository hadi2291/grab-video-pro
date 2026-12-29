// GrabVideo Desktop Web Application Controller
let downloads = [];
let currentFilter = 'all';
let searchQuery = '';
let selectedIds = new Set();
let deleteTargetIds = [];

// DOM Elements
const downloadList = document.getElementById('downloadList');
const emptyState = document.getElementById('emptyState');
const statTotal = document.getElementById('statTotal');
const statActive = document.getElementById('statActive');
const statCompleted = document.getElementById('statCompleted');
const statSpeed = document.getElementById('statSpeed');
const searchInput = document.getElementById('searchInput');
const filterButtons = document.querySelectorAll('.filter-btn');

// Modals
const addModal = document.getElementById('addModal');
const btnShowAddModal = document.getElementById('btnShowAddModal');
const btnCloseAddModal = document.getElementById('btnCloseAddModal');
const btnCancelAdd = document.getElementById('btnCancelAdd');
const addDownloadForm = document.getElementById('addDownloadForm');
const btnOpenFolder = document.getElementById('btnOpenFolder');

const deleteModal = document.getElementById('deleteModal');
const btnCloseDeleteModal = document.getElementById('btnCloseDeleteModal');
const btnCancelDelete = document.getElementById('btnCancelDelete');
const btnConfirmDelete = document.getElementById('btnConfirmDelete');
const deleteModalTitle = document.getElementById('deleteModalTitle');
const deleteModalDesc = document.getElementById('deleteModalDesc');
const deleteItemTitle = document.getElementById('deleteItemTitle');
const checkDeletePhysicalFile = document.getElementById('checkDeletePhysicalFile');
const selectionBar = document.getElementById('selectionBar');
const checkSelectAll = document.getElementById('checkSelectAll');
const selectedCounter = document.getElementById('selectedCounter');
const btnBulkDelete = document.getElementById('btnBulkDelete');
const btnBulkDeleteText = document.getElementById('btnBulkDeleteText');

// Format Helpers
function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function formatSpeed(bytesPerSec) {
  if (!bytesPerSec || bytesPerSec === 0) return '0 KB/s';
  const k = 1024;
  if (bytesPerSec < k) return bytesPerSec + ' B/s';
  if (bytesPerSec < k * k) return (bytesPerSec / k).toFixed(1) + ' KB/s';
  return (bytesPerSec / (k * k)).toFixed(2) + ' MB/s';
}

function formatEta(seconds) {
  if (!seconds || seconds <= 0 || !isFinite(seconds)) return '--:--';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hrs > 0) {
    return `${hrs}j ${mins}m`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatStatusText(status) {
  const map = {
    queued: 'Antre',
    downloading: 'Mengunduh',
    paused: 'Dijeda',
    completed: 'Selesai',
    cancelled: 'Dibatalkan',
    error: 'Gagal'
  };
  return map[status] || status;
}

// Fetch Initial Data
async function loadDownloads() {
  try {
    const res = await fetch('/api/downloads');
    if (res.ok) {
      downloads = await res.json();
      render();
    }
  } catch (err) {
    console.error('Failed to load downloads:', err);
    showToast('Gagal memuat daftar unduhan', 'error');
  }
}

// Setup Real-time SSE Connection
function setupSSE() {
  const es = new EventSource('/api/events');

  es.addEventListener('progress', (e) => {
    const data = JSON.parse(e.data);
    const index = downloads.findIndex(d => d.id === data.id);
    if (index !== -1) {
      Object.assign(downloads[index], data);
      updateItemProgress(downloads[index]);
      updateStats();
    }
  });

  es.addEventListener('status', (e) => {
    const data = JSON.parse(e.data);
    const index = downloads.findIndex(d => d.id === data.id);
    if (index !== -1) {
      Object.assign(downloads[index], data);
      render();
    } else {
      downloads.unshift(data);
      render();
    }
  });

  es.addEventListener('added', (e) => {
    const data = JSON.parse(e.data);
    if (!downloads.find(d => d.id === data.id)) {
      downloads.unshift(data);
      render();
      showToast(`Mulai mengunduh: ${data.filename}`, 'info');
    }
  });

  es.addEventListener('removed', (e) => {
    const { id } = JSON.parse(e.data);
    selectedIds.delete(id);
    downloads = downloads.filter(d => d.id !== id);
    render();
  });

  es.addEventListener('bulk-removed', (e) => {
    const { ids } = JSON.parse(e.data);
    const idSet = new Set(ids || []);
    for (const id of idSet) {
      selectedIds.delete(id);
    }
    downloads = downloads.filter(d => !idSet.has(d.id));
    render();
  });

  es.onerror = () => {
    document.getElementById('connectionBadge').style.display = 'none';
  };
}

// Update single item DOM without full re-render for smooth 60fps progress
function updateItemProgress(item) {
  const card = document.querySelector(`[data-id="${item.id}"]`);
  if (!card) return;

  const isM3U8 = item.format === 'm3u8';
  let percentage = 0;

  if (item.totalBytes > 0) {
    percentage = Math.min(100, Math.round((item.downloadedBytes / item.totalBytes) * 100));
  } else if (item.status === 'completed') {
    percentage = 100;
  }

  const isBuildup = item.status === 'downloading' && item.phase === 'buildup';
  const buildupPct = Math.min(100, Math.max(0, Math.round(item.buildupPercent || 0)));

  const fill = card.querySelector('.progress-fill');
  if (fill) {
    if (isBuildup) {
      fill.style.width = buildupPct + '%';
      fill.classList.add('buildup');
    } else {
      fill.style.width = percentage + '%';
      fill.classList.remove('buildup');
    }
  }

  const pctText = card.querySelector('.metric-percentage');
  if (pctText) {
    pctText.innerHTML = isBuildup
      ? `<strong>Buildup ${buildupPct}%</strong>`
      : `<strong>${percentage}%</strong>`;
  }

  let buildupEl = card.querySelector('.metric-buildup');
  if (isBuildup) {
    if (!buildupEl) {
      const metricsInfo = card.querySelector('.metrics-info');
      if (metricsInfo) {
        buildupEl = document.createElement('span');
        buildupEl.className = 'metric-item metric-buildup';
        metricsInfo.appendChild(buildupEl);
      }
    }
    if (buildupEl) {
      buildupEl.textContent = item.buildupLabel || `Buildup ${buildupPct}%`;
    }
  } else if (buildupEl) {
    buildupEl.remove();
  }

  const sizeText = card.querySelector('.metric-size');
  if (sizeText) {
    if (isM3U8) {
      sizeText.textContent = `${item.downloadedSegments || 0} / ${item.totalSegments || '?'} segmen`;
    } else {
      sizeText.textContent = `${formatBytes(item.downloadedBytes)} / ${formatBytes(item.totalBytes)}`;
    }
  }

  const speedText = card.querySelector('.metric-speed');
  if (speedText) {
    speedText.textContent = formatSpeed(item.speed);
  }

  const etaText = card.querySelector('.metric-eta');
  if (etaText) {
    etaText.textContent = `Sisa: ${formatEta(item.eta)}`;
  }
}

// Render Stats Cards
function updateStats() {
  statTotal.textContent = downloads.length;
  statActive.textContent = downloads.filter(d => d.status === 'downloading').length;
  statCompleted.textContent = downloads.filter(d => d.status === 'completed').length;

  const totalSpeedBytes = downloads
    .filter(d => d.status === 'downloading')
    .reduce((sum, d) => sum + (d.speed || 0), 0);
  statSpeed.textContent = formatSpeed(totalSpeedBytes);
}

function getFilteredDownloads() {
  return downloads.filter(item => {
    if (currentFilter === 'downloading' && item.status !== 'downloading') return false;
    if (currentFilter === 'paused' && item.status !== 'paused') return false;
    if (currentFilter === 'completed' && item.status !== 'completed') return false;
    if (currentFilter === 'cancelled' && item.status !== 'cancelled' && item.status !== 'error') return false;

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const matchName = (item.filename || '').toLowerCase().includes(q);
      const matchUrl = (item.url || '').toLowerCase().includes(q);
      const matchTitle = (item.pageTitle || '').toLowerCase().includes(q);
      if (!matchName && !matchUrl && !matchTitle) return false;
    }

    return true;
  });
}

function updateSelectionBar() {
  const validIds = new Set(downloads.map(d => d.id));
  for (const id of Array.from(selectedIds)) {
    if (!validIds.has(id)) selectedIds.delete(id);
  }

  const filtered = getFilteredDownloads();
  selectionBar.style.display = filtered.length > 0 ? 'flex' : 'none';

  const visibleSelectedCount = filtered.filter(d => selectedIds.has(d.id)).length;
  checkSelectAll.checked = filtered.length > 0 && visibleSelectedCount === filtered.length;
  checkSelectAll.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < filtered.length;

  selectedCounter.textContent = `(${selectedIds.size} dipilih)`;
  btnBulkDelete.disabled = selectedIds.size === 0;
  btnBulkDeleteText.textContent = selectedIds.size > 0
    ? `Hapus Terpilih (${selectedIds.size})`
    : 'Hapus Terpilih';
}

// Render Main Download List
function render() {
  updateStats();

  const filtered = getFilteredDownloads();
  updateSelectionBar();

  if (filtered.length === 0) {
    emptyState.style.display = 'flex';
    const existing = downloadList.querySelectorAll('.download-card');
    existing.forEach(c => c.remove());
    return;
  }

  emptyState.style.display = 'none';

  const existingCards = downloadList.querySelectorAll('.download-card');
  existingCards.forEach(c => c.remove());

  filtered.forEach(item => {
    const card = createCardElement(item);
    downloadList.appendChild(card);
  });
}

function createCardElement(item) {
  const isM3U8 = item.format === 'm3u8';
  let percentage = 0;

  if (item.totalBytes > 0) {
    percentage = Math.min(100, Math.round((item.downloadedBytes / item.totalBytes) * 100));
  } else if (item.status === 'completed') {
    percentage = 100;
  }

  const isSelected = selectedIds.has(item.id);
  const card = document.createElement('div');
  card.className = isSelected ? 'download-card selected' : 'download-card';
  card.setAttribute('data-id', item.id);

  const formatClass = (item.format || 'mp4').toLowerCase();

  // Action buttons depending on status
  let controlBtn = '';
  if (item.status === 'downloading') {
    controlBtn = `
      <button class="btn-icon pause" title="Jeda / Pause" onclick="pauseDownload('${item.id}')">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>
      </button>
      <button class="btn-icon cancel" title="Batalkan / Cancel" onclick="cancelDownload('${item.id}')">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"></rect></svg>
      </button>
    `;
  } else if (item.status === 'paused' || item.status === 'queued' || item.status === 'cancelled') {
    controlBtn = `
      <button class="btn-icon play" title="Lanjutkan / Start" onclick="startDownload('${item.id}')">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
      </button>
    `;
  }

  // Open file & Player Popup buttons
  let fileBtns = '';
  if (item.status === 'completed') {
    fileBtns = `
      <button class="btn-icon play" title="Putar di Player Popup (Subtitle Indonesia & Always-on-Top)" onclick="openPlayerPopup('${item.id}')">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="14" rx="2"></rect><polygon points="10 8 15 11 10 14 10 8" fill="currentColor"></polygon><line x1="8" y1="21" x2="16" y2="21"></line></svg>
      </button>
      <button class="btn-icon" title="Buka di Pemutar Windows" onclick="openFile('${item.id}')">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
      </button>
    `;
  } else if (item.url) {
    fileBtns = `
      <button class="btn-icon" title="Putar secara Streaming di Player Popup" onclick="openStreamPopup('${item.id}')">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="14" rx="2"></rect><polygon points="10 8 15 11 10 14 10 8" fill="currentColor"></polygon><line x1="8" y1="21" x2="16" y2="21"></line></svg>
      </button>
    `;
  }

  const isBuildup = item.status === 'downloading' && item.phase === 'buildup';
  const buildupPct = Math.min(100, Math.max(0, Math.round(item.buildupPercent || 0)));
  const barWidth = isBuildup ? buildupPct : percentage;

  card.innerHTML = `
    <div class="card-top">
      <div class="file-info">
        <input type="checkbox" class="item-checkbox" data-id="${item.id}" ${isSelected ? 'checked' : ''} title="Pilih item ini">
        <div class="file-format-badge ${formatClass}">${item.format || 'MP4'}</div>
        <div class="file-text">
          <div class="file-name" title="${item.filename}">${item.filename}</div>
          <span class="file-url" title="${item.url}">${item.pageTitle || item.url}</span>
          <div class="file-prop-tags">
            ${item.resolution && item.resolution !== 'auto' ? `<span class="file-prop-tag quality">${/^\d+$/.test(item.resolution) ? item.resolution + 'p' : item.resolution}</span>` : ''}
            ${(() => {
      let host = item.sourceHost || '';
      if (!host) {
        try { host = new URL(item.url).hostname.replace(/^www\./i, ''); } catch (e) { }
      }
      return host ? `<span class="file-prop-tag host" title="${host}">${host}</span>` : '';
    })()}
            ${item.tagName ? `<span class="file-prop-tag">${item.tagName}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="status-pill ${item.status}">
        ${formatStatusText(item.status)}
      </div>
    </div>

    <div class="progress-container">
      <div class="progress-track">
        <div class="progress-fill ${item.status} ${isBuildup ? 'buildup' : ''}" style="width: ${barWidth}%"></div>
      </div>
    </div>

    <div class="card-bottom">
      <div class="metrics-info">
        <span class="metric-item metric-percentage"><strong>${isBuildup ? `Buildup ${buildupPct}%` : `${percentage}%`}</strong></span>
        ${isBuildup ? `<span class="metric-item metric-buildup">${item.buildupLabel || `Buildup ${buildupPct}%`}</span>` : ''}
        <span class="metric-item metric-size">
          ${isM3U8 ? `${item.downloadedSegments || 0} / ${item.totalSegments || '?'} segmen` : `${formatBytes(item.downloadedBytes)} / ${formatBytes(item.totalBytes)}`}
        </span>
        ${item.status === 'downloading' ? `
          <span class="metric-item metric-speed">${formatSpeed(item.speed)}</span>
          <span class="metric-item metric-eta">Sisa: ${formatEta(item.eta)}</span>
        ` : ''}
        ${item.error ? `<span class="metric-item text-danger" style="color:var(--accent-red)">${item.error}</span>` : ''}
      </div>

      <div class="action-buttons">
        ${controlBtn}
        ${fileBtns}
        <button class="btn-icon" title="Info Properties File" onclick="showFileProperties('${item.id}')">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
        </button>
        <button class="btn-icon" title="Buka Folder di Explorer" onclick="openFolder('${item.id}')">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
        </button>
        <button class="btn-icon trash" title="Hapus dari Riwayat" onclick="showDeleteConfirm('${item.id}')">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
        </button>
      </div>
    </div>
  `;

  const checkbox = card.querySelector('.item-checkbox');
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) {
      selectedIds.add(item.id);
    } else {
      selectedIds.delete(item.id);
    }
    card.classList.toggle('selected', checkbox.checked);
    updateSelectionBar();
  });

  return card;
}

// Action Handlers
async function startDownload(id) {
  try {
    await fetch(`/api/downloads/${id}/start`, { method: 'POST' });
  } catch (err) {
    showToast('Gagal memulai unduhan', 'error');
  }
}

async function pauseDownload(id) {
  try {
    await fetch(`/api/downloads/${id}/pause`, { method: 'POST' });
  } catch (err) {
    showToast('Gagal menjeda unduhan', 'error');
  }
}

async function cancelDownload(id) {
  try {
    await fetch(`/api/downloads/${id}/cancel`, { method: 'POST' });
  } catch (err) {
    showToast('Gagal membatalkan unduhan', 'error');
  }
}

async function openFile(id) {
  try {
    const res = await fetch(`/api/downloads/${id}/open-file`, { method: 'POST' });
    if (!res.ok) {
      showToast('File tidak ditemukan di disk', 'error');
    }
  } catch (err) {
    showToast('Gagal membuka file', 'error');
  }
}

async function openFolder(id) {
  try {
    await fetch(`/api/downloads/${id}/open-folder`, { method: 'POST' });
  } catch (err) {
    showToast('Gagal membuka folder', 'error');
  }
}

// Delete Confirmation (Single & Bulk)
function showDeleteConfirm(id) {
  const item = downloads.find(d => d.id === id);
  if (!item) return;

  deleteTargetIds = [id];
  deleteModalTitle.textContent = 'Hapus Unduhan';
  deleteModalDesc.textContent = 'Apakah Anda yakin ingin menghapus item ini dari daftar riwayat?';
  deleteItemTitle.textContent = item.filename;
  checkDeletePhysicalFile.checked = false;
  deleteModal.classList.add('active');
}

function showBulkDeleteConfirm() {
  if (selectedIds.size === 0) return;

  deleteTargetIds = Array.from(selectedIds);
  deleteModalTitle.textContent = 'Hapus Riwayat Terpilih';
  deleteModalDesc.textContent = 'Apakah Anda yakin ingin menghapus seluruh item terpilih dari daftar riwayat?';
  deleteItemTitle.textContent = `${deleteTargetIds.length} video dipilih`;
  checkDeletePhysicalFile.checked = false;
  deleteModal.classList.add('active');
}

checkSelectAll.addEventListener('change', () => {
  const filtered = getFilteredDownloads();
  for (const item of filtered) {
    if (checkSelectAll.checked) {
      selectedIds.add(item.id);
    } else {
      selectedIds.delete(item.id);
    }
  }

  downloadList.querySelectorAll('.download-card').forEach(card => {
    const id = card.getAttribute('data-id');
    const isSelected = selectedIds.has(id);
    card.classList.toggle('selected', isSelected);
    const cb = card.querySelector('.item-checkbox');
    if (cb) cb.checked = isSelected;
  });

  updateSelectionBar();
});

btnBulkDelete.addEventListener('click', showBulkDeleteConfirm);

btnConfirmDelete.addEventListener('click', async () => {
  if (deleteTargetIds.length === 0) return;
  const deletePhysical = checkDeletePhysicalFile.checked;

  try {
    let res;
    if (deleteTargetIds.length === 1) {
      res = await fetch(`/api/downloads/${deleteTargetIds[0]}?deleteFile=${deletePhysical}`, {
        method: 'DELETE'
      });
    } else {
      res = await fetch('/api/downloads/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: deleteTargetIds,
          deleteFile: deletePhysical
        })
      });
    }

    if (res.ok) {
      const count = deleteTargetIds.length;
      for (const id of deleteTargetIds) {
        selectedIds.delete(id);
      }
      showToast(count > 1 ? `${count} riwayat berhasil dihapus` : 'Item berhasil dihapus', 'success');
      deleteModal.classList.remove('active');
      deleteTargetIds = [];
      updateSelectionBar();
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || 'Gagal menghapus item', 'error');
    }
  } catch (err) {
    showToast('Gagal menghapus item', 'error');
  }
});

btnCloseDeleteModal.addEventListener('click', () => deleteModal.classList.remove('active'));
btnCancelDelete.addEventListener('click', () => deleteModal.classList.remove('active'));

// Open Folder Button in Header
btnOpenFolder.addEventListener('click', async () => {
  try {
    await fetch('/api/downloads/dir/open-folder', { method: 'POST' }).catch(() => {
      // If endpoint doesn't exist, call first item's open-folder or fallback
      if (downloads.length > 0) {
        openFolder(downloads[0].id);
      }
    });
  } catch (err) {
    console.error(err);
  }
});

// Add Modal Events
btnShowAddModal.addEventListener('click', () => {
  addModal.classList.add('active');
  document.getElementById('inputUrl').focus();
});

btnCloseAddModal.addEventListener('click', () => addModal.classList.remove('active'));
btnCancelAdd.addEventListener('click', () => addModal.classList.remove('active'));

const btnStreamAdd = document.getElementById('btnStreamAdd');
if (btnStreamAdd) {
  btnStreamAdd.addEventListener('click', () => {
    const url = document.getElementById('inputUrl').value.trim();
    const filename = document.getElementById('inputFilename').value.trim();
    if (!url) {
      showToast('Masukkan URL video terlebih dahulu', 'error');
      return;
    }
    addModal.classList.remove('active');
    openStreamUrlPopup(url, '', filename || 'Streaming Video');
  });
}

addDownloadForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = document.getElementById('inputUrl').value.trim();
  const filename = document.getElementById('inputFilename').value.trim();
  const format = document.getElementById('selectFormat').value;

  if (!url) return;

  try {
    const res = await fetch('/api/downloads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        filename,
        format: format === 'auto' ? null : format
      })
    });

    if (res.ok) {
      addModal.classList.remove('active');
      addDownloadForm.reset();
      showToast('Unduhan baru berhasil ditambahkan', 'success');
    } else {
      const data = await res.json();
      showToast(data.error || 'Gagal menambahkan link', 'error');
    }
  } catch (err) {
    showToast('Gagal terhubung ke engine', 'error');
  }
});

// Filter Buttons
filterButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    filterButtons.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentFilter = btn.getAttribute('data-filter');
    render();
  });
});

// Search Input
searchInput.addEventListener('input', (e) => {
  searchQuery = e.target.value.trim();
  render();
});

// File Properties Modal
const propertiesModal = document.getElementById('propertiesModal');
const propsModalBody = document.getElementById('propsModalBody');
const btnClosePropsModal = document.getElementById('btnClosePropsModal');
const btnOkPropsModal = document.getElementById('btnOkPropsModal');
const btnCopyPropsUrl = document.getElementById('btnCopyPropsUrl');
let currentPropsUrl = '';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showFileProperties(id) {
  const item = downloads.find(d => d.id === id);
  if (!item) return;

  let host = item.sourceHost || '';
  if (!host) {
    try { host = new URL(item.url).hostname.replace(/^www\./i, ''); } catch (e) { }
  }

  const sizeInfo = item.totalBytes > 0
    ? `${formatBytes(item.downloadedBytes)} / ${formatBytes(item.totalBytes)}`
    : formatBytes(item.downloadedBytes);
  const resText = item.resolution && item.resolution !== 'auto'
    ? (/^\d+$/.test(item.resolution) ? `${item.resolution}p` : item.resolution)
    : 'Auto (Terbaik)';
  const createdStr = item.createdAt ? new Date(item.createdAt).toLocaleString('id-ID') : '-';
  const updatedStr = item.updatedAt ? new Date(item.updatedAt).toLocaleString('id-ID') : '-';

  const rows = [
    ['Nama File', item.filename || '-'],
    ['Status', `${formatStatusText(item.status)}${item.error ? ` (${item.error})` : ''}`],
    ['Format & Resolusi', `${(item.format || 'mp4').toUpperCase()} • ${resText}`],
    ['Ukuran', sizeInfo || '0 B'],
    ['Tag Properti', item.tagName || '-'],
    ['Host Sumber', host || '-'],
    ['Judul Halaman', item.pageTitle || '-'],
    ['Halaman Asal', item.pageUrl || '-'],
    ['Referer', (item.headers && item.headers.Referer) || '-'],
    ['Lokasi di Disk', item.filePath || '-'],
    ['URL Stream / Video', item.url || '-'],
    ['Dibuat / Diperbarui', `${createdStr}  |  ${updatedStr}`]
  ];

  propsModalBody.innerHTML = rows.map(([label, val]) => `
    <div class="prop-row">
      <span class="prop-row-label">${escapeHtml(label)}</span>
      <span class="prop-row-value">${escapeHtml(val)}</span>
    </div>
  `).join('');

  currentPropsUrl = item.url || '';
  propertiesModal.classList.add('active');
}

btnClosePropsModal.addEventListener('click', () => propertiesModal.classList.remove('active'));
btnOkPropsModal.addEventListener('click', () => propertiesModal.classList.remove('active'));
btnCopyPropsUrl.addEventListener('click', () => {
  if (currentPropsUrl) {
    navigator.clipboard.writeText(currentPropsUrl);
    showToast('URL video berhasil disalin', 'success');
  }
});

function openPlayerPopup(id) {
  const url = `/player.html?id=${encodeURIComponent(id)}`;
  const win = window.open(
    url,
    `GrabVideoPlayer_${id}`,
    'popup=yes,width=920,height=580,resizable=yes,scrollbars=no'
  );
  if (!win) {
    showToast('Popup diblokir browser. Izinkan pop-up untuk aplikasi ini.', 'error');
  }
}

function openStreamPopup(id) {
  const item = downloads.find(d => d.id === id);
  if (!item || !item.url) return;
  const referer = (item.headers && item.headers.Referer) || item.pageUrl || '';
  openStreamUrlPopup(item.url, referer, item.filename || item.pageTitle || 'Streaming Video');
}

function openStreamUrlPopup(streamUrl, referer = '', title = '') {
  const url = `/player.html?url=${encodeURIComponent(streamUrl)}&referer=${encodeURIComponent(referer)}&title=${encodeURIComponent(title)}`;
  const win = window.open(
    url,
    `GrabVideoStream_${Date.now()}`,
    'popup=yes,width=920,height=580,resizable=yes,scrollbars=no'
  );
  if (!win) {
    showToast('Popup diblokir browser. Izinkan pop-up untuk aplikasi ini.', 'error');
  }
}

// Toast notification
function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// Initialize
loadDownloads();
setupSSE();
