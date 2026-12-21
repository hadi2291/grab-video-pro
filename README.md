# GrabVideo PRO 🎬
**Multi-Format Video Grabber, Windows Download Manager & Player Popup**

Sistem lengkap untuk mendeteksi (*sniff*) video dari browser (termasuk pemutar di dalam `<iframe>` dan platform media sosial) serta mengunduh, menggabungkan, dan memutarnya melalui **Aplikasi Windows Download Manager** dengan kontrol penuh (**Start, Pause, Cancel, Delete, Buildup Progress, Info Properties File, dan Player Popup dengan Subtitle Indonesia**).

---

## 🌟 Fitur Utama

### 1. Ekstensi Browser (Chrome & Edge - Manifest V3)
- **Auto-Sniffer Real-Time (Top-Level & `<iframe>`)**:
  - Mendeteksi video HTML5 (`<video>`, `<audio>`), aliran HLS (`.m3u8`), DASH (`.mpd`/`.m4s`), `application/octet-stream` berukuran besar, serta request bertipe `media` di halaman utama maupun di dalam `<iframe>` pihak ketiga (`all_frames: true`).
  - Persistensi daftar media menggunakan `chrome.storage.session` agar tidak hilang saat Service Worker browser tertidur, serta pembaruan popup secara real-time (`MEDIA_UPDATED`).
- **Dukungan Platform & Resolusi Cerdas**:
  - **YouTube, Bilibili/Bstation (`/play/` & `/video/`), TikTok, X/Twitter, Instagram, Facebook**: Otomatis memilih **Master Playlist M3U8** (mengabaikan sub-playlist video-only `avc1` atau audio-only `mp4a` agar video dan audio tetap tergabung utuh).
  - **Pemilih Resolusi**: Pilih kualitas video (`Auto`, `2160p/4K`, `1440p`, `1080p`, `720p`, `480p`, `360p`) langsung dari popup atau tombol mengambang di pemutar video.
- **Tag Properti & Penamaan Otomatis**:
  - Setiap video yang terdeteksi menampilkan tag properti (**Resolusi**, **Host Sumber**, **Ukuran/HLS**) dan menyertakan `[tag]` pada nama file agar stream berbeda dari halaman yang sama tidak tertukar.
- **Integrasi 1-Klik**:
  - `⚡ Download di App`: Mengirim link beserta `Referer`, `User-Agent`, judul halaman, dan `tagName` langsung ke Download Manager Windows.
  - `⬇️ Browser`: Unduh langsung via pengelola unduhan browser (`chrome.downloads.download` dengan penomoran otomatis `uniquify`).
  - `📋 Salin`: Menyalin URL aliran video/stream.

### 2. Aplikasi Windows Download Manager (`http://127.0.0.1:54321`)
- **Kontrol Download Penuh & Bulk Action**:
  - ▶️ **Start / Resume**, ⏸️ **Pause / Stop**, ⏹️ **Cancel**, 🗑️ **Delete** (dengan opsi hapus file fisik), serta **Pilih Semua & Hapus Massal**.
  - **Penomoran Otomatis & UTF-8**: File dengan nama yang sama otomatis diberi nomor urut ` (2)`, ` (3)`, dst. tanpa menimpa atau melewati unduhan lama, serta mendukung judul karakter non-Latin (Thailand, Jepang, Mandarin, Arab, emoji).
- **Progress Persen Download & Buildup Real-Time**:
  - Menampilkan progress unduhan real-time (KB/s, MB/s, ETA) via **Server-Sent Events (SSE)**.
  - Setelah unduhan segmen/track selesai, progress bar beralih ke **Fase Buildup** (`Buildup X%`) yang melacak proses penggabungan video+audio (`[Merger]`), konversi MP3 (`[ExtractAudio]`), penyematan subtitle (`[EmbedSubtitle]`), maupun remuxing `TS → MP4` via FFmpeg secara real-time.
- **Info Properties File**:
  - Setiap kartu unduhan menampilkan badge properti dan tombol **ℹ️ Info Properties File** yang membuka modal detail lengkap (Nama File, Status, Format & Resolusi, Ukuran, Tag Properti, Host Sumber, Halaman Asal, Referer, Lokasi di Disk, URL Stream, dan Waktu).

