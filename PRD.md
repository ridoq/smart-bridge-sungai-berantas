# PRD Final (v1.0) — Smart Bridge Monitoring

**Nama Aplikasi:** Smart Bridge Monitoring  
**Objek Pemantauan:** Jembatan Sungai Brantas — Segmen Gelagar Beton Prategang (PCI Girder) Bentang 40 m, Jawa Timur  
**Status Dokumen:** Final MVP  

---

## 1. Tujuan dan Pengguna

### Masalah (WHY)
- Pemeriksaan jembatan gelagar di koridor sungai dan jalur arteri umumnya dilakukan secara berkala dan visual, sehingga perubahan perilaku struktur (lendutan berlebih, kelelahan akibat beban kendaraan berat/*overloading*, atau penurunan kekakuan) berisiko terlambat diketahui.
- Pengelola/Dinas PUPR membutuhkan data **lendutan**, **getaran vertikal**, **frekuensi alami**, dan **spektrum frekuensi FFT** secara realtime untuk mengambil keputusan cepat.
- Masyarakat dan pengguna jalan belum memiliki informasi yang mudah dipahami mengenai apakah jembatan aman dilewati.

### Tujuan Produk
- Menyediakan pemantauan kesehatan struktur Jembatan Sungai Brantas secara realtime dari 3 node sensor ESP32 dengan target latensi **maksimal 3 detik** dari pengiriman data sensor hingga tampil di layar.
- Menyajikan informasi status keamanan yang jelas bagi masyarakat (teks, ikon, warna, grafik ringkas, dan visualisasi 3D).
- Menyediakan kendali tanggap darurat (**Emergency**), pengaturan ambang batas, dan simulasi bahaya bagi operator dengan audit log lengkap.

### Pengguna (WHO)
| Peran | Autentikasi | Hak Akses & Kebutuhan |
|---|---|---|
| **Publik** (pengguna jalan / warga) | Tanpa login | Melihat status jembatan (`AMAN` / `WASPADA` / `BAHAYA` / `DITUTUP` / `SENSOR OFFLINE`) dalam bahasa sederhana, ringkasan parameter, grafik ringkas, model 3D, dan waktu pembaruan terakhir. |
| **Operator** (pengelola / Dinas PUPR) | Login **PIN 6 digit bersama + inisial operator** (verifikasi di server) | Seluruh akses publik ditambah data detail & status kesehatan per node, spektrum FFT lengkap, riwayat sensor, log kejadian & tindakan, **pengaturan ambang batas di UI**, kontrol **Emergency**, dan **Simulasi Bahaya**. |

---

## 2. Lingkup MVP

1. **Halaman Publik (Tanpa Login)**
   - Identitas jembatan: **Jembatan Sungai Brantas (Segmen PCI Girder 40 m)**.
   - Kartu status keamanan besar dengan **teks + ikon + warna** (tidak hanya mengandalkan warna) beserta penjelasan sederhana.
   - Banner menonjol **"JEMBATAN DITUTUP"** saat Emergency aktif, dan label **"MODE SIMULASI"** saat simulasi dijalankan operator.
   - Indikator peringatan ringan bila 1–2 node sensor terputus (status utama tetap dihitung dari node aktif).
   - Ringkasan parameter (lendutan, getaran vertikal, frekuensi alami), grafik ringkas, waktu pembaruan terakhir, dan model 3D interaktif.

2. **Panel Operator (Wajib Login PIN 6 Digit + Inisial)**
   - Kartu parameter gabungan **sekaligus pemantauan status dan anomali per node** (`ESP32-01`, `ESP32-02`, `ESP32-03`) agar kendala pada satu sensor tetap terlihat dan mencegah *miss data*.
   - Grafik timeseries realtime dan grafik spektrum frekuensi **FFT lengkap**.
   - Model 3D interaktif dengan inspeksi per titik sensor.
   - Riwayat data sensor, log kejadian, dan log tindakan operator (mencatat waktu, **inisial operator**, dan detail/alasan).
   - **Pengaturan Ambang Status di UI**: mengubah batas `AMAN` / `WASPADA` / `BAHAYA` untuk lendutan, getaran vertikal, penurunan frekuensi alami, dan baseline frekuensi alami (default 3,50 Hz).
   - Kontrol **Emergency**: aktivasi status `DITUTUP` (wajib konfirmasi + alasan) dan pencabutan status darurat.
   - Panel **Simulasi Bahaya**: 4 preset skenario, tombol **"Hentikan Simulasi"**, otomatis berhenti setelah 60 detik, dan otomatis dimatikan bila terjadi masalah serius (`BAHAYA` nyata atau Emergency).

3. **Visualisasi 3D — Jembatan Sungai Brantas (Three.js)**
   - Model 3D jembatan gelagar beton prategang bentang **40 m** di atas Sungai Brantas: **dek** (2 lajur jalan + trotoar/railing), **gelagar (PCI Girder)**, **pilar**, dan **abutment**; kamera mendukung rotasi dan zoom.
   - 3 penanda sensor pada posisi **1/4 (10 m)**, **1/2 (20 m)**, dan **3/4 (30 m)** bentang yang dapat diklik untuk menampilkan nilainya dan status konektivitas node.
   - Animasi lendutan dek mengikuti data aktual dengan pembesaran visual dan label eksplisit **"skala diperbesar"**.
   - Warna dek mengikuti status: hijau (`AMAN`), kuning (`WASPADA`), merah (`BAHAYA` / `DITUTUP`), abu-abu (`SENSOR OFFLINE` total).

4. **Backend, Ingestion ESP32, & Realtime**
   - Endpoint HTTP POST JSON dari ESP32 dengan validasi API key dan format payload.
   - Evaluasi status otomatis, penyimpanan data ke Firebase Firestore, dan respons perintah aktuator (`buzzer`, `lamp`) ke ESP32.
   - Push data realtime ke seluruh browser tanpa refresh (target delay ≤ 3 detik).

5. **Generator Data Sensor Tiruan (Demo MVP)**
   - Utilitas pengirim data sensor tiruan untuk 3 node ESP32 agar aplikasi dapat didemokan secara menyeluruh tanpa perangkat keras ESP32 fisik.

6. **Tampilan & Aksesibilitas**
   - Bahasa Indonesia, responsif (HP dan desktop), tema dashboard bersih.
   - Status selalu ditulis dengan teks dan ikon, tidak hanya warna.

---

## 3. Alur

### A. Alur Pemantauan Realtime & Peringatan
1. 3 node ESP32 pada Jembatan Sungai Brantas membaca sensor dan mengirim JSON via HTTP POST (lendutan & getaran tiap **1 detik**; FFT & frekuensi alami tiap **5 detik**).
2. Server memvalidasi API key dan data, **tetap menyimpan data sensor asli ke Firestore di latar belakang** (meski simulasi sedang aktif), menghitung status gabungan dan kesehatan tiap node, lalu membalas ESP32 berisi status terkini dan perintah (`buzzer`/`lamp`).
3. Server meneruskan data secara realtime ke seluruh browser tanpa refresh (**≤ 3 detik**).
4. Dashboard memperbarui kartu status, indikator per node, grafik, spektrum FFT, dan model 3D.
5. Jika status mencapai `WASPADA` atau `BAHAYA`, peringatan tampil di UI dan kejadian dicatat di log kejadian. Jika masalah serius (`BAHAYA` nyata) muncul saat simulasi aktif, **simulasi otomatis dihentikan**.

### B. Alur Tanggap Darurat (Emergency)
1. Operator login dengan PIN 6 digit bersama + inisial, memeriksa data gabungan dan detail per node.
2. Bila diperlukan, operator menekan tombol **Emergency**, mengisi **alasan penutupan**, lalu konfirmasi.
3. Status menjadi `DITUTUP` (mengalahkan status otomatis dan mematikan simulasi bila aktif). Halaman publik menampilkan banner **"JEMBATAN DITUTUP"** maksimal dalam 3 detik.
4. Pada respons HTTP berikutnya, ESP32 menerima perintah alarm (`buzzer: true`, lampu merah). Log tindakan mencatat waktu, inisial operator, dan alasan.
5. Setelah pemeriksaan lapangan, operator mencabut status darurat (tercatat di log beserta inisial) dan sistem kembali ke evaluasi otomatis.

### C. Alur Simulasi Bahaya (Khusus Operator)
1. Operator memilih salah satu tombol skenario (`Aman`, `Beban Ringan`, `Sedang`, `Overload`) saat tidak ada kondisi darurat serius.
2. Dashboard publik & operator menampilkan label **"MODE SIMULASI"** dan memperbarui kartu, grafik, FFT, model 3D, serta status dengan data bertanda simulasi.
3. Data ESP32 asli tetap berjalan dan disimpan di latar belakang; perintah alarm fisik **tidak** dikirim ke ESP32.
4. Simulasi berhenti saat operator menekan **"Hentikan Simulasi"**, otomatis setelah **60 detik**, atau seketika saat terjadi masalah serius (`BAHAYA` nyata / Emergency).

---

## 4. Data dan Penyimpanan

### Topologi Perangkat — Jembatan Sungai Brantas (Segmen 40 m)
- `ESP32-01` — posisi **1/4 bentang** (10 m)
- `ESP32-02` — posisi **1/2 bentang** (20 m / tengah bentang)
- `ESP32-03` — posisi **3/4 bentang** (30 m)
- **Sensor per node:** Accelerometer (getaran vertikal `g`, spektrum FFT, frekuensi alami `Hz`) dan sensor jarak/displacement (lendutan `mm`).

### Kontrak Payload & Respons ESP32
**Request (`POST /api/sensor/ingest`, header `x-api-key`):**
```json
{
  "device_id": "ESP32-02",
  "timestamp": "2026-11-29T10:00:00Z",
  "deflection_mm": 12.4,
  "vibration_g": 0.07,
  "natural_freq_hz": 3.45,
  "fft": [
    { "freq": 3.45, "amp": 0.052 },
    { "freq": 10.1, "amp": 0.011 }
  ]
}
```

**Response ke ESP32:**
```json
{
  "ok": true,
  "status": "AMAN",
  "command": { "buzzer": false, "lamp": "green" }
}
```

### Penyimpanan (Firebase Firestore)
- **Data terbaru per node:** pembacaan terakhir, timestamp terima server, dan status konektivitas (`online`/`offline`) per `device_id`.
- **Riwayat sensor:** data sensor asli dan data simulasi ditandai/dipisahkan secara eksplisit (`source: "sensor"` vs `"simulation"`).
- **Status jembatan:** status aktif, flag & alasan Emergency, daftar node yang mengalami kendala/offline, dan state simulasi aktif.
- **Konfigurasi ambang batas:** nilai ambang `WASPADA` & `BAHAYA` serta baseline frekuensi alami yang dapat diperbarui dari UI operator.
- **Log kejadian:** catatan transisi `WASPADA`, `BAHAYA`, dan sensor offline (parsial maupun total) beserta node pemicu.
- **Log tindakan operator:** aktivasi/pencabutan Emergency (waktu, **inisial operator**, alasan), perubahan ambang status, simulasi, dan percobaan login penting.

---

## 5. Aturan

### Hak Akses & Keamanan
- **Publik:** hanya baca status, ringkasan parameter, grafik sederhana, dan model 3D.
- **Operator:** seluruh akses publik + data detail, FFT lengkap, riwayat, log, pengaturan ambang, Emergency, dan simulasi.
- **Autentikasi:** PIN 6 digit bersama diverifikasi di server (tidak ditulis di kode frontend) + input inisial operator untuk pencatatan log.
- **Proteksi Brute-Force & Sesi:** salah PIN **5 kali** berturut-turut dikunci **5 menit**; sesi berakhir setelah **30 menit** tidak aktif.
- **Otorisasi Endpoint:** endpoint operator menolak tanpa sesi valid (`401`); endpoint sensor menolak tanpa API key valid (`401`).

### Ambang Status Default (Dapat Diubah Melalui Pengaturan UI Operator)
| Parameter | AMAN | WASPADA | BAHAYA |
|---|---|---|---|
| **Lendutan** | < 25 mm | 25–50 mm | > 50 mm |
| **Getaran vertikal** | < 0,10 g | 0,10–0,25 g | > 0,25 g |
| **Penurunan frekuensi alami** (baseline 3,50 Hz) | < 5% | 5–10% | > 10% |

### Logika Evaluasi Status & Offline
- Status akhir mengikuti **parameter terburuk**.
- Kenaikan status dihitung setelah **2 pembacaan berturut-turut secara gabungan** melewati ambang, namun sistem tetap menampilkan **informasi kendala per node** agar operator dapat membaca anomali pada sensor tertentu dan mencegah *miss data*.
- **Offline Parsial (1–2 node > 5 detik tanpa data):** status jembatan tetap dihitung dari node aktif, disertai **indikator peringatan sensor terputus** (menyebutkan `device_id`) agar segera ditangani.
- **Offline Total (semua 3 node > 5 detik tanpa data):** tampilkan **`SENSOR OFFLINE`** (dek 3D abu-abu), **jangan** tampilkan `AMAN`.
- **Emergency (`DITUTUP`):** mengalahkan seluruh status otomatis sampai dicabut operator.

### Preset Simulasi Bahaya (Khusus Operator)
| Tombol | Lendutan | Getaran | Frekuensi Alami | Hasil |
|---|---|---|---|---|
| **Aman** | 3 mm | 0,02 g | 3,50 Hz | `AMAN` |
| **Beban Ringan** | 15 mm | 0,07 g | 3,45 Hz | `AMAN` |
| **Sedang** | 35 mm | 0,16 g | 3,30 Hz | `WASPADA` |
| **Overload** | 60 mm | 0,32 g | 3,05 Hz | `BAHAYA` |

- Tampilkan label **"MODE SIMULASI"** hingga halaman publik, tombol **"Hentikan Simulasi"**, otomatis berhenti setelah **60 detik**, otomatis dimatikan bila terjadi masalah serius (`BAHAYA` nyata / Emergency), data ESP32 asli tetap berjalan di latar belakang, dan tidak mengirim perintah alarm fisik.

---

## 6. Di Luar Lingkup

- Pemantauan multi-jembatan.
- Notifikasi SMS / WhatsApp.
- Prediksi kerusakan berbasis AI / machine learning.
- Aplikasi mobile native (Android / iOS).

---

## 7. Kriteria Penerimaan

### Skenario A — Berhasil: Operator terautentikasi mengaktifkan Emergency
- **Kondisi awal:** Sensor online, status `BAHAYA`, operator memiliki sesi valid (login PIN + inisial, mis. `AR`).
- **Tindakan:** Operator menekan **Emergency**, mengisi alasan penutupan, lalu konfirmasi.
- **Hasil yang diharapkan:** Status menjadi `DITUTUP`, banner **"JEMBATAN DITUTUP"** tampil di halaman publik dalam **≤ 3 detik**, ESP32 menerima perintah alarm pada respons berikutnya, dan log mencatat waktu, inisial operator, serta alasan.

### Skenario B — Ditolak: Pengguna tanpa login mencoba mengaktifkan Emergency
- **Kondisi awal:** Pengguna publik tanpa sesi operator; status jembatan `AMAN`.
- **Tindakan:** Mengirim permintaan Emergency langsung ke endpoint server operator.
- **Hasil yang diharapkan:** Permintaan ditolak (`401`), status jembatan tidak berubah (`AMAN`), tidak ada perintah alarm ke ESP32.

### Skenario C — Ditolak: Data sensor dengan API key salah
- **Kondisi awal:** Server berjalan normal, status `AMAN`.
- **Tindakan:** Perangkat mengirim data lendutan `60 mm` dengan API key salah.
- **Hasil yang diharapkan:** Permintaan ditolak (`401`), data tidak disimpan ke Firestore, status dan tampilan tidak berubah.

### Skenario D — Tambahan: Offline Parsial & Interupsi Simulasi Saat Masalah Serius
- **Kondisi awal:** 3 node online, operator sedang menjalankan Simulasi `Sedang` (label `"MODE SIMULASI"` tampil).
- **Tindakan:** `ESP32-01` terputus > 5 detik, sementara `ESP32-02` mengirim data asli melewati ambang `BAHAYA` (2 pembacaan berturut-turut).
- **Hasil yang diharapkan:** Simulasi otomatis dimatikan, data sensor asli tetap tercatat, status aktual `BAHAYA` tampil ke publik dan operator, serta muncul indikator peringatan bahwa `ESP32-01` offline agar segera ditangani.
