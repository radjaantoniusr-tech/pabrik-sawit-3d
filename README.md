# Pabrik sawit 3D

Website interaktif untuk skripsi tentang optimasi jadwal produksi harian pabrik kelapa sawit dengan Mixed Integer Linear Programming (MILP) di PT XYZ.

Pengunjung bisa berkeliling pabrik 3D, mengikuti perjalanan buah sampai menjadi minyak, mencoba mengatur jadwal boiler sendiri, dan membandingkan jadwal aktual 2024 dengan jadwal hasil model.

## Menjalankan di komputer

Halaman ini membaca berkas data, jadi tidak bisa dibuka dengan klik dua kali. Jalankan server kecil di folder ini:

    python -m http.server 8000

Lalu buka http://localhost:8000 di browser. Butuh internet untuk memuat three.js.

## Isi folder

| Berkas | Isi |
|---|---|
| `index.html` | Halaman, tampilan, dan font |
| `app.js` | Pabrik 3D, simulasi, permainan, dan grafik |
| `harian3d.json` | Buah masuk, buah diolah, dan restan per hari (ton), jadwal aktual dan hasil model |
| `sweep.json` | Ringkasan semua percobaan model |

## Catatan

- Bentuk dan ukuran bangunan skematis, bukan denah teknis.
- Hari boiler menyala pada jadwal aktual dihitung dari hari pabrik mengolah.
- Kode dibuat dengan bantuan Claude (Anthropic).

## Lisensi

Kode memakai lisensi MIT (lihat `LICENSE`). Data di `harian3d.json` dan `sweep.json` tidak termasuk lisensi MIT dan hanya untuk ditampilkan di website ini.

Komponen pihak lain: three.js r128 (MIT), font Titan One dan Fredoka (SIL Open Font License, lihat folder `licenses`).