### 3. Player Popup Video (Default Subtitle Indonesia & Always-on-Top)
- **Jendela Popup Terpisah**: Klik tombol **🖥️▶ (Putar di Player Popup)** pada video yang selesai untuk membuka pemutar di jendela OS tersendiri (`/player.html?id=...`) dengan streaming HTTP `Range` (`206 Partial Content`).
- **Tetap Memutar Saat Browser Di-Minimize**:
  - Karena berjalan di jendela popup mandiri, me-minimize browser utama tidak menutup atau menghentikan video.
  - Dilengkapi tombol **📌 Always on Top (PiP)** menggunakan *Document Picture-in-Picture* (fallback *Video PiP*) serta dukungan **Media Session API** agar video dan subtitle tetap tampil mengambang di atas semua aplikasi meskipun seluruh jendela browser di-minimize.
- **Default Subtitle Indonesia**:
  - Otomatis memindai subtitle tertanam di dalam file video (`ffprobe.exe`) dan file pendamping `.srt`/`.vtt` di folder yang sama, lalu mengonversinya ke WebVTT via `ffmpeg.exe`.
  - Track Bahasa Indonesia (`id`, `ind`, `indonesian`, `indonesia`, `indo`, `bahasa`) otomatis terpilih sebagai default. Tersedia juga pengatur ukuran font (*Kecil / Sedang / Besar*) dan tombol muat file `.srt`/`.vtt` lokal.

### 4. Mode Produksi & Mode Debug
- **Mode Produksi (`Start-GrabVideo.bat`)**: Menjalankan engine secara senyap di latar belakang (`WindowStyle Hidden`, `NODE_ENV=production`) tanpa jendela CMD *Live Diagnostic Logs*.
- **Mode Debug (`Start-GrabVideo-Debug.bat`)**: Membuka jendela CMD **Live Diagnostic Logs** (`NODE_ENV=debug`) beserta log level `[DEBUG]` untuk analisis mendetail.

---

## ⚙️ Cara Kerja Sistem

```mermaid
flowchart LR
    Browser["Browser + Ekstensi (content.js & background.js)"] -->|"Deteksi stream & iframe + kirim metadata"| API["Server Engine (app/server.js :54321)"]
    API -->|"Routing: Direct HTTP / M3U8 HLS / yt-dlp + FFmpeg"| DL["Download Engine (app/downloader.js)"]
    DL -->|"Progress & Buildup % via SSE"| UI["Desktop UI (app/public/app.js)"]
    UI -->|"Putar di Player Popup"| Player["Player Popup + PiP (player.html)"]
    API -->|"Stream HTTP 206 + Ekstrak Subtitle Indo (ffprobe/ffmpeg)"| Player
```

1. **Sniffing di Browser**: `content.js` memantau elemen `<video>`/`<audio>` dan platform populer (termasuk di dalam `<iframe>`), sementara `background.js` menangkap request jaringan (`webRequest`) untuk `.mp4`, `.m3u8`, `.m4s`, dan stream `media`, menyaring sub-playlist terpisah, lalu menyimpannya di `chrome.storage.session`.
2. **Pengiriman ke Engine Lokal**: Saat pengguna mengklik **⚡ Download di App** (dari popup atau tombol mengambang di player), ekstensi mengirim URL, judul halaman, `Referer`, `User-Agent`, resolusi, dan `tagName` ke `POST http://127.0.0.1:54321/api/downloads`.
3. **Pengunduhan & Buildup**: `downloader.js` memilih engine terbaik:
   - **Direct HTTP**: Untuk file MP4/media langsung dengan dukungan resume `Range`.
   - **M3U8 HLS + FFmpeg**: Mengunduh segmen paralel lalu remuxing ke MP4 sambil menghitung `buildupPercent` real-time.
   - **yt-dlp + FFmpeg**: Untuk YouTube, Bilibili/Bstation (termasuk penggabungan DASH video+audio & subtitle), X/Twitter, TikTok, Instagram, dll.
4. **Pemutaran di Player Popup**: `player.html` melakukan streaming langsung dari disk via `/api/downloads/:id/stream`, memuat daftar subtitle dari `/api/downloads/:id/subtitles`, mengaktifkan subtitle Indonesia secara default, dan menyediakan mode *Always on Top (PiP)*.

---

## 🚀 Panduan Penggunaan Cepat

### Langkah 1: Jalankan Aplikasi Windows
- **Mode Normal / Produksi (Senyap di latar belakang):**
  Double-click **`Start-GrabVideo.bat`**
- **Mode Debug (Menampilkan Live Diagnostic Logs):**
  Double-click **`Start-GrabVideo-Debug.bat`**
- **Menghentikan Engine:**
  Double-click **`Stop-GrabVideo.bat`**

### Langkah 2: Pasang Ekstensi di Browser (Chrome atau Edge)
- **Cara Otomatis:** Double-click **`Buka-Browser-Dengan-Ekstensi.bat`**.
- **Cara Manual:**
  1. Buka `chrome://extensions/` atau `edge://extensions/`.
  2. Aktifkan **Developer Mode (Mode Pengembang)**.
  3. Klik **Load unpacked (Muat yang belum dibongkar)** dan pilih folder `extension` (atau ekstrak `GrabVideo-Extension.zip`).

### Langkah 3: Mengunduh & Memutar Video
1. Buka situs video, putar video beberapa detik agar stream terdeteksi.
2. Klik ikon **GrabVideo** di toolbar (atau tombol mengambang di player), pilih resolusi jika tersedia, lalu klik **⚡ Download di App**.
3. Pantau progress download dan **Buildup %** di aplikasi desktop.
4. Setelah selesai, klik ikon **🖥️▶ (Putar di Player Popup)** untuk menonton dengan subtitle Indonesia otomatis, atau klik **ℹ️** untuk melihat detail properti file.

---

## 📁 Struktur Direktori

```
d:\PROJECT_MANDIRI\GrabVideo\
│
├── Start-GrabVideo.bat              # Jalankan aplikasi & engine (Mode Produksi / Senyap)
├── Start-GrabVideo-Debug.bat        # Jalankan aplikasi & engine dengan Live Diagnostic Logs
├── Stop-GrabVideo.bat               # Matikan engine latar belakang pada port 54321
├── Buka-Browser-Dengan-Ekstensi.bat # Buka Chrome/Edge dengan ekstensi otomatis terpasang
├── Install-FFmpeg.bat               # Unduh/siapkan binary FFmpeg & FFprobe
├── GrabVideo-Extension.zip          # Paket ekstensi siap pasang
├── package.json
├── README.md
│
├── app/                             # Windows Engine & Desktop UI
│   ├── server.js                    # HTTP/SSE Server, REST API, Video Range Stream & Subtitle VTT
│   ├── downloader.js                # Direct HTTP, M3U8 HLS, yt-dlp, Buildup Progress & UTF-8 handler
│   ├── storage.js                   # Database persistensi (downloads.json)
│   ├── logger.js                    # Logger Production/Debug (engine.log)
│   ├── run-engine.bat               # Runner Live Diagnostic Logs untuk Mode Debug
│   ├── bin/                         # yt-dlp.exe, ffmpeg.exe, ffprobe.exe
│   ├── downloads/                   # Folder penyimpanan hasil unduhan video
│   └── public/                      # Tampilan UI Desktop & Player Popup
│       ├── index.html               # Dashboard Download Manager & Modal Properties
│       ├── style.css
│       ├── app.js
│       ├── player.html              # Player Popup (Default Subtitle Indonesia & PiP)
│       ├── player.css
│       └── player.js
│
└── extension/                       # Ekstensi Browser (Manifest V3)
    ├── manifest.json                # Konfigurasi MV3 (all_frames, downloads, storage, webRequest)
    ├── background.js                # Service Worker Sniffer & session persistence
    ├── content.js                   # In-page & iframe DOM inspector + floating download bar
    ├── popup.html / popup.css / popup.js
    └── icons/                       # Ikon ekstensi (16x16, 48x48, 128x128)
```
