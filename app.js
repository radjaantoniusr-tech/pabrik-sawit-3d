(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var fmt = function (v, d) { d = d == null ? 0 : d; if (Math.abs(v) < Math.pow(10, -d) / 2) v = 0; return Number(v).toLocaleString('id-ID', { maximumFractionDigits: d, minimumFractionDigits: d }); };
  var pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  var MONTHS_L = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  var RATE = 30, WARM = 1; // ton per jam, jam pemanasan boiler (asumsi)
  var DATA = null, SWEEP = null, N = 0, P = {};
  var AKT = { hari: 276, penyalaan: 42 };
  var S = { t: 0, play: false, sched: 'm1_05', secPerDay: 20, dirtyRows: true };
  var L = null; // keadaan waktu nyata

  Promise.all([fetch('harian3d.json').then(function (r) { return r.json(); }), fetch('sweep.json').then(function (r) { return r.json(); })])
    .then(function (a) {
      DATA = a[0]; SWEEP = a[1]; N = DATA.length;
      S.t = 61.4; drawResults(); buildDaily(); renderAgg(); drawYear(); buildGame(); tick(true); hopTitles(); var fl = document.fonts && document.fonts.load ? Promise.race([Promise.all([document.fonts.load('400 40px "Titan One"'), document.fonts.load('400 40px Fredoka')]), new Promise(function (r) { setTimeout(r, 2500); })]) : Promise.resolve(); fl.catch(function () {}).then(function () { return new Promise(function (r) { setTimeout(r, 30); }); }).then(function () { initScene(); $('wait').hidden = true; if (ready) { if (!matchMedia('(prefers-reduced-motion:reduce)').matches) setPlay(true); hello(); } }).catch(function (e) { console.error(e); $('wait').hidden = true; });
    }).catch(function (e) { console.error(e); $('status').textContent = 'Data gagal dimuat. Coba muat ulang halaman.'; $('wait').hidden = true; });

  /* ---------- model waktu ---------- */
  function prep(k) {
    if (P[k]) return P[k];
    var a = DATA.map(function (d) {
      var out = k === 'a' ? d.a : d[k];
      return { out: out, Rend: k === 'a' ? d.ra : Math.max(0, d['r_' + k]), on: out > 0.05, inn: d.in_ };
    });
    // β 2: jeda satu hari di antara dua hari olah = boiler tetap menyala tanpa mengolah (cocok dengan hasil model)
    if (/_2$/.test(k)) a.forEach(function (p, i) { if (!p.on && i > 0 && i < a.length - 1 && a[i - 1].out > 0.05 && a[i + 1].out > 0.05) p.on = p.idle = true; });
    var cd = 0, cs = 0;
    a.forEach(function (p, i) {
      p.start = p.on && !(i > 0 && a[i - 1].on);
      if (p.on) cd++; if (p.start) cs++;
      p.cumD = cd; p.cumS = cs;
      p.olahStart = p.on ? (p.start ? WARM : 0) : 0;
      var rate = RATE;
      if (p.on && p.olahStart + p.out / RATE > 24) rate = p.out / (24 - p.olahStart);
      p.rate = rate; p.olahEnd = p.on ? p.olahStart + p.out / rate : 0;
    });
    var nx = -1;
    for (var i = a.length - 1; i >= 0; i--) { a[i].next = nx; if (a[i].start) nx = i; }
    P[k] = a; return a;
  }
  function live(t) {
    var A = prep(S.sched), i = Math.max(0, Math.min(N - 1, Math.floor(t))), h = Math.max(0, Math.min(24, (t - i) * 24));
    var p = A[i], prev = i > 0 ? A[i - 1] : null, nextOn = i < N - 1 && A[i + 1].on;
    var nT = truckN(i), cnt = nT ? Math.max(0, Math.min(nT, Math.floor(h / 24 * nT + 0.5))) : 0;
    var inC = nT ? p.inn * cnt / nT : 0;
    var olahC = p.on ? Math.max(0, Math.min(p.out, (h - p.olahStart) * p.rate)) : 0;
    var Rs = prev ? prev.Rend : 0;
    var Rn = Rs + inC - olahC, Rn24 = Rs + p.inn - p.out;
    var R = Math.max(0, Rn) + (h / 24) * (p.Rend - Math.max(0, Rn24));
    R = Math.max(0, R);
    var boilerOn = p.on && (h <= p.olahEnd + 1e-6 || nextOn);
    var phase = 'mati';
    if (p.on && p.start && h < p.olahStart) phase = 'panas';
    else if (p.on && h >= p.olahStart && h < p.olahEnd) phase = 'olah';
    else if (boilerOn) phase = 'siaga';
    var warmLeft = phase === 'panas' ? (p.olahStart - h) * 3600 : 0;
    var nextIdx = p.next, untilNext = nextIdx >= 0 ? (nextIdx - t) * 24 : -1;
    return { i: i, h: h, p: p, nT: nT, cnt: cnt, inC: inC, olahC: olahC, R: R, boilerOn: boilerOn, phase: phase, warmLeft: warmLeft, nextIdx: nextIdx, untilNext: untilNext };
  }
  var TRUCK_T = 9;
  function truckN(i) { var v = DATA[i].in_; return v > 0 ? Math.max(1, Math.round(v / TRUCK_T)) : 0; }
  function niceDate(s) { var q = s.split('-'); return Number(q[2]) + ' ' + MONTHS[Number(q[1]) - 1] + ' ' + q[0]; }
  function hhmmss(sec) { sec = Math.max(0, Math.round(sec)); return pad2(Math.floor(sec / 3600)) + ':' + pad2(Math.floor(sec % 3600 / 60)) + ':' + pad2(sec % 60); }

  /* ---------- UI ---------- */
  var lastDay = -1, lastUi = 0;
  function tick(force) {
    L = live(S.t);
    if (S.t >= N) S.t = N - 0.0001;
    var d = DATA[L.i];
    if (force || L.i !== lastDay) { lastDay = L.i; onDayChange(); }
    var now = performance.now();
    if (force || now - lastUi > 90) { lastUi = now; updateUi(d); }
    applyScene();
  }
  var LABEL = { panas: 'PEMANASAN', olah: 'MENGOLAH', siaga: 'MENYALA', mati: 'MATI' };
  function updateUi(d) {
    var hh = Math.floor(L.h), mm = Math.floor((L.h - hh) * 60), ss = Math.floor(((L.h - hh) * 60 - mm) * 60);
    $('lClock').textContent = pad2(hh) + ':' + pad2(mm) + ':' + pad2(ss);
    $('lDate').textContent = niceDate(d.t) + ' · hari ke-' + (L.i + 1) + ' dari ' + N;
    $('lRamp').textContent = fmt(L.R, 1) + ' t';
    $('lRampBar').style.width = Math.min(100, L.R / 1600 * 100) + '%';
    var bv = $('lBoiler');
    if (L.phase === 'panas') { $('lBoilerK').textContent = 'Pemanasan boiler, olah mulai dalam'; bv.textContent = hhmmss(L.warmLeft); bv.className = 'v heat'; $('lBoilerU').textContent = 'asumsi pemanasan ' + WARM + ' jam'; }
    else { $('lBoilerK').textContent = 'Status boiler'; bv.textContent = LABEL[L.phase]; bv.className = 'v' + (L.boilerOn ? ' heat' : ''); $('lBoilerU').textContent = L.phase === 'olah' ? 'selesai olah pukul ' + pad2(Math.floor(L.p.olahEnd)) + ':' + pad2(Math.floor((L.p.olahEnd % 1) * 60)) : L.phase === 'siaga' ? 'menunggu olah hari berikutnya' : 'tidak ada olah hari ini'; }
    if (L.nextIdx >= 0) {
      var hrs = L.untilNext, dd = Math.floor(hrs / 24), rh = Math.floor(hrs % 24), rm = Math.floor((hrs * 60) % 60);
      $('lNext').textContent = (dd > 0 ? dd + ' hr ' : '') + pad2(rh) + 'j ' + pad2(rm) + 'm';
      $('lNextU').textContent = 'pada ' + niceDate(DATA[L.nextIdx].t);
    } else { $('lNext').textContent = '—'; $('lNextU').textContent = 'tidak ada penyalaan lagi di data'; }
    $('lIn').textContent = fmt(L.inC, 1); $('lInU').textContent = 'ton · ' + L.cnt + ' dari ' + L.nT + ' truk sudah membongkar'; $('lOut').textContent = fmt(L.olahC, 1);
    $('cD').textContent = L.p.cumD; $('cS').textContent = L.p.cumS;
    $('status').textContent = statusText();
    $('day').value = S.t; $('dateTxt').textContent = niceDate(d.t) + ', ' + pad2(hh) + '.' + pad2(mm);
    updateLiveRow();
  }
  function statusText() {
    var r = fmt(L.R) + ' ton';
    if (L.phase === 'olah') return 'Boiler menyala, pabrik sedang mengolah. ' + r + ' buah masih antre di ramp.';
    if (L.phase === 'panas') return 'Boiler baru dinyalakan dan masih dipanaskan. ' + r + ' buah menunggu di ramp.';
    if (L.phase === 'siaga') return 'Boiler tetap menyala, tetapi belum ada yang diolah lagi. Di ramp ada ' + r + ' buah.';
    return 'Boiler sedang istirahat. Buah dikumpulkan dulu di ramp, sekarang ' + r + '.';
  }
  $('day').addEventListener('input', function (e) { S.t = Number(e.target.value); tick(true); });
  function setSched(k) {
    S.sched = k; $('sched').value = k; buildDaily(); renderAgg(); drawYear(); lastDay = -1; tick(true);
    document.querySelectorAll('input[name=pilih]').forEach(function (r) { r.checked = r.value === k; });
  }
  $('sched').addEventListener('change', function (e) { setSched(e.target.value); });
  document.querySelectorAll('input[name=pilih]').forEach(function (r) { r.addEventListener('change', function () { setSched(r.value); }); });
  $('speed').addEventListener('change', function (e) { S.secPerDay = Number(e.target.value); });
  function setPlay(on) { S.play = on; if (on && S.t >= N - 0.05) S.t = 0; var b = $('play'); b.setAttribute('aria-label', on ? 'Jeda waktu' : 'Jalankan waktu'); b.classList.toggle('go', on); }
  $('play').addEventListener('click', function () { setPlay(!S.play); });

  /* ---------- tabel harian ---------- */
  var rows = [], liveRow = null;
  function buildDaily() {
    var A = prep(S.sched), tb = $('dtb'), h = '';
    DATA.forEach(function (d, i) {
      var p = A[i], m = Number(d.t.split('-')[1]) - 1;
      var b = p.start ? '<span class="pill st">penyalaan</span>' : p.on ? '<span class="pill n">menyala</span>' : '<span class="pill">mati</span>';
      var jam = p.on ? fmt(p.out / p.rate, 1) + ' j' : '–';
      h += '<tr data-i="' + i + '" data-m="' + m + '" data-on="' + (p.on ? 1 : 0) + '"><td class="l">' + niceDate(d.t) + '</td><td>' + fmt(d.in_, 1) + '</td><td>' + fmt(p.out, 1) + '</td><td>' + fmt(p.Rend, 1) + '</td><td class="l">' + b + '</td><td>' + jam + '</td><td>' + fmt(d.a, 1) + '</td></tr>';
    });
    tb.innerHTML = h; rows = Array.prototype.slice.call(tb.children); liveRow = null; filterRows();
  }
  function filterRows() {
    var m = $('fMon').value, on = $('fOn').checked;
    rows.forEach(function (r) { r.classList.toggle('hide', (m !== 'all' && r.getAttribute('data-m') !== m) || (on && r.getAttribute('data-on') !== '1')); });
  }
  $('fMon').addEventListener('change', filterRows); $('fOn').addEventListener('change', filterRows);
  $('dtb').addEventListener('click', function (e) { var tr = e.target.closest('tr'); if (tr) { S.t = Number(tr.getAttribute('data-i')) + 0.25; tick(true); } });
  function onDayChange() {
    rows.forEach(function (r, i) { r.classList.toggle('fut', i > L.i); r.classList.toggle('now', i === L.i); });
    if (liveRow) { restoreRow(liveRow); }
    liveRow = rows[L.i] || null;
    if (liveRow && $('fFollow').checked && !liveRow.classList.contains('hide')) {
      var sc = $('dscroll'); sc.scrollTop = Math.max(0, liveRow.offsetTop - sc.clientHeight / 2);
    }
  }
  function restoreRow(r) {
    var i = Number(r.getAttribute('data-i')), A = prep(S.sched), p = A[i], d = DATA[i], c = r.children;
    c[1].textContent = fmt(d.in_, 1); c[2].textContent = fmt(p.out, 1); c[3].textContent = fmt(p.Rend, 1);
  }
  function updateLiveRow() {
    if (!liveRow) return; var c = liveRow.children;
    c[1].textContent = fmt(L.inC, 1); c[2].textContent = fmt(L.olahC, 1); c[3].textContent = fmt(L.R, 1);
  }

  /* ---------- rekap bulanan dan keseluruhan ---------- */
  function agg(k) {
    var A = prep(k), mo = [];
    for (var m = 0; m < 11; m++) mo.push({ m: m, masuk: 0, olah: 0, hari: 0, start: 0, Rend: 0, n: 0, Rsum: 0, Rmax: 0 });
    A.forEach(function (p, i) {
      var m = Number(DATA[i].t.split('-')[1]) - 1, o = mo[m];
      o.masuk += p.inn; o.olah += p.out; if (p.on) o.hari++; if (p.start) o.start++; o.Rend = p.Rend; o.n++; o.Rsum += p.Rend; o.Rmax = Math.max(o.Rmax, p.Rend);
    });
    var T = { masuk: 0, olah: 0, hari: 0, start: 0, Rsum: 0, Rmax: 0, n: 0, Rend: A[A.length - 1].Rend };
    mo.forEach(function (o) { T.masuk += o.masuk; T.olah += o.olah; T.hari += o.hari; T.start += o.start; T.Rsum += o.Rsum; T.Rmax = Math.max(T.Rmax, o.Rmax); T.n += o.n; });
    return { mo: mo, T: T };
  }
  function renderAgg() {
    var s = agg(S.sched), a = agg('a'), h = '';
    s.mo.forEach(function (o, i) {
      var q = a.mo[i];
      h += '<tr><td class="l">' + MONTHS_L[i] + '</td><td>' + fmt(o.masuk) + '</td><td>' + fmt(o.olah) + '</td><td>' + o.hari + '</td><td>' + o.start + '</td><td>' + fmt(o.Rend) + '</td><td>' + fmt(q.olah) + '</td><td>' + q.hari + '</td><td>' + q.start + '</td><td>' + fmt(q.Rend) + '</td></tr>';
    });
    $('mtb').innerHTML = h;
    $('mft').innerHTML = '<tr><td class="l">Jumlah</td><td>' + fmt(s.T.masuk) + '</td><td>' + fmt(s.T.olah) + '</td><td>' + s.T.hari + '</td><td>' + s.T.start + '</td><td>' + fmt(s.T.Rend) + '</td><td>' + fmt(a.T.olah) + '</td><td>' + a.T.hari + '</td><td>' + a.T.start + '</td><td>' + fmt(a.T.Rend) + '</td></tr>';
    // grafik bulanan
    var W = 760, H = 220, mg = { t: 12, r: 10, b: 28, l: 34 }, mx = 31, g = '';
    var bw = (W - mg.l - mg.r) / 11;
    for (var v = 0; v <= 30; v += 10) { var yy = H - mg.b - v / mx * (H - mg.t - mg.b); g += '<line x1="' + mg.l + '" x2="' + (W - mg.r) + '" y1="' + yy + '" y2="' + yy + '" stroke="#b4cfab"/><text x="' + (mg.l - 6) + '" y="' + (yy + 4) + '" text-anchor="end">' + v + '</text>'; }
    s.mo.forEach(function (o, i) {
      var x0 = mg.l + i * bw, hs = o.hari / mx * (H - mg.t - mg.b), ha = a.mo[i].hari / mx * (H - mg.t - mg.b);
      g += '<rect x="' + (x0 + bw * 0.12) + '" y="' + (H - mg.b - hs) + '" width="' + bw * 0.36 + '" height="' + hs + '" fill="#c85a0a"/><rect x="' + (x0 + bw * 0.52) + '" y="' + (H - mg.b - ha) + '" width="' + bw * 0.36 + '" height="' + ha + '" fill="#5b6f63"/>';
      g += '<text x="' + (x0 + bw * 0.3) + '" y="' + (H - mg.b - hs - 3) + '" text-anchor="middle">' + o.hari + '</text><text x="' + (x0 + bw * 0.7) + '" y="' + (H - mg.b - ha - 3) + '" text-anchor="middle">' + a.mo[i].hari + '</text>';
      g += '<text x="' + (x0 + bw / 2) + '" y="' + (H - 8) + '" text-anchor="middle">' + MONTHS[i] + '</text>';
    });
    $('mch').setAttribute('viewBox', '0 0 ' + W + ' ' + H); $('mch').innerHTML = g;
    // total
    var dayMean = s.T.masuk / s.T.n, rm = s.T.Rsum / s.T.n, ra = a.T.Rsum / a.T.n;
    var dl = function (x, y, d, unit) { var df = x - y; return (df > 0 ? '+' : '') + fmt(df, d) + (unit || ''); };
    var T = [
      ['Total TBS masuk (ton)', fmt(s.T.masuk), fmt(a.T.masuk), '0'],
      ['Total TBS diolah (ton)', fmt(s.T.olah), fmt(a.T.olah), dl(s.T.olah, a.T.olah, 0)],
      ['Hari boiler menyala', s.T.hari, a.T.hari, dl(s.T.hari, a.T.hari, 0)],
      ['Jumlah penyalaan', s.T.start, a.T.start, dl(s.T.start, a.T.start, 0)],
      ['Restan rata-rata (ton)', fmt(rm, 1), fmt(ra, 1), dl(rm, ra, 1)],
      ['Restan tertinggi (ton)', fmt(s.T.Rmax, 1), fmt(a.T.Rmax, 1), dl(s.T.Rmax, a.T.Rmax, 1)],
      ['Lama tinggal TBS rata-rata (hari)', fmt(rm / dayMean, 2), fmt(ra / dayMean, 2), dl(rm / dayMean, ra / dayMean, 2)],
      ['Restan akhir November (ton)', fmt(s.T.Rend, 1), fmt(a.T.Rend, 1), dl(s.T.Rend, a.T.Rend, 1)]
    ];
    $('ttb').innerHTML = T.map(function (r) { return '<tr><td class="l">' + r[0] + '</td><td>' + r[1] + '</td><td>' + r[2] + '</td><td>' + r[3] + '</td></tr>'; }).join('') +
      '<tr><td class="l" colspan="4" style="white-space:normal;color:var(--mute)">Lama tinggal dihitung dengan Hukum Little: restan rata-rata dibagi rata-rata TBS masuk per hari. Hari boiler menyala aktual memakai hari olah sebagai pengganti.</td></tr>';
  }
  $('rview').addEventListener('change', function (e) { ['harian', 'bulanan', 'total'].forEach(function (n) { $('tab-' + n).classList.toggle('hide', n !== e.target.value); }); });
  $('riwayat').addEventListener('toggle', function () { lastDay = -1; tick(true); });

  /* ---------- kalender setahun ---------- */
  function drawYear() {
    var A = prep(S.sched), B = prep('a'), ea = B[N - 1], em = A[N - 1], same = S.sched === 'a';
    var big = [['nHari', em.cumD, ea.cumD], ['nNyala', em.cumS, ea.cumS]];
    big.forEach(function (q) { var mx = Math.max(q[1], q[2]); $(q[0]).textContent = q[1]; $(q[0] + 'A').textContent = q[2]; $(q[0] + 'B1').style.width = q[1] / mx * 100 + '%'; $(q[0] + 'B2').style.width = q[2] / mx * 100 + '%'; });
    var dh = em.cumD - ea.cumD, ds = em.cumS - ea.cumS;
    var w = function (v, l, m) { return v === 0 ? 'sama' : Math.abs(v) + (v < 0 ? ' ' + l : ' ' + m); };
    $('hasilTxt').textContent = same ? 'Ini catatan asli tahun 2024, belum diatur ulang.' : 'Dibanding aktual: hari menyala ' + w(dh, 'lebih sedikit', 'lebih banyak') + ', penyalaan ' + w(ds, 'kali lebih jarang', 'kali lebih sering') + '.';
    var mo = [], h = ''; for (var m = 0; m < 11; m++) mo.push([]);
    DATA.forEach(function (d, i) { mo[Number(d.t.split('-')[1]) - 1].push(i); });
    mo.forEach(function (ds2, m2) {
      h += '<div class="mrow"><span>' + MONTHS[m2] + '</span><div class="mdays">';
      ds2.forEach(function (i) { h += '<i data-i="' + i + '"><b class="' + (B[i].on ? 'a' : '') + '"></b><b class="' + (A[i].on ? 'm' : '') + '"></b></i>'; });
      for (var k = ds2.length; k < 31; k++) h += '<i class="nil"></i>';
      h += '</div></div>';
    });
    $('year').innerHTML = h;
  }
  var yDay = -1;
  function yShow(e) {
    var c = e.target.closest('i[data-i]'); if (!c) return; var i = Number(c.dataset.i); if (i === yDay) return; yDay = i;
    var old = document.querySelector('#year i.pick'); if (old) old.classList.remove('pick'); c.classList.add('pick');
    var d = DATA[i]; $('yTxt').textContent = niceDate(d.t) + ': buah masuk ' + fmt(d.in_) + ' ton. Aktual ' + (prep('a')[i].on ? 'menyala' : 'mati') + ', jadwal pilihan ' + (prep(S.sched)[i].on ? 'menyala' : 'mati') + '.'; $('yGo').hidden = false;
  }
  $('year').addEventListener('pointerover', yShow); $('year').addEventListener('click', yShow);
  $('yGo').addEventListener('click', function () { if (yDay < 0) return; S.t = yDay + 0.4; tick(true); toStage(); });
  /* judul melompat masuk satu kali */
  function hopTitles() {
    var hs = document.querySelectorAll('h1,h2');
    hs.forEach(function (h) {
      var k = 0, t = h.textContent; h.textContent = ''; h.setAttribute('aria-label', t);
      t.split(' ').forEach(function (w, n) { if (n) h.appendChild(document.createTextNode(' ')); var sp = document.createElement('span'); sp.className = 'hw'; sp.setAttribute('aria-hidden', 'true'); w.split('').forEach(function (c) { var i = document.createElement('i'); i.textContent = c; i.style.animationDelay = k++ * 22 + 'ms'; sp.appendChild(i); }); h.appendChild(sp); });
    });
    if (!window.IntersectionObserver) return;
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('hop'); io.unobserve(e.target); } }); }, { threshold: 0.4 });
    hs.forEach(function (h) { io.observe(h); });
  }
  function toStage() { $('stage').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }

  /* ---------- coba atur sendiri: 10 hari ---------- */
  var G0 = 64, GN = 10, CAP = 700, LIM = 755, gOn = [];
  function gSim(on) { var r = 0, o = { r: [], d: 0, s: 0, over: -1 }; for (var i = 0; i < GN; i++) { r += DATA[G0 + i].in_; if (on[i]) { o.d++; if (!i || !on[i - 1]) o.s++; r = Math.max(0, r - CAP); } o.r.push(r); if (r > LIM && o.over < 0) o.over = i; } return o; }
  function gBest() { var b = null, bo; for (var m = 0; m < 1 << GN; m++) { var on = []; for (var i = 0; i < GN; i++) on.push(!!(m >> i & 1)); var o = gSim(on); if (o.over < 0 && (!b || o.d < b.d || (o.d === b.d && o.s < b.s))) { b = o; bo = on; } } return { o: b, on: bo }; }
  function buildGame() {
    for (var i = 0; i < GN; i++) gOn.push(false);
    $('game').innerHTML = gOn.map(function (x, i) { return '<button type="button" data-g="' + i + '"><span class="col"><u></u></span><span class="fl"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-4 2-7 2 1 3 2 3 4 1-2 2-5 1-9z"/></svg></span><small>' + Number(DATA[G0 + i].t.split('-')[2]) + '</small></button>'; }).join('');
    $('game').addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; var i = Number(b.dataset.g); gOn[i] = !gOn[i]; drawGame(); });
    $('gBest').addEventListener('click', function () { var any = gOn.some(Boolean); if (this.dataset.m === 'ulang') { gOn = gOn.map(function () { return false; }); drawGame(); return; } gOn = gBest().on; drawGame(any); });
    drawGame();
  }
  function drawGame() {
    var o = gSim(gOn), best = gBest().o, mx = 1100, t, win = o.over < 0 && o.d === best.d && o.s === best.s;
    document.querySelectorAll('#game button').forEach(function (b, i) {
      b.classList.toggle('on', gOn[i]); b.classList.toggle('bad', o.r[i] > LIM); b.setAttribute('aria-pressed', gOn[i]);
      b.querySelector('u').style.height = Math.min(100, o.r[i] / mx * 100) + '%';
      b.setAttribute('aria-label', niceDate(DATA[G0 + i].t) + ', buah masuk ' + fmt(DATA[G0 + i].in_) + ' ton, sisa di ramp ' + fmt(o.r[i]) + ' ton');
    });
    if (!o.d) t = 'Boiler belum menyala sama sekali, jadi buah terus menumpuk. Klik salah satu hari.';
    else if (o.over >= 0) t = 'Ramp kepenuhan mulai tanggal ' + niceDate(DATA[G0 + o.over].t) + '. Coba nyalakan boiler lebih awal.';
    else if (win) t = 'Pas! ' + o.d + ' hari menyala dengan ' + o.s + ' kali penyalaan. Tidak ada cara yang lebih hemat untuk 10 hari ini.';
    else t = 'Aman, tidak ada yang kepenuhan: ' + o.d + ' hari menyala, ' + o.s + ' kali penyalaan. Masih bisa lebih hemat, coba lagi.';
    $('gTxt').textContent = t; $('gTxt').className = o.over >= 0 ? 'bad' : win ? 'win' : '';
    $('gBest').dataset.m = win ? 'ulang' : ''; $('gBest').textContent = win ? 'Ulangi' : 'Lihat jawabannya';
  }

  /* ---------- diagram hasil setahun ---------- */
  function drawResults() {
    var rws = SWEEP.filter(function (r) { return Number(r.warmup_jam) === 1; });
    var W = 440, H = 300, m = { t: 12, r: 16, b: 40, l: 46 };
    var sc = $('sc'); sc.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var x = function (v) { return m.l + (v / 100) * (W - m.l - m.r); };
    var y = function (v) { return H - m.b - ((v - 170) / 160) * (H - m.t - m.b); };
    var g = '';
    for (var v = 180; v <= 320; v += 40) g += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#b4cfab" stroke-width="1"/><text x="' + (m.l - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>';
    for (var u = 0; u <= 100; u += 20) g += '<text x="' + x(u) + '" y="' + (H - m.b + 16) + '" text-anchor="middle">' + u + '</text>';
    g += '<text x="' + ((m.l + W - m.r) / 2) + '" y="' + (H - 6) + '" text-anchor="middle">Penyalaan per tahun</text>';
    g += '<text transform="rotate(-90)" x="' + (-(m.t + H - m.b) / 2) + '" y="12" text-anchor="middle">Hari menyala</text>';
    var colors = { 1: '#2f8a3e', 2: '#26769f', 3: '#8a4fc2' };
    rws.forEach(function (r, i) {
      g += '<circle data-i="' + i + '" cx="' + x(r.penyalaan) + '" cy="' + y(r.hari_menyala) + '" r="6.5" fill="' + colors[r.batas_restan] + '" fill-opacity="' + (r.status === 'optimal' ? 1 : 0.5) + '" stroke="#ffffff" stroke-width="1.5"/>';
    });
    g += '<rect x="' + (x(AKT.penyalaan) - 6) + '" y="' + (y(AKT.hari) - 6) + '" width="12" height="12" fill="#c85a0a" transform="rotate(45 ' + x(AKT.penyalaan) + ' ' + y(AKT.hari) + ')" data-i="akt"/><text x="' + (x(AKT.penyalaan) + 12) + '" y="' + (y(AKT.hari) + 4) + '">Aktual</text>';
    sc.innerHTML = g;
    var tip = $('tip');
    var show = function (ev, html) { tip.style.display = 'block'; tip.innerHTML = html; tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, ev.clientX + 12) + 'px'; tip.style.top = (ev.clientY + 12) + 'px'; };
    sc.addEventListener('pointermove', function (ev) {
      var t = ev.target.getAttribute && ev.target.getAttribute('data-i');
      if (t == null) { tip.style.display = 'none'; return; }
      if (t === 'akt') return show(ev, 'Aktual<br>' + AKT.hari + ' hari, ' + AKT.penyalaan + ' penyalaan');
      var r = rws[Number(t)];
      show(ev, 'Batas ' + r.batas_restan + '×, β ' + String(r.beta).replace('.', ',') + '<br>' + r.hari_menyala + ' hari, ' + r.penyalaan + ' penyalaan<br>Restan rata-rata ' + fmt(r.restan_rata_ton) + ' t<br>' + r.status);
    });
    sc.addEventListener('pointerleave', function () { tip.style.display = 'none'; });
    var h = '<tr class="act"><td>Aktual</td><td>–</td><td>276</td><td>42</td><td>646</td><td>–</td></tr>';
    rws.slice().sort(function (a, b) { return a.beta - b.beta || a.batas_restan - b.batas_restan; }).forEach(function (r) {
      h += '<tr><td>' + r.batas_restan + '×</td><td>' + String(r.beta).replace('.', ',') + '</td><td>' + r.hari_menyala + '</td><td>' + r.penyalaan + '</td><td>' + fmt(r.restan_rata_ton) + '</td><td>' + (r.status === 'optimal' ? 'optimal' : 'gap ' + fmt(r.gap_persen, 1) + '%') + '</td></tr>';
    });
    document.querySelector('#tb tbody').innerHTML = h;
  }

  /* ================= 3D ================= */
  var scene, camera, renderer, controls, clock, raycaster, mouse, sun, moon, hemi, pickables = [], selected = null;
  var labels = [], pileMesh, pileN = 700, belt = [], trucks = [], smoke = [], steam = [], windows = [], lamps = [], pipeMat, furnaceMat, boilerLight, rampSprite, rampCtx, rampTex, rampTxt = '', fan = null;
  var camTarget = null, camPos = null, ready = false, v3, skyDay, skyDusk, skyNight, tmpC;
  var TH = 0.594, DX = Math.cos(TH), DZ = -Math.sin(TH), NX = Math.sin(TH), NZ = Math.cos(TH), SX = -54, SZ = 12;
  function Wd(t, p) { return [SX + t * DX + p * NX, SZ + t * DZ + p * NZ]; }
  function Wv(t, y, p) { var q = Wd(t, p); return [q[0], y, q[1]]; }
  function CW(x, y, z) { return Wv(x - 38, y, z - 14); }
  var PATH = [[4, 1.5, 14], [21, 1.5, 14], [23, 3.2, 14], [51, 3.2, 14], [54, 1.5, 14], [57.5, 6.0, 14], [59.8, 5.4, 14], [60.6, 3.4, 14], [63.8, 2.2, 14], [63.8, 0.9, 13.5], [63.8, 0.9, 7.0], [63.8, 10.4, 5.8], [66.5, 9.8, -4], [66.5, 9.8, -8.45], [57.5, 9.8, -8.45]].map(function (q) { return CW(q[0], q[1], q[2]); });
  var FIBER = [CW(54.6, 3.6, -4.85), Wv(12, 6.2, -23.8), Wv(-19.5, 6.2, -23.8)];

  // jalur truk: masuk lewat lajur z=30.5, berjalan di depan ramp (z=24.5), putar balik, keluar lewat lajur z=33.5
  var FRUIT = PATH.slice(4); // buah lepas baru terlihat setelah keluar dari sterilizer
  var TPATH = [], TLEN = [], TTOT = 0, S_DOCK = 0;
  (function () {
    function bz(p0, p1, p2, p3, n) { for (var i = 1; i <= n; i++) { var t = i / n, mt = 1 - t; pts.push([mt * mt * mt * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0], mt * mt * mt * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1]]); } }
    function add(q) { pts.push(q); }
    var pts = [[135, 60.5], [20, 60.5]];
    var E = Wd(20, 36), F = Wd(-10, 36), E2 = [E[0] + 14 * DX, E[1] + 14 * DZ];
    bz([20, 60.5], [2, 60.5], E2, E, 16);
    add(F);
    var uc = Wd(-10, 40.5);
    for (var j = 1; j <= 14; j++) { var f = Math.PI * j / 14, tt = -10 - 4.5 * Math.sin(f), pp = 40.5 - 4.5 * Math.cos(f); add(Wd(tt, pp)); }
    var G0 = Wd(6, 45), G1_ = [G0[0] + 8 * DX, G0[1] + 8 * DZ];
    add(G0); bz(G0, G1_, [-10, 63.5], [0, 63.5], 14);
    add([135, 63.5]);
    TPATH = pts; var acc = 0;
    for (var k = 0; k < pts.length; k++) { if (k) acc += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]); TLEN.push(acc); }
    TTOT = acc;
    var DK = Wd(2, 36), best = 1e9; for (var m = 0; m < pts.length - 1; m++) { var ax = pts[m][0], az = pts[m][1], bx2 = pts[m + 1][0], bz2 = pts[m + 1][1], vx = bx2 - ax, vz = bz2 - az, L2 = vx * vx + vz * vz || 1, u = Math.max(0, Math.min(1, ((DK[0] - ax) * vx + (DK[1] - az) * vz) / L2)), dx2 = ax + u * vx - DK[0], dz2 = az + u * vz - DK[1], dd = dx2 * dx2 + dz2 * dz2; if (dd < best) { best = dd; S_DOCK = TLEN[m] + u * Math.sqrt(L2); } }
  })();
  function tpos(sv, out) {
    sv = Math.max(0, Math.min(TTOT - 0.001, sv)); var k = 1; while (k < TLEN.length - 1 && TLEN[k] < sv) k++;
    var a = TPATH[k - 1], b = TPATH[k], f = (sv - TLEN[k - 1]) / Math.max(1e-6, TLEN[k] - TLEN[k - 1]);
    out.x = a[0] + (b[0] - a[0]) * f; out.z = a[1] + (b[1] - a[1]) * f; out.dx = b[0] - a[0]; out.dz = b[1] - a[1]; return out;
  }
  var tmpP = { x: 0, z: 0, dx: 1, dz: 0 }, hlMat = null, TRUCK_POOL = 18;
  var INFO = {
    gate: ['1 · Timbangan (weighbridge)', 'Truk pengangkut TBS ditimbang saat masuk (1 unit weighbridge). Dari sinilah angka TBS masuk harian dalam data berasal. Jumlah truk yang tampil mengikuti laju TBS masuk pada jam itu.'],
    sortasi: ['2 · Sortasi', 'TBS diperiksa tingkat kematangan dan kondisi fisiknya sebelum masuk ke loading ramp. Buah yang tidak memenuhi standar dicatat sebagai bahan evaluasi pemasok.'],
    ramp: ['3 · Loading ramp', 'Penampung sementara TBS dengan 17 pintu dan sistem FIFO. Backhoe loader (1 unit) dan tojok (5 unit) membantu mengatur buah ke pintu. Tinggi tumpukan dan angka beban mengikuti restan pada jam simulasi, dihitung dari TBS masuk dikurangi TBS yang sudah diolah.'],
    lori: ['4 · Lori, transfer carriage, dan capstand', 'TBS dari pintu ramp dimuat ke lori (65 unit, 2,5 ton per lori). Transfer carriage (1 unit) menyusun lori di jalur depan sterilizer sampai penuh, lalu capstand (2 unit) menarik semuanya masuk sekaligus.'],
    steri: ['5 · Sterilizer (perebusan)', 'Ada tiga unit, dan dua di antaranya bekerja bersamaan setiap boiler menyala. Masing-masing memuat 10 lori atau 25 ton per siklus. Suhu 135 sampai 140 derajat Celsius, tekanan uap 2 sampai 3 kg per cm persegi, sekitar 45 menit dengan siklus tiga puncak tekanan. Uapnya datang dari boiler, jadi pabrik baru bisa mengolah setelah boiler selesai dipanaskan.'],
    hoist: ['6 · Hoisting crane dan auto feeder', 'Dua hoisting crane mengangkat lori yang selesai direbus lalu menumpahkan isinya ke auto feeder (2 unit). Dari sana tandan dialirkan ke thresher.'],
    thresh: ['7 · Thresher, bunch crusher, dan fruit elevator', 'Tiga thresher melepas brondolan dari tandan. Brondolan jatuh ke fruit conveyor (2 unit) lalu dinaikkan fruit elevator (2 unit) ke distributing conveyor menuju digester. Tandan kosong keluar lewat jalur sebelah timur ke bunch crusher (1 unit).'],
    press: ['8 · Digester, screw press, dan pemisah ampas', 'Empat digester melumatkan brondolan, lalu empat screw press memisahkan minyak kasar yang mengalir lewat oil gutter. Ampas dibawa cake breaker conveyor ke pemisah serat dan biji. Serat dan cangkang menjadi bahan bakar boiler (jalur cokelat).'],
    clar: ['9 · Stasiun klarifikasi', 'Minyak kasar disaring vibrating screen (2), ditampung crude oil tank dan balancing tank, diendapkan di continuous settling tank (2), lalu oil tank (2) dan vacuum dryer (3). Sludge diolah di sludge tank (2), brush cleaning strainer (2), sand cyclone, buffer tank, dan sludge separator (2). Hot water tank (1) menyuplai air panas.'],
    tank: ['10 · Tangki timbun CPO', 'Tiga storage tank menampung CPO yang sudah kering sebelum dikirim. Tanggul beton mengelilingi tangki.'],
    silo: ['Silo inti curah (bulk kernel silo)', 'Inti sawit dari stasiun inti ditampung di silo curah, lalu dimuat ke truk lewat elevator.'],
    gudang: ['Gudang', 'Gudang pupuk, gudang limbah B3, dan gudang umum di sekitar pabrik, sesuai denah unit usaha.'],
    umum: ['Fasilitas umum', 'Parkir motor, mushola, pos jaga, pom bensin, dan taman yang ada pada denah unit usaha.'],
    kernel: ['Stasiun inti sawit', 'Biji dari pemisah ampas dipoles di nut polishing drum (1), dipisahkan hydro cyclone, lalu inti disimpan di silo.'],
    boiler: ['Boiler dan cerobong (2 unit)', 'Menghasilkan uap bertekanan untuk sterilizer dan turbin. Pemanasan awal diasumsikan ' + WARM + ' jam sebelum pabrik bisa mengolah. Skripsi ini mencari jadwal olah yang meminimalkan jumlah hari boiler menyala. Lubang api yang menyala, pipa uap oranye, dan asap menandakan boiler menyala.'],
    power: ['Turbin uap dan genset (3 unit)', 'Uap dari boiler memutar turbin untuk listrik pabrik. Sisa uap dipakai sterilizer.'],
    bengkel: ['Bengkel dan gudang', 'Tempat perawatan mesin dan penyimpanan suku cadang.'],
    water: ['Water treatment', 'Air baku diolah menjadi air umpan boiler. Mutu air menentukan umur boiler.'],
    hoper: ['Empty bunch hopper', 'Tandan kosong dari bunch crusher dibawa conveyor panjang (empty bunch conveyor) di atas jalan, lalu dituang ke hopper di sisi barat dan diangkut keluar pabrik.'],
    ipal: ['Bak basin, fat pit, deoiling pond, dan kolam limbah cair', 'Sisa minyak dari sludge dipulihkan bertahap di bak basin, fat pit, dan deoiling pond sebelum limbah cair diolah di kolam.'],
    office: ['Kantor dan laboratorium', 'Pusat administrasi dan pengendalian mutu.']
  };


  function noiseTex(base, amp, rep, seed) {
    var c = document.createElement('canvas'); c.width = c.height = 256; var g = c.getContext('2d');
    g.fillStyle = base; g.fillRect(0, 0, 256, 256);
    var s = seed || 7; function rnd() { s = (s * 16807) % 2147483647; return s / 2147483647; }
    for (var i = 0; i < 5000; i++) { var v = Math.floor(rnd() * amp); g.fillStyle = 'rgba(' + (rnd() > .5 ? '255,255,255' : '0,0,0') + ',' + (v / 255 * 0.5) + ')'; g.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 3, 1 + rnd() * 3); }
    var t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4; return t;
  }


  /* ---------- alur produksi dan daftar alat ---------- */
  var FLOW = [['1', 'Timbangan', 'gate', 'Weighbridge (1)'], ['2', 'Sortasi', 'sortasi', 'Pemeriksaan mutu TBS'], ['3', 'Loading ramp', 'ramp', 'Ramp 17 pintu, backhoe loader, tojok'], ['4', 'Lori', 'lori', 'Lori, transfer carriage, capstand'], ['5', 'Sterilizer', 'steri', '3 unit, 2 beroperasi, 25 ton per siklus'], ['6', 'Hoisting crane', 'hoist', 'Crane dan auto feeder'], ['7', 'Thresher', 'thresh', 'Thresher, fruit elevator, bunch crusher'], ['8', 'Digester dan press', 'press', '4 digester, 4 screw press'], ['9', 'Klarifikasi', 'clar', 'Minyak dimurnikan'], ['10', 'Tangki CPO', 'tank', 'Storage tank (3)']];
  var SUPPORT = [['Boiler', 'boiler'], ['Turbin', 'power'], ['Stasiun inti', 'kernel'], ['Hoper tankos', 'hoper'], ['Water treatment', 'water'], ['Pengolahan limbah', 'ipal']];
  var EQUIP = [['Weighbridge', 1, 'Timbangan', 'gate'], ['Loading ramp (pintu)', 17, 'Loading ramp', 'ramp'], ['Lori', 65, 'Lori', 'lori'], ['Backhoe loader', 1, 'Loading ramp', 'ramp'], ['Tojok', 5, 'Loading ramp', 'ramp'], ['Transfer carriage', 1, 'Lori', 'lori'], ['Capstand', 2, 'Lori', 'lori'], ['Boiler', 2, 'Boiler', 'boiler'], ['Sterilizer', 3, 'Sterilizer', 'steri'], ['Hoisting crane', 2, 'Hoisting crane', 'hoist'], ['Auto feeder', 2, 'Hoisting crane', 'hoist'], ['Thresher', 3, 'Thresher', 'thresh'], ['Bunch crusher', 1, 'Thresher', 'thresh'], ['Fruit elevator', 2, 'Thresher', 'thresh'], ['Fruit conveyor', 2, 'Thresher', 'thresh'], ['Digester', 4, 'Digester dan press', 'press'], ['Screw press', 4, 'Digester dan press', 'press'], ['Cake breaker conveyor', 1, 'Digester dan press', 'press'], ['Oil gutter', 1, 'Digester dan press', 'press'],
    ['Vibrating screen', 2, 'Klarifikasi', 'clar'], ['Crude oil tank', 1, 'Klarifikasi', 'clar'], ['Balancing tank', 1, 'Klarifikasi', 'clar'], ['Continuous settling tank', 2, 'Klarifikasi', 'clar'], ['Oil tank', 2, 'Klarifikasi', 'clar'], ['Vacuum dryer', 3, 'Klarifikasi', 'clar'], ['Storage tank', 3, 'Tangki CPO', 'tank'], ['Sludge tank', 2, 'Klarifikasi', 'clar'], ['Brush cleaning strainer', 2, 'Klarifikasi', 'clar'], ['Sand cyclone', 1, 'Klarifikasi', 'clar'], ['Buffer tank', 1, 'Klarifikasi', 'clar'], ['Sludge separator', 2, 'Klarifikasi', 'clar'], ['Hot water tank', 1, 'Klarifikasi', 'clar'], ['Bak basin', 1, 'Pengolahan limbah', 'ipal'], ['Fat pit', 1, 'Pengolahan limbah', 'ipal'], ['Deoiling pond', 1, 'Pengolahan limbah', 'ipal'], ['Empty bunch hopper', 1, 'Hoper tankos', 'hoper'], ['Hydro cyclone', '-', 'Stasiun inti', 'kernel'], ['Nut polishing drum', 1, 'Stasiun inti', 'kernel'], ['Turbin', 3, 'Turbin', 'power']];
  var INNER = { lori: 1, steri: 1, hoist: 1, thresh: 1, press: 1, clar: 1, kernel: 1, boiler: 1, power: 1, line: 1 };
  var HP = matchMedia('(hover:none) and (pointer:coarse)').matches;
  var scT = 0, rnT = 0, vX = 0, vY = 0, voX = 0, voY = 0, voOn = false, seen = true, mutu = HP ? 1 : 0, naik = 0, shF = 0, qT = 0, qN = 0, qL = 0, qMul = 0, kT = 0, shBaru = true, sunOff = new THREE.Vector3(), kPos = new THREE.Vector3(), kTgt = new THREE.Vector3();
  function setRoof(on) { roofOn = on; roofs.forEach(function (m) { m.visible = on; }); $('roof').checked = on; }

  /* ---------- satu kartu untuk semua penjelasan ---------- */
  var FN = {
    gate: 'Semua truk mampir ke sini dulu. Truk ditimbang saat penuh dan saat kosong. Selisihnya adalah berat buah yang masuk.',
    sortasi: 'Buah diperiksa dulu: sudah matang, masih mentah, atau terlalu matang. Mutu buah ikut menentukan mutu minyaknya.',
    ramp: 'Tempat buah antre sebelum diolah. Buah yang belum kebagian giliran dan harus menginap di sini disebut restan.',
    lori: 'Kereta kecil pengangkut buah. Transfer carriage menyusunnya satu per satu di rel depan sterilizer. Lori menunggu sekitar 45 menit sampai perebusan sebelumnya selesai, lalu semuanya masuk bersama-sama ke dua sterilizer.',
    steri: 'Setelah lori di depannya penuh, pintu dibuka, semua lori masuk, lalu pintu ditutup. Dua tabung bekerja bersamaan, sekitar 45 menit sekali rebus. Buah direbus dengan uap panas supaya lunak dan mudah lepas dari tandannya. Uapnya datang dari boiler.',
    hoist: 'Derek ini mengangkat lori yang buahnya sudah direbus, lalu menuangkan isinya ke mesin berikutnya.',
    thresh: 'Tandan diputar dan dibanting sampai butir buahnya rontok. Tandan yang sudah kosong dibawa keluar.',
    press: 'Butir buah diaduk sampai lumat, lalu diperas. Keluar dua hal: minyak kasar dan ampas.',
    clar: 'Minyak kasar masih bercampur air, lumpur, dan pasir. Di sini semuanya dipisahkan sampai minyaknya bersih.',
    tank: 'Akhir perjalanan buah. Minyak sawit mentah (CPO) disimpan di tangki ini sambil menunggu dikirim.',
    kernel: 'Biji dipisahkan dari ampas, lalu inti sawitnya diambil. Serabut dan cangkangnya jadi bahan bakar boiler.',
    boiler: 'Sumber tenaga pabrik. Serabut dan cangkang dibakar untuk membuat uap. Tanpa uap, pabrik tidak bisa mengolah.',
    power: 'Uap dari boiler memutar turbin ini, dan turbin menghasilkan listrik untuk pabrik.',
    hoper: 'Penampung tandan kosong. Dari sini tandan kosong diangkut keluar pabrik.',
    water: 'Air dibersihkan dulu di sini sebelum masuk ke boiler, supaya boilernya awet.',
    ipal: 'Sisa minyak diambil lagi dari air buangan, lalu airnya diolah di kolam.',
    office: 'Tempat urusan administrasi dan pemeriksaan mutu.', gudang: 'Tempat menyimpan barang kebutuhan pabrik.',
    umum: 'Fasilitas untuk pekerja dan tamu pabrik.', bengkel: 'Tempat merawat mesin dan menyimpan suku cadang.', silo: 'Tempat menampung inti sawit sebelum dimuat ke truk.'
  };
  var TOUR = FLOW.map(function (f) { return [f[2], f[1]]; }).concat([['kernel', 'Stasiun inti'], ['boiler', 'Boiler'], ['power', 'Turbin']]), tourOn = false, tourI = 0;
  function eqOf(id) { return EQUIP.filter(function (e) { return e[3] === id; }).map(function (e) { return e[0] + (e[1] === '-' ? '' : ' (' + e[1] + ')'); }).join(', '); }
  function card(o) {
    cardId = o.id || null;
    $('cT').textContent = o.t; $('cTx').textContent = o.d || ''; $('cTx').hidden = !o.d;
    $('cE').textContent = o.eq ? 'Alatnya: ' + o.eq + '.' : ''; $('cE').hidden = !o.eq;
    $('cM').hidden = !o.more; $('cM').open = false; $('cMt').textContent = o.more || '';
    $('cNav').hidden = !o.nav; $('cBar').parentNode.hidden = !tourOn; $('cPrev').hidden = !tourOn || tourI === 0;
    $('cNext').textContent = o.nav || ''; $('face').hidden = !o.face; $('card').hidden = false;
  }
  var cardId = null, lastLive = '';
  function fnOf(id) { return FN[id]; }
  function liveLine() { // keadaan lori dan sterilizer saat ini, hanya di kartu
    var t = '';
    if ((cardId === 'lori' || cardId === 'steri') && TR) {
      if (L.phase === 'mati') t = 'Boiler sedang mati, jadi sterilizer dan lori berhenti dulu.';
      else if (TR.cook > 0) t = '2 sterilizer sedang merebus, sisa ' + Math.ceil(TR.cook) + ' menit. Lori yang sudah menunggu: ' + TR.n + ' dari ' + NA + '.';
      else t = TR.c < 1.9 ? 'Perebusan selesai, pintu dibuka.' : TR.c < 6.5 ? 'Semua lori masuk ke 2 sterilizer.' : 'Pintu ditutup, perebusan dimulai lagi.';
    }
    if (t !== lastLive) { lastLive = t; $('cL').textContent = t; $('cL').hidden = !t; }
  }
  function stationCard(id, title) { card({ t: (title || INFO[id][0]).replace(/^\d+ (· )?/, ''), id: id, d: fnOf(id), eq: eqOf(id), more: INFO[id][1] }); }
  function hello() { card({ t: 'Hai, selamat datang!', d: 'Ini pabrik kelapa sawit dalam bentuk 3D. ' + (HP ? 'Geser ke samping untuk memutar, cubit untuk zoom, dan ketuk mesin apa saja untuk tahu gunanya.' : 'Geser untuk memutar, gulir untuk zoom, dan klik mesin apa saja untuk tahu gunanya.'), nav: 'Ikuti perjalanan buah', face: true }); }
  /* ---------- keliling pabrik satu putaran ---------- */
  var orb = null, ORB_S = 28;
  function keliling() { orb = matchMedia('(prefers-reduced-motion:reduce)').matches ? null : { t: 0, run: false }; }
  function orbStep() {
    if (!orb) return;
    if (camTarget._go) { if (orb.run) orb = null; return; } // tunggu sampai kamera di titik awal; berhenti kalau ada gerakan lain
    var nw = performance.now(); orb.t += orb.run ? Math.min(0.4, (nw - orb.at) / 1000) : 0; orb.at = nw; orb.run = true; var x = Math.min(1, orb.t / ORB_S), e = 0.08, c = CAMS.all;
    var u = x < e ? x * x / (2 * e) : x > 1 - e ? 1 - e - (1 - x) * (1 - x) / (2 * e) : x - e / 2; u /= 1 - e; // mulai dan berhenti pelan
    var ox = c[0][0] - c[1][0], oz = c[0][2] - c[1][2], a = Math.atan2(oz, ox) - u * Math.PI * 2, k = 1 - 0.16 * Math.sin(Math.PI * x), R = Math.hypot(ox, oz) * k;
    controls.target.set(c[1][0], c[1][1], c[1][2]); camera.position.set(c[1][0] + Math.cos(a) * R, c[0][1] * k, c[1][2] + Math.sin(a) * R);
    if (x >= 1) orb = null;
  }
  function visit(id, title) {
    if (!INNER[id]) setRoof(true); goCam(id); select(id, title); var q = LABELS.filter(function (l) { return l.id === id; })[0];
    if (q) showName(title || q.t.replace(/^\d+ /, ''), q.p, STP[id] ? STP[id][3] : 52);
    var cx = { lori: [[-52, 24, 28], [-25, 0, 9]], steri: [[-41, 13, 15], [-16, 2.6, 1]] }[id]; // dari arah mulut sterilizer
    if (cx) { var c1 = Wv(cx[0][0], cx[0][1], cx[0][2]), c2 = Wv(cx[1][0], cx[1][1], cx[1][2]); camPos.set(c1[0], c1[1], c1[2]); camTarget.set(c2[0], c2[1], c2[2]); camTarget._go = true; }
  }
  function tourStep(i) {
    tourOn = true; tourI = i; var t = TOUR[i], last = i === TOUR.length - 1;
    visit(t[0], t[1]); card({ t: t[1], id: t[0], d: fnOf(t[0]), eq: eqOf(t[0]), more: INFO[t[0]][1], nav: last ? 'Selesai' : 'Lanjut' });
    $('cBar').style.width = (i + 1) / TOUR.length * 100 + '%'; $('cN').textContent = (i + 1) + ' dari ' + TOUR.length;
  }
  function endTour() { tourOn = false; $('cN').textContent = ''; }
  function closeCard() { endTour(); select(null); $('card').hidden = true; }
  $('cX').addEventListener('click', closeCard);
  $('cNext').addEventListener('click', function () { if (!ready) return; if (!tourOn) { tourStep(0); return; } if (tourI < TOUR.length - 1) tourStep(tourI + 1); else { closeCard(); goCam('all'); } });
  $('cPrev').addEventListener('click', function () { if (tourI > 0) tourStep(tourI - 1); });

  /* ---------- satu tombol: Jelajahi ---------- */
  function menu(on) { $('menu').hidden = !on; $('mBtn').setAttribute('aria-expanded', on); if (on) { $('q').value = ''; drawMenu(); if (matchMedia('(hover:hover)').matches) $('q').focus({ preventScroll: true }); } }
  var ITEMS = [];
  function buildMenu() {
    FLOW.forEach(function (f) { ITEMS.push({ g: 'Perjalanan buah', t: f[1], id: f[2], n: f[0] }); });
    SUPPORT.forEach(function (f) { ITEMS.push({ g: 'Pendukung', t: f[0], id: f[1] }); });
    var idBy = [[/kantor|sdm/i, 'office'], [/gudang/i, 'gudang'], [/bengkel/i, 'bengkel'], [/silo/i, 'silo'], [/deoiling/i, 'ipal'], [/loading ramp lama/i, ''], [/./, 'umum']];
    var by = [[/^1 /, 'gate'], [/^2 /, 'sortasi'], [/^3 /, 'ramp'], [/^4 /, 'lori'], [/^5 /, 'steri'], [/^6 /, 'hoist'], [/^7 /, 'thresh'], [/^8 /, 'press'], [/^9 /, 'clar'], [/^10 /, 'tank'], [/^Boiler/, 'boiler'], [/^Ruang mesin/, 'power'], [/^Stasiun inti/, 'kernel'], [/^Empty bunch/, 'hoper'], [/^Water/, 'water']];
    LABELS.forEach(function (l) {
      var m = by.filter(function (q) { return q[0].test(l.t); })[0]; if (m) { l.id = m[1]; return; }
      var k = idBy.filter(function (q) { return q[0].test(l.t); })[0][1]; if (k === 'ipal') l.id = 'ipal';
      ITEMS.push({ g: 'Bangunan lain', t: l.t, id: k, p: l.p });
    });
    EQUIP.forEach(function (e) { ITEMS.push({ g: 'Alat', t: e[0], id: e[3], eq: e }); });
  }
  function drawMenu() {
    var q = $('q').value.trim().toLowerCase(), box = $('list'), last = ''; box.textContent = '';
    ITEMS.forEach(function (it, i) {
      if (q ? (it.t + ' ' + (it.eq ? it.eq[2] : '')).toLowerCase().indexOf(q) < 0 : !!it.eq) return;
      if (it.g !== last) { last = it.g; var hd = document.createElement('h4'); hd.textContent = last; box.appendChild(hd); }
      var b = document.createElement('button'), s1 = document.createElement('b'), s2 = document.createElement('span'); b.type = 'button'; b.dataset.k = i;
      s1.textContent = it.t; s2.textContent = it.eq ? (it.eq[1] === '-' ? '' : it.eq[1] + ' unit, ') + 'di ' + it.eq[2] : it.p ? '' : EQUIP.filter(function (e) { return e[3] === it.id; }).map(function (e) { return e[0]; }).slice(0, 3).join(', ');
      b.appendChild(s1); if (s2.textContent && s2.textContent !== it.t) b.appendChild(s2); box.appendChild(b);
    });
    if (!box.children.length) { var p = document.createElement('p'); p.textContent = 'Tidak ketemu. Coba kata lain, misalnya "press" atau "tangki".'; box.appendChild(p); }
  }
  $('mBtn').addEventListener('click', function () { menu($('menu').hidden); });
  $('mX').addEventListener('click', function () { menu(false); $('mBtn').focus(); });
  $('q').addEventListener('input', drawMenu);
  $('list').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || !ready) return; var it = ITEMS[Number(b.dataset.k)]; menu(false); endTour();
    if (it.p) { select(null); showName(it.t, it.p, 52); card({ t: it.t, d: FN[it.id] || '' }); }
    else { visit(it.id, it.eq ? it.t : ''); if (it.eq) stationCard(it.id, it.t + ' · ' + it.eq[2]); }
  });
  $('roof').addEventListener('change', function () { setRoof(this.checked); });
  $('home').addEventListener('click', function () { if (!ready) return; menu(false); closeCard(); goCam('all'); keliling(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { if (!$('menu').hidden) menu(false); else closeCard(); }
    if (tourOn && !/INPUT|SELECT/.test(e.target.tagName)) { if (e.key === 'ArrowRight') $('cNext').click(); if (e.key === 'ArrowLeft') $('cPrev').click(); }
  });

  function initScene() {
    var cv = $('gl');
    try { renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' }); } catch (e) { $('nogl').style.display = 'flex'; return; }
    renderer.setPixelRatio(tajam()); renderer.shadowMap.autoUpdate = false;
    renderer.outputEncoding = THREE.sRGBEncoding; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.80;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    scene = new THREE.Scene(); scene.background = new THREE.Color(0xc3dcee); scene.fog = new THREE.Fog(0xc3dcee, 560, 1400);
    camera = new THREE.PerspectiveCamera(22, 1, 5, 2200); camera.position.set(-104, 140, 262);
    controls = new THREE.OrbitControls(camera, cv);
    controls.enableDamping = true; controls.dampingFactor = 0.08; controls.maxPolarAngle = Math.PI * 0.45; controls.minDistance = 35; controls.maxDistance = 560; controls.target.set(-26, 0, 6);
    hemi = new THREE.HemisphereLight(0xf2f6ff, 0xaeb8c4, 0.5); scene.add(hemi);
    sun = new THREE.DirectionalLight(0xfff4e6, 1); sun.castShadow = true; var sm = Math.min(window.innerWidth, window.innerHeight) < 600 ? 2048 : 4096; sun.shadow.mapSize.set(sm, sm);
    var sc = sun.shadow.camera; sc.left = -165; sc.right = 165; sc.top = 115; sc.bottom = -115; sc.near = 10; sc.far = 520; sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.25;
    scene.add(sun); scene.add(sun.target);
    moon = new THREE.DirectionalLight(0x8ea6e0, 0); moon.position.set(40, 120, -50); scene.add(moon);
    boilerLight = new THREE.PointLight(0xff8a2a, 0, 40); boilerLight.position.set(Wv(-20, 4.5, -25)[0], 4.5, Wv(-20, 4.5, -25)[2]); scene.add(boilerLight);
    skyDay = new THREE.Color(0xc3dcee); skyDusk = new THREE.Color(0xf3d3bd); skyNight = new THREE.Color(0x1b2332); tmpC = new THREE.Color();
    raycaster = new THREE.Raycaster(); mouse = new THREE.Vector2(); clock = new THREE.Clock(); v3 = new THREE.Vector3();
    NOISE = noiseTex(); langit(); build();
    var kel = {}; DATAR.forEach(function (m) { if (m.userData.id || m.parent !== scene) return; m.updateMatrix(); var g = m.geometry.clone().applyMatrix4(m.matrix), k = m.material.uuid; (kel[k] = kel[k] || { m: m.material, g: [] }).g.push(g); scene.remove(m); m.geometry.dispose(); });
    Object.keys(kel).forEach(function (k) { var m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(kel[k].g), kel[k].m); m.receiveShadow = true; scene.add(m); });
    var af = renderer.capabilities.getMaxAnisotropy(); scene.traverse(function (o) { if (o.material && o.material.map && o.material.map !== NOISE) { o.material.map.anisotropy = af; o.material.map.needsUpdate = true; } });
    scene.traverse(function (o) { if (o.material && o.material.isMeshStandardMaterial && o.material.metalness > 0.35 && MATS.indexOf(o.material) < 0) { MATS.push(o.material); o.material.envMap = langitTex; } });
    resize(); window.addEventListener('resize', resize);
    cv.addEventListener('pointerdown', function (e) { cv._dx = e.clientX; cv._dy = e.clientY; });
    sentuh(); window.addEventListener('scroll', function () { scT = performance.now(); }, { passive: true });
    cv.addEventListener('webglcontextlost', function (e) { e.preventDefault(); });
    cv.addEventListener('pointerup', function (e) { if (e.pointerType !== 'touch' && Math.abs(e.clientX - cv._dx) + Math.abs(e.clientY - cv._dy) < 6) pick(e); });
    setRoof(true); controls.minDistance = 14;
    // gulir ke atas = mendekat, gulir ke bawah = menjauh. Kalau sudah paling jauh, guliran diteruskan ke halaman.
    var HOME = camera.position.distanceTo(controls.target);
    cv.addEventListener('wheel', function (e) {
      var d = camera.position.distanceTo(controls.target);
      controls.enableZoom = e.ctrlKey || (e.deltaY < 0 ? window.scrollY < 4 : d < HOME * 0.99);
    }, { capture: true, passive: true });
    cv.addEventListener('pointerdown', function () { controls.enableZoom = true; }, true);
    controls.addEventListener('start', function () { orb = null; if (camTarget) camTarget._go = false; });
    var zoomBy = function (f) {
      var going = camTarget._go, to = going ? camTarget.clone() : controls.target.clone(), from = going ? camPos : camera.position, v = from.clone().sub(to), n = Math.max(controls.minDistance, Math.min(HOME * 1.3, v.length() * f));
      camPos.copy(to).add(v.setLength(n)); camTarget.copy(to); camTarget._go = true;
    };
    $('zIn').addEventListener('click', function () { zoomBy(0.65); }); $('zOut').addEventListener('click', function () { zoomBy(1 / 0.65); });
    if (window.IntersectionObserver) new IntersectionObserver(function (es) { seen = es[es.length - 1].intersectionRatio > 0.12; }, { threshold: [0, 0.12, 0.2] }).observe($('stage'));
    ready = true; buildMenu(); applyScene(); loop();
  }

  /* ---------- pustaka bentuk: semua geometri statis digabung per bahan agar ringan ---------- */
  var BU = THREE.BufferGeometryUtils, MS = [new THREE.Matrix4()], COL = null, winMat, roofMat, roofSolid, roofTrim, roofs = [], roofOn = true, NOROOF = false, CHIM = [Wd(-31.3, -36), Wd(-0.7, -36)];
  var _m = new THREE.Matrix4(), _e = new THREE.Euler(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1), _up = new THREE.Vector3(0, 1, 0);
  var W = 0xf6f7f8, W2 = 0xe9ecef, G1 = 0xcdd3d9, G2 = 0x9aa4ad, G3 = 0x5b656e, BL = 0x2f6fe0, BL2 = 0x9dbcf0, OR = 0xf28a2e, GR = 0x1fa971, YE = 0xf2c230, RD = 0xe5483d, ST = { metalness: 0.6, roughness: 0.42 };
  var LT = 0xaeada7; // lantai beton
  function beginCol() { COL = {}; MS = [new THREE.Matrix4()]; }
  function pushM(x, y, z, ry) { var m = new THREE.Matrix4().makeRotationY(ry || 0); m.setPosition(x, y, z); MS.push(MS[MS.length - 1].clone().multiply(m)); }
  function popM() { MS.pop(); }
  function bld(cx, cz, w, d, h, rc, id, ry) { pushM(cx, 0, cz, ry || 0); bx(w, h, d, W, 0, h / 2, 0, id); bx(w + 0.7, 0.32, d + 0.7, rc, 0, h + 0.16, 0, id); bx(w + 0.5, 0.2, d + 0.5, G1, 0, 0.1, 0, id); win(0, h * 0.55, d / 2 + 0.04, w * 0.85, Math.max(2, Math.round(w / 2.4)), 'z+', Math.min(1.6, h * 0.35)); win(0, h * 0.55, -d / 2 - 0.04, w * 0.85, Math.max(2, Math.round(w / 2.4)), 'z-', Math.min(1.6, h * 0.35)); bx(1.3, 2.1, 0.12, G2, w * 0.2, 1.05, d / 2 + 0.06, id); popM(); }
  var DATAR = [], FLAT = {}; function flatMat(c, k) { return FLAT[c + k] || (FLAT[c + k] = tekstur(new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 }), k, true)); }
  function rseg(x1, z1, x2, z2, w, c) { var len = Math.hypot(x2 - x1, z2 - z1), m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.1, w), flatMat(c || 0x5b6063, 'aspal')); m.position.set((x1 + x2) / 2, 0.15, (z1 + z2) / 2); m.rotation.y = -Math.atan2(z2 - z1, x2 - x1); m.receiveShadow = true; scene.add(m); DATAR.push(m); return m; }
  function disc(x, z, r, c, y, h) { var m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h || 0.1, 40), flatMat(c, c === 0x5b6063 ? 'aspal' : c === 0xe3ecdc ? 'rumput' : 'beton')); m.position.set(x, y || 0.13, z); m.receiveShadow = true; scene.add(m); DATAR.push(m); return m; }
  function moto(x, z, ry, c) { pushM(x, 0, z, ry); bx(1.7, 0.3, 0.45, c, 0, 0.62, 0, 'umum'); bx(0.7, 0.28, 0.5, 0x2b3036, -0.1, 0.9, 0, 'umum'); bx(0.5, 0.5, 0.45, c, 0.5, 0.95, 0, 'umum'); bx(0.12, 0.12, 0.8, 0x2b3036, 0.75, 1.2, 0, 'umum'); cy(0.33, 0.14, 0x2b3036, 0.75, 0.33, 0, 'umum', { ax: 'z', seg: 10 }); cy(0.33, 0.14, 0x2b3036, -0.75, 0.33, 0, 'umum', { ax: 'z', seg: 10 }); popM(); }
    function car(x, z, ry, c) { pushM(x, 0, z, ry); bx(4.2, 1.0, 1.9, c, 0, 0.85, 0, 'umum'); bx(2.4, 0.8, 1.7, W, -0.2, 1.7, 0, 'umum'); cy(0.38, 0.3, 0x2b3036, 1.3, 0.4, 1.0, 'umum', { ax: 'z', seg: 10 }); cy(0.38, 0.3, 0x2b3036, -1.3, 0.4, 1.0, 'umum', { ax: 'z', seg: 10 }); cy(0.38, 0.3, 0x2b3036, 1.3, 0.4, -1.0, 'umum', { ax: 'z', seg: 10 }); cy(0.38, 0.3, 0x2b3036, -1.3, 0.4, -1.0, 'umum', { ax: 'z', seg: 10 }); popM(); }
  var STP = {};
  function ta() { var e = MS[MS.length - 1].elements; return Math.atan2(e[8], e[0]); }
  function tp(x, y, z) { return new THREE.Vector3(x, y, z).applyMatrix4(MS[MS.length - 1]); }
  function G(dx, dz, fn) { pushM(dx, 0, dz, 0); fn(); popM(); }
  function GRot(cx, cz, tx, tz, ry, fn) { pushM(tx, 0, tz, ry); pushM(-cx, 0, -cz, 0); fn(); popM(); popM(); }
  function put(g, c, x, y, z, id, o) {
    o = o || {};
    _e.set(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ'); _q.setFromEuler(_e); _v.set(x, y, z); _m.compose(_v, _q, _one);
    g.applyMatrix4(_m); g.applyMatrix4(MS[MS.length - 1]);
    var key = o.mt ? o.mt.uuid : (id || '') + '|' + c + '|' + (o.mm ? o.mm.metalness + '/' + o.mm.roughness : '') + (o.nc ? 'n' : '');
    var e = COL[key]; if (!e) e = COL[key] = { g: [], c: c, id: id, mt: o.mt, mm: o.mm, nc: o.nc };
    e.g.push(g);
  }
  function flush(target) {
    Object.keys(COL).forEach(function (k) {
      var e = COL[k], geo = e.g.length > 1 ? BU.mergeBufferGeometries(e.g, false) : e.g[0];
      if (e.g.length > 1) e.g.forEach(function (g) { g.dispose(); });
      var m = e.mt || tekstur(new THREE.MeshStandardMaterial(Object.assign({ color: e.c, roughness: 0.68, metalness: 0.04 }, e.mm || {})), e.c === LT ? 'beton' : e.mm && e.mm.metalness > 0.5 ? 'logam' : 'cat');
      var mesh = new THREE.Mesh(geo, m); mesh.castShadow = !e.nc; mesh.receiveShadow = true;
      if (e.id) { mesh.userData.id = e.id; pickables.push(mesh); }
      target.add(mesh);
    });
    COL = null;
  }
  function bx(w, h, d, c, x, y, z, id, o) { put(new THREE.BoxGeometry(w, h, d), c, x, y, z, id, o); }
  function cy(r, h, c, x, y, z, id, o) {
    o = o || {}; var g = new THREE.CylinderGeometry(o.r2 == null ? r : o.r2, r, h, o.seg || (r > 1.1 ? 44 : r > 0.4 ? 30 : 18), 1, !!o.open);
    if (o.ax === 'x') g.rotateZ(Math.PI / 2); else if (o.ax === 'z') g.rotateX(Math.PI / 2);
    put(g, c, x, y, z, id, o);
  }
  function dome(r, c, x, y, z, id, o) { // kubah elips; o.ax = arah puncak: 'y+','x+','x-','z+','z-'
    o = o || {}; var g = new THREE.SphereGeometry(r, r > 1 ? 44 : 28, 14, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(1, o.k || 0.55, 1);
    var a = o.ax || 'y+'; if (a === 'x+') g.rotateZ(-Math.PI / 2); else if (a === 'x-') g.rotateZ(Math.PI / 2); else if (a === 'z+') g.rotateX(Math.PI / 2); else if (a === 'z-') g.rotateX(-Math.PI / 2); else if (a === 'y-') g.rotateX(Math.PI);
    put(g, c, x, y, z, id, o);
  }
  function sp(r, c, x, y, z, id, o) { o = o || {}; var g = new THREE.SphereGeometry(r, o.seg || 18, o.seg ? o.seg * 0.7 : 12); if (o.s) g.scale(o.s[0], o.s[1], o.s[2]); put(g, c, x, y, z, id, o); }
  function tor(R, t, c, x, y, z, id, o) { o = o || {}; var g = new THREE.TorusGeometry(R, t, 8, o.seg || 32); if (o.ax === 'x') g.rotateY(Math.PI / 2); else if (o.ax === 'y') g.rotateX(Math.PI / 2); put(g, c, x, y, z, id, o); }
  function ln(a, b, r, c, id, o) {
    var d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length(); if (len < 1e-4) return;
    var g = new THREE.CylinderGeometry(r, r, len, (o && o.seg) || 8, 1); g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, d.normalize())));
    put(g, c, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, id, o);
  }
  function run(pts, r, c, id, o) { // pipa dengan sambungan dan flens
    for (var i = 0; i < pts.length - 1; i++) {
      ln(pts[i], pts[i + 1], r, c, id, Object.assign({ seg: r > 0.18 ? 14 : 8 }, o && o.mt ? o : Object.assign({ mm: AL }, o)));
      var L2 = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1], pts[i + 1][2] - pts[i][2]);
      if (L2 > 2.5) for (var fk = 1, fn = Math.max(1, Math.round(L2 / 6)); fk <= fn; fk++) { var f = (fk - 0.5) / fn, dd = [0, 1, 2].map(function (q) { return (pts[i + 1][q] - pts[i][q]) / L2; }), pc = [0, 1, 2].map(function (q) { return pts[i][q] + (pts[i + 1][q] - pts[i][q]) * f; }); [-0.085, 0.085].forEach(function (k) { ln(pc.map(function (v, q) { return v + dd[q] * (k - 0.045); }), pc.map(function (v, q) { return v + dd[q] * (k + 0.045); }), r * 1.55, G2, id, { seg: 16, mm: AL }); }); }
      if (i > 0) sp(r * 1.06, c, pts[i][0], pts[i][1], pts[i][2], id, Object.assign({ seg: 12 }, o && o.mt ? o : Object.assign({ mm: AL }, o)));
    }
  }
  function valve(x, y, z, id, c) { c = c || RD; sp(0.36, 0x4c7fd8, x, y, z, id, { seg: 12 }); cy(0.2, 0.3, 0x4c7fd8, x, y + 0.36, z, id, { seg: 12, r2: 0.14 }); cy(0.27, 0.06, G1, x, y + 0.32, z, id, { seg: 14 }); [-1, 1].forEach(function (k) { bx(0.05, 0.45, 0.08, G2, x + k * 0.13, y + 0.66, z, id); }); cy(0.045, 0.75, G2, x, y + 0.72, z, id, { seg: 8 }); tor(0.36, 0.045, c, x, y + 1.05, z, id, { ax: 'y', seg: 20 }); bx(0.7, 0.04, 0.05, c, x, y + 1.05, z, id); bx(0.05, 0.04, 0.7, c, x, y + 1.05, z, id); }
  function hrail(x1, z1, x2, z2, y, c, id) {
    var len = Math.hypot(x2 - x1, z2 - z1), n = Math.max(1, Math.ceil(len / 1.8)), i;
    for (i = 0; i <= n; i++) { bx(0.06, 1.05, 0.06, c, x1 + (x2 - x1) * i / n, y + 0.52, z1 + (z2 - z1) * i / n, id); }
    ln([x1, y + 1.05, z1], [x2, y + 1.05, z2], 0.035, c, id); ln([x1, y + 0.55, z1], [x2, y + 0.55, z2], 0.03, c, id);
  }
  function stairs(x0, y0, z0, x1, y1, z1, w, c, id) {
    var dx = x1 - x0, dz = z1 - z0, dy = y1 - y0, hl = Math.hypot(dx, dz), n = Math.max(2, Math.round(Math.abs(dy) / 0.38)), yaw = Math.atan2(dx, dz), px = Math.cos(yaw), pz = -Math.sin(yaw), i;
    for (i = 0; i < n; i++) { var f = (i + 0.5) / n; bx(w, 0.08, hl / n * 0.96, c, x0 + dx * f, y0 + dy * f, z0 + dz * f, id, { ry: yaw }); }
    [-1, 1].forEach(function (s) { var ox = px * s * w / 2, oz = pz * s * w / 2; ln([x0 + ox, y0 - 0.1, z0 + oz], [x1 + ox, y1 - 0.1, z1 + oz], 0.05, c, id); ln([x0 + ox, y0 + 1, z0 + oz], [x1 + ox, y1 + 1, z1 + oz], 0.035, c, id); });
  }
  function ladder(x, y0, y1, z, c, id, cage) {
    var h = y1 - y0, n = Math.floor(h / 0.4), i; bx(0.05, h, 0.05, c, x - 0.25, y0 + h / 2, z, id); bx(0.05, h, 0.05, c, x + 0.25, y0 + h / 2, z, id);
    for (i = 1; i < n; i++) bx(0.5, 0.035, 0.035, c, x, y0 + i * 0.4, z, id);
    if (cage) for (i = 2; i < n - 1; i += 3) tor(0.52, 0.022, c, x, y0 + i * 0.4, z + 0.3, id, { ax: 'y', seg: 14 });
  }
  function win(x, y, z, w, n, face, hgt) { for (var i = 0; i < n; i++) { var off = -w / 2 + (i + 0.5) * w / n, pw = w / n * 0.62; if (face === 'x+' || face === 'x-') bx(0.07, hgt || 1.1, pw, 0, x, y, z + off, null, { mt: winMat, nc: true }); else bx(pw, hgt || 1.1, 0.07, 0, x + off, y, z, null, { mt: winMat, nc: true }); } }
  function steelFrame(x, z, w, d, h, id) {
    var nx = Math.max(2, Math.round(w / 5.5) + 1), nz = Math.max(2, Math.round(d / 9) + 1), i, j;
    for (i = 0; i < nx; i++) for (j = 0; j < nz; j++) { if (i > 0 && i < nx - 1 && j > 0 && j < nz - 1) continue; var px = x - w / 2 + i * w / (nx - 1), pz = z - d / 2 + j * d / (nz - 1); ibeam(px, pz, h, 0.4, id); bx(0.72, 0.1, 0.72, G2, px, 0.26, pz, id); bx(0.95, 0.24, 0.95, LT, px, 0.12, pz, null); [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(function (o) { cy(0.045, 0.14, G3, px + o[0] * 0.28, 0.36, pz + o[1] * 0.28, id, { seg: 6 }); }); }
    [-1, 1].forEach(function (s) { hbeam(w, 0.26, 0.42, BL2, x, h, z + s * d / 2, id); hbeam(w, 0.2, 0.26, G1, x, h * 0.52, z + s * d / 2, id); });
    for (i = 0; i < nx; i++) { var cxp = x - w / 2 + i * w / (nx - 1); hbeam(0.24, d, 0.38, BL2, cxp, h, z, id); if (i < nx - 1 && i % 2 === 0) { var xa = cxp, xb = x - w / 2 + (i + 1) * w / (nx - 1); ln([xa, 0.2, z - d / 2], [xb, h * 0.52, z - d / 2], 0.05, G2, id, { seg: 5 }); ln([xa, h * 0.52, z - d / 2], [xb, h, z - d / 2], 0.05, G2, id, { seg: 5 }); } }
    bx(w + 1, 0.2, d + 1, LT, x, 0.1, z, id); bx(w + 1.06, 0.1, d + 1.06, BL2, x, 0.04, z, null);
    if (!NOROOF) {
    var rf = new THREE.Mesh(new THREE.BoxGeometry(w + 1.4, 0.24, d + 1.4), roofSolid); rf.position.copy(tp(x, h + 0.5, z)); rf.rotation.y = ta(); rf.castShadow = true; rf.receiveShadow = true; rf.visible = roofOn; scene.add(rf); roofs.push(rf);
    var rt = new THREE.Mesh(new THREE.BoxGeometry(w + 1.5, 0.1, d + 1.5), roofTrim); rt.position.copy(tp(x, h + 0.32, z)); rt.rotation.y = ta(); rt.visible = roofOn; scene.add(rt); roofs.push(rt);
    }
    if (id) { var pk = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ visible: false })); pk.position.copy(tp(x, h / 2, z)); pk.rotation.y = ta(); scene.add(pk); pk.userData.id = id; pickables.push(pk); }
  }
  function conveyor(pts, w, id, belt, noLegs) { // sabuk berangka: rangka, rol, penutup
    var i, p, q;
    for (i = 0; i < pts.length - 1; i++) {
      p = pts[i]; q = pts[i + 1]; var dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2], hl = Math.hypot(dx, dz), len = Math.hypot(hl, dy), yaw = Math.atan2(dx, dz), pitch = Math.atan2(dy, hl), mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2, mz = (p[2] + q[2]) / 2;
      var g = new THREE.BoxGeometry(w, 0.14, len); g.rotateX(-pitch); g.rotateY(yaw); put(g, belt || G3, mx, my, mz, id);
      [-1, 1].forEach(function (s) { var g2 = new THREE.BoxGeometry(0.12, 0.5, len); g2.rotateX(-pitch); g2.rotateY(yaw); put(g2, W, mx + Math.cos(yaw) * s * w / 2, my + 0.22, mz - Math.sin(yaw) * s * w / 2, id); });
      var nr = Math.round(len / 1.1); for (var ri = 0; ri <= nr; ri++) { var fr = ri / nr, gr2 = new THREE.CylinderGeometry(0.1, 0.1, w * 0.96, 8, 1); gr2.rotateZ(Math.PI / 2); gr2.rotateY(yaw); put(gr2, G2, p[0] + dx * fr, p[1] + dy * fr - 0.17, p[2] + dz * fr, id); }
      var ns = Math.max(1, Math.round(len / 5));
      for (var k = 0; k <= ns; k++) { var f = k / ns, lx = p[0] + dx * f, lz = p[2] + dz * f, ly = p[1] + dy * f; if (ly > 0.6 && !noLegs) { bx(0.22, ly - 0.1, 0.22, G1, lx, (ly - 0.1) / 2, lz, id); bx(w + 0.5, 0.12, 0.2, G1, lx, ly - 0.16, lz, id, { ry: yaw }); } }
    }
    var e = pts[pts.length - 1]; cy(0.28, w + 0.2, G2, e[0], e[1], e[2], id, { ax: 'z', seg: 12 }); cy(0.28, w + 0.2, G2, pts[0][0], pts[0][1], pts[0][2], id, { ax: 'z', seg: 12 });
  }
  function tankStairs(cx, cz, r, h, a0, id, c) { // tangga spiral
    var n = Math.round(h / 0.42), R = r + 0.75, tot = h / r * 0.55, i, prev = null;
    for (i = 0; i <= n; i++) {
      var a = a0 + tot * i / n, x = cx + Math.cos(a) * R, z = cz + Math.sin(a) * R, y = 0.3 + (h - 0.3) * i / n;
      bx(1.0, 0.07, 0.6, c, x, y, z, id, { ry: -a });
      var xo = cx + Math.cos(a) * (R + 0.5), zo = cz + Math.sin(a) * (R + 0.5);
      if (prev) { ln([prev[0], prev[1] + 1, prev[2]], [xo, y + 1, zo], 0.035, c, id, { seg: 5 }); ln([prev[0], prev[1], prev[2]], [xo, y, zo], 0.04, G2, id, { seg: 5 }); }
      if (i % 3 === 0) bx(0.05, 1, 0.05, c, xo, y + 0.5, zo, id);
      prev = [xo, y, zo];
    }
  }
  function lamp(x, z) { cy(0.12, 7, W, x, 3.5, z, null, { seg: 8 }); bx(1.6, 0.12, 0.12, G1, x + 0.6, 7, z); var b = new THREE.Mesh(new THREE.SphereGeometry(0.38, 10, 6), new THREE.MeshStandardMaterial({ color: 0xfff4d8, emissive: 0xffd58a, emissiveIntensity: 0 })); b.position.set(x + 1.3, 6.85, z); scene.add(b); lamps.push(b); }
  var LABELS = [], selSpr = null, selCv = null, selTx = null;
  function showName(text, p, d) {
    if (!selSpr) { selCv = document.createElement('canvas'); selCv.width = 1536; selCv.height = 288; selCv.getContext('2d').scale(2, 2); selTx = new THREE.CanvasTexture(selCv); selSpr = new THREE.Sprite(new THREE.SpriteMaterial({ map: selTx, depthTest: false, transparent: true, fog: false, toneMapped: false })); selSpr.renderOrder = 20; scene.add(selSpr); }
    var g = selCv.getContext('2d'); g.clearRect(0, 0, 768, 144); g.font = '400 54px "Titan One", Fredoka, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    var w = Math.min(740, g.measureText(text).width + 90), x0 = 384 - w / 2;
    g.shadowColor = 'rgba(30,45,70,.35)'; g.shadowBlur = 14; g.shadowOffsetY = 4; g.fillStyle = 'rgba(255,255,255,.98)';
    g.beginPath(); g.moveTo(x0 + 44, 14); g.lineTo(x0 + w - 44, 14); g.arc(x0 + w - 44, 62, 48, -Math.PI / 2, Math.PI / 2); g.lineTo(x0 + 44, 110); g.arc(x0 + 44, 62, 48, Math.PI / 2, Math.PI * 1.5); g.fill();
    g.beginPath(); g.moveTo(384 - 14, 108); g.lineTo(384, 134); g.lineTo(384 + 14, 108); g.fill();
    g.shadowColor = 'transparent'; g.fillStyle = '#1d2733'; g.fillText(text, 384, 64, 660); selTx.needsUpdate = true;
    selSpr.userData.bw = 17; selSpr.userData.bh = 17 * 144 / 768; selSpr.position.set(p[0], p[1] + 1.5, p[2]); selSpr.visible = true;
    var c = sc(p[0], Math.max(2, p[1] - 5), p[2], d || 62); camPos.set(c[0][0], c[0][1], c[0][2]); camTarget.set(c[1][0], c[1][1], c[1][2]); camTarget._go = true;
  }
  function label(text, x, y, z, big) {
    LABELS.push({ t: text, p: [x, y, z] });
    var c = document.createElement('canvas'); c.width = 1024; c.height = 192;
    var g = c.getContext('2d'); g.scale(2, 2); g.font = '400 44px "Titan One", Fredoka, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    var w = Math.min(500, g.measureText(text).width + 64), x0 = 256 - w / 2;
    g.shadowColor = 'rgba(30,45,70,.28)'; g.shadowBlur = 10; g.shadowOffsetY = 3; g.fillStyle = 'rgba(255,255,255,.96)';
    g.beginPath(); g.moveTo(x0 + 34, 12); g.lineTo(x0 + w - 34, 12); g.arc(x0 + w - 34, 48, 36, -Math.PI / 2, Math.PI / 2); g.lineTo(x0 + 34, 84); g.arc(x0 + 34, 48, 36, Math.PI / 2, Math.PI * 1.5); g.fill();
    g.shadowColor = 'transparent'; g.fillStyle = '#2f6fe0'; g.beginPath(); g.arc(x0 + 30, 48, 8, 0, 7); g.fill();
    g.fillStyle = '#1d2733'; g.fillText(text, 256 + 10, 50);
    var s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true, fog: false, toneMapped: false }));
    s.userData.bw = big ? 17 : 13; s.userData.bh = s.userData.bw * 96 / 512; s.scale.set(s.userData.bw, s.userData.bh, 1); s.position.set(x, y, z); s.renderOrder = 10; s.visible = false; scene.add(s); labels.push(s); return s;
  }
  /* ---------- tekstur prosedural: dihitung di peramban, tidak ada gambar yang diunduh ---------- */
  var NOISE = null, MATS = [], envDay = -1, langitTex = null;
  function noiseTex() { // R butiran, G awan, B alur vertikal, A goresan
    var n = 256, c = document.createElement('canvas'); c.width = c.height = n; var x = c.getContext('2d'), im = x.createImageData(n, n), d = im.data, sd = 7;
    function rn() { sd = (sd * 16807) % 2147483647; return sd / 2147483647; }
    function lay(p, q) { var g = []; for (var i = 0; i < p * q; i++) g.push(rn()); return function (u, v) { u *= p; v *= q; var a = Math.floor(u), b = Math.floor(v), f = u - a, h = v - b; f = f * f * (3 - 2 * f); h = h * h * (3 - 2 * h); var A = a % p, B = (a + 1) % p, C = (b % q) * p, D = ((b + 1) % q) * p; return (g[A + C] * (1 - f) + g[B + C] * f) * (1 - h) + (g[A + D] * (1 - f) + g[B + D] * f) * h; }; }
    var o = [lay(4, 4), lay(8, 8), lay(16, 16), lay(32, 32), lay(64, 64)], st = lay(64, 3), st2 = lay(128, 2), gr = lay(128, 128);
    for (var j = 0; j < n; j++) for (var i = 0; i < n; i++) { var u = i / n, v = j / n, k = (j * n + i) * 4, f = o[0](u, v) * 0.4 + o[1](u, v) * 0.27 + o[2](u, v) * 0.17 + o[3](u, v) * 0.1 + o[4](u, v) * 0.06; d[k] = 255 * (0.6 * gr(u, v) + 0.4 * o[4](u, v)); d[k + 1] = 255 * Math.max(0, Math.min(1, (f - 0.5) * 2 + 0.5)); d[k + 2] = 255 * (st(u, v) * 0.65 + st2(u, v) * 0.35); d[k + 3] = 255; }
    var t = new THREE.DataTexture(new Uint8Array(d.buffer.slice(0)), n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true; return t;
  }
  var KIND = {
    cat: 'c*=.90+.18*b.g; float dt=smoothstep(1.7,0.,vTp.y)*(1.-n.y)*(.25+.75*b.g); c=mix(c,vec3(.20,.16,.12),dt*.26); float sk=texture2D(tN,vec2((vTp.x+vTp.z)*.33,vTp.y*.05)).b; c*=1.-.10*smoothstep(.5,.95,sk)*(1.-n.y); dR=(b.g-.5)*.25;',
    logam: 'float br=texture2D(tN,vec2((vTp.x+vTp.z)*.6,vTp.y*.08)).b; c*=.86+.18*b.g+.06*br; float ru=smoothstep(.70,.92,b.g*.55+a.g*.45); c=mix(c,vec3(.27,.11,.04),ru*.32); mK=1.-ru*.8; dR=(b.g-.45)*.42+ru*.4+(br-.5)*.1;',
    beton: 'vec2 jq=abs(fract(vTp.xz/6.)-.5); float jd=(.5-max(jq.x,jq.y))*6., jw=.035+fwidth(vTp.x)+fwidth(vTp.z); float jn=(1.-smoothstep(0.,jw,jd))*.035/jw*1.6; c*=.80+.30*b.g; c*=.97+.06*a.r; c=mix(c,vec3(.16,.13,.10),smoothstep(.62,.95,b.g*.6+m.g*.5)*.28); c*=1.-.5*min(1.,jn); dR=(b.g-.5)*.2;',
    aspal: 'c*=.88+.16*a.r; c*=.80+.35*b.g; c=mix(c,c*.7,smoothstep(.55,.8,m.g)*.6);',
    rumput: 'c=mix(vec3(.085,.17,.045),vec3(.20,.30,.085),clamp(m.g*.7+b.g*.45-.08,0.,1.)); c*=.84+.26*a.r; c=mix(c,vec3(.27,.23,.12),smoothstep(.66,.9,m.g*.5+b.g*.5)*.45);'
  };
  function tekstur(m, kind, world) { // tekstur diproyeksikan dari tiga arah menurut posisi, jadi tidak perlu peta UV
    m.onBeforeCompile = function (s) {
      s.uniforms.tN = { value: NOISE };
      s.vertexShader = 'varying vec3 vTp;varying vec3 vTn;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + (world ? 'vTp=(modelMatrix*vec4(position,1.)).xyz;vTn=mat3(modelMatrix)*normal;' : 'vTp=position;vTn=normal;'));
      s.fragmentShader = 'uniform sampler2D tN;varying vec3 vTp;varying vec3 vTn;float dR=0.,mK=1.;\n' + s.fragmentShader
        .replace('#include <color_fragment>', '#include <color_fragment>\n{vec3 n=abs(normalize(vTn));vec2 pu=n.y>.6?vTp.xz:(n.x>n.z?vTp.zy:vTp.xy);vec4 a=texture2D(tN,pu*.45),b=texture2D(tN,pu*.071);vec4 m=texture2D(tN,vTp.xz*.0113);vec3 c=diffuseColor.rgb;' + KIND[kind] + 'diffuseColor.rgb=c;}')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor+dR,.08,1.);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor*=mK;');
    };
    m.customProgramCacheKey = function () { return kind + (world ? 'w' : ''); };
    return m;
  }
  function langit() { // pantulan langit untuk logam
    var c = document.createElement('canvas'); c.width = 512; c.height = 256; var g = c.getContext('2d'), l = g.createLinearGradient(0, 0, 0, 256);
    [[0, '#6fa6d6'], [0.3, '#b4d4ec'], [0.47, '#f4f7f8'], [0.5, '#c9cbc4'], [0.56, '#8f918a'], [1, '#6c6e68']].forEach(function (q) { l.addColorStop(q[0], q[1]); }); g.fillStyle = l; g.fillRect(0, 0, 512, 256);
    g.fillStyle = 'rgba(255,255,255,.55)'; [[60, 70, 60], [180, 50, 80], [330, 78, 70], [450, 56, 50], [250, 96, 90]].forEach(function (q) { for (var i = 0; i < 7; i++) { g.beginPath(); g.ellipse(q[0] + (i - 3) * q[2] / 6, q[1] + (i % 2) * 6, q[2] / 4, 9, 0, 0, 7); g.fill(); } });
    g.fillStyle = '#fffbe8'; g.beginPath(); g.arc(140, 40, 16, 0, 7); g.fill(); g.fillStyle = 'rgba(70,74,72,.8)'; for (var i = 0; i < 14; i++) g.fillRect(i * 38 + 6, 112 - (i * 7 % 12), 12 + (i % 3) * 8, 24);
    var t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.encoding = THREE.sRGBEncoding;
    var pm = new THREE.PMREMGenerator(renderer), rt = pm.fromEquirectangular(t); langitTex = rt.texture; pm.dispose(); t.dispose();
  }
  function pelepah() { // pelepah sawit melengkung dengan anak daun
    var v = [], n = 11, i, L = 6.4; function P(t) { return [0.55 * L * t * (0.75 - t) * 1.0, L * (t - 0.12 * t * t)]; }
    for (i = 0; i < n; i++) { var a = P(i / n), b = P((i + 1) / n); v.push(-0.07, a[0], a[1], 0.07, a[0], a[1], 0, b[0], b[1]); var t = (i + 0.6) / n, c = P(t), w = 1.55 * Math.sin(Math.PI * Math.min(1, 0.16 + t * 0.8)) + 0.25; [-1, 1].forEach(function (k) { v.push(0, c[0], c[1], 0, c[0] + 0.02, c[1] + 0.42, k * w, c[0] - 0.38 * w, c[1] + 0.75); }); }
    var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); var m = g.attributes.normal; for (i = 0; i < m.count; i++) { if (m.getY(i) < 0) m.setXYZ(i, -m.getX(i), -m.getY(i), -m.getZ(i)); } return g;
  }
  function apiTex() { // nyala di pintu dapur boiler
    var c = document.createElement('canvas'); c.width = 128; c.height = 96; var g = c.getContext('2d'); g.fillStyle = '#1a0500'; g.fillRect(0, 0, 128, 96);
    for (var i = 0; i < 90; i++) { var x = (i * 53) % 128, y = 96 - ((i * 37) % 70), r = 8 + (i * 13) % 18, q = g.createRadialGradient(x, y, 1, x, y, r); q.addColorStop(0, i % 3 ? 'rgba(255,120,20,.42)' : 'rgba(255,214,110,.5)'); q.addColorStop(1, 'rgba(120,20,0,0)'); g.fillStyle = q; g.fillRect(0, 0, 128, 96); }
    g.fillStyle = '#080302'; for (i = 0; i < 5; i++) g.fillRect(14 + i * 24, 0, 3, 96); g.fillRect(0, 0, 128, 5); g.fillRect(0, 91, 128, 5); g.fillRect(0, 0, 5, 96); g.fillRect(123, 0, 5, 96);
    var t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; return t;
  }

  /* ---------- komponen mesin ---------- */
  var DK = 0x353b41, AL = { metalness: 0.62, roughness: 0.4 };
  function ibeam(x, z, h, s, id, y0) { y0 = y0 || 0; bx(s, h, s * 0.16, W, x, y0 + h / 2, z + s * 0.42, id); bx(s, h, s * 0.16, W, x, y0 + h / 2, z - s * 0.42, id); bx(s * 0.16, h, s * 0.7, W2, x, y0 + h / 2, z, id); }
  function hbeam(w, d, hgt, c, x, y, z, id) { // balok profil I, memanjang di x atau z
    if (w > d) { bx(w, hgt * 0.16, d, c, x, y + hgt * 0.42, z, id); bx(w, hgt * 0.16, d, c, x, y - hgt * 0.42, z, id); bx(w, hgt * 0.7, d * 0.18, c, x, y, z, id); }
    else { bx(w, hgt * 0.16, d, c, x, y + hgt * 0.42, z, id); bx(w, hgt * 0.16, d, c, x, y - hgt * 0.42, z, id); bx(w * 0.18, hgt * 0.7, d, c, x, y, z, id); }
  }
  function ring(x, y, z, R, n, ax, id, s) { s = s || 0.06; for (var i = 0; i < n; i++) { var a = i / n * Math.PI * 2, p = Math.cos(a) * R, q = Math.sin(a) * R; if (ax === 'x') cy(s, s * 3, G3, x, y + p, z + q, id, { ax: 'x', seg: 6 }); else if (ax === 'z') cy(s, s * 3, G3, x + q, y + p, z, id, { ax: 'z', seg: 6 }); else cy(s, s * 3, G3, x + p, y, z + q, id, { seg: 6 }); } }
  function flens(x, y, z, r, ax, id) { [-1, 1].forEach(function (k) { var d = k * 0.07; cy(r * 1.6, 0.09, G1, x + (ax === 'x' ? d : 0), y + (ax === 'y' ? d : 0), z + (ax === 'z' ? d : 0), id, { ax: ax, seg: 20, mm: AL }); }); ring(x, y, z, r * 1.32, 8, ax, id, 0.045); }
  function motor(x, y, z, s, id, ry, c) { // motor listrik bersirip; poros ke arah +x lokal
    pushM(x, y, z, ry || 0); var i, a; c = c || BL;
    cy(0.34 * s, 0.95 * s, c, 0, 0, 0, id, { ax: 'x', seg: 18 }); for (i = 0; i < 14; i++) { a = i / 14 * Math.PI * 2; bx(0.82 * s, 0.09 * s, 0.028 * s, c, 0, Math.cos(a) * 0.37 * s, Math.sin(a) * 0.37 * s, id, { rx: a }); }
    cy(0.39 * s, 0.24 * s, DK, -0.56 * s, 0, 0, id, { ax: 'x', seg: 18 }); for (i = 0; i < 4; i++) cy((0.32 - i * 0.075) * s, 0.02 * s, i % 2 ? DK : G2, -0.69 * s, 0, 0, id, { ax: 'x', seg: 16 });
    cy(0.38 * s, 0.1 * s, c, 0.5 * s, 0, 0, id, { ax: 'x', seg: 18 }); cy(0.09 * s, 0.5 * s, G2, 0.74 * s, 0, 0, id, { ax: 'x', seg: 10, mm: AL }); cy(0.19 * s, 0.2 * s, OR, 0.8 * s, 0, 0, id, { ax: 'x', seg: 12 });
    bx(0.32 * s, 0.24 * s, 0.32 * s, G1, 0.05 * s, 0.47 * s, 0, id); [-1, 1].forEach(function (k) { bx(0.8 * s, 0.08 * s, 0.16 * s, DK, 0, -0.42 * s, k * 0.3 * s, id); bx(0.1 * s, 0.2 * s, 0.1 * s, c, 0.28 * s, -0.33 * s, k * 0.26 * s, id); bx(0.1 * s, 0.2 * s, 0.1 * s, c, -0.28 * s, -0.33 * s, k * 0.26 * s, id); }); popM();
  }
  function motorV(x, y, z, s, id) { var i, a; cy(0.34 * s, 0.95 * s, BL, x, y, z, id, { seg: 18 }); for (i = 0; i < 14; i++) { a = i / 14 * Math.PI * 2; bx(0.09 * s, 0.82 * s, 0.028 * s, BL, x + Math.cos(a) * 0.37 * s, y, z + Math.sin(a) * 0.37 * s, id, { ry: -a }); } cy(0.4 * s, 0.22 * s, DK, x, y + 0.56 * s, z, id, { seg: 18 }); cy(0.42 * s, 0.1 * s, BL, x, y - 0.5 * s, z, id, { seg: 18 }); bx(0.3 * s, 0.32 * s, 0.24 * s, G1, x + 0.45 * s, y, z, id); }
  function gearbox(x, y, z, s, id, ry, c) { pushM(x, y, z, ry || 0); c = c || 0x4c7fd8; bx(0.9 * s, 0.75 * s, 0.7 * s, c, 0, 0, 0, id); bx(1.0 * s, 0.07 * s, 0.82 * s, c, 0, 0.02 * s, 0, id); for (var i = 0; i < 5; i++) bx(0.05 * s, 0.6 * s, 0.78 * s, c, (-0.36 + i * 0.18) * s, 0, 0, id); [-0.38, -0.13, 0.13, 0.38].forEach(function (k) { [-1, 1].forEach(function (q) { cy(0.03 * s, 0.14 * s, G3, k * s, 0.02 * s, q * 0.38 * s, id, { seg: 6 }); }); }); cy(0.12 * s, 0.1 * s, G2, 0, 0.42 * s, 0, id, { seg: 10 }); [-1, 1].forEach(function (q) { cy(0.2 * s, 0.1 * s, G2, q * 0.48 * s, 0, 0, id, { ax: 'x', seg: 14 }); }); bx(1.05 * s, 0.1 * s, 0.85 * s, DK, 0, -0.4 * s, 0, id); popM(); }
  function gauge(x, y, z, ax, id) { var d = ax === 'x' ? [1, 0] : [0, 1]; cy(0.22, 0.1, DK, x, y, z, id, { ax: ax, seg: 18 }); cy(0.19, 0.03, W, x + d[0] * 0.055, y, z + d[1] * 0.055, id, { ax: ax, seg: 18 }); bx(ax === 'x' ? 0.02 : 0.03, 0.15, ax === 'x' ? 0.03 : 0.02, RD, x + d[0] * 0.08, y + 0.05, z + d[1] * 0.08, id, ax === 'x' ? { rx: 0.7 } : { rz: 0.7 }); cy(0.04, 0.35, G2, x, y - 0.35, z, id, { seg: 6 }); }
  function manway(x, y, z, r, ax, id) { var s = ax === 'x' || ax === 'z' ? 1 : 1; cy(r * 1.18, 0.12, G2, x, y, z, id, { ax: ax, seg: 22, mm: AL }); var k = 0.11 * s, dx = ax === 'x' ? k : 0, dy = ax === 'y' ? k : 0, dz = ax === 'z' ? k : 0; cy(r, 0.1, G1, x + dx, y + dy, z + dz, id, { ax: ax, seg: 22, mm: AL }); ring(x + dx, y + dy, z + dz, r * 1.08, 12, ax, id, 0.035); tor(r * 0.28, 0.025, DK, x + dx * 2, y + dy * 2, z + dz * 2, id, { ax: ax === 'z' ? 'z' : ax, seg: 12 }); }
  function panel(x, z, w, id, ry, y0) { // lemari kontrol: pintu, layar, lampu, tombol, kisi udara
    pushM(x, y0 || 0, z, ry || 0); var n = Math.max(1, Math.round(w / 0.9)), i, j; bx(w, 0.14, 0.6, DK, 0, 0.17, 0, id); bx(w, 1.95, 0.55, 0xc7ccd0, 0, 1.2, 0, id); bx(w + 0.08, 0.06, 0.63, G2, 0, 2.2, 0, id);
    for (i = 0; i < n; i++) { var px = -w / 2 + (i + 0.5) * w / n, pw = w / n; bx(0.02, 1.8, 0.02, DK, px + pw / 2 - 0.01, 1.2, 0.28, id); bx(0.04, 0.24, 0.05, DK, px + pw * 0.38, 1.15, 0.3, id); bx(pw * 0.6, 0.3, 0.02, 0x16324a, px, 1.78, 0.285, id); bx(pw * 0.5, 0.03, 0.02, 0x6fe0a0, px, 1.82, 0.297, id); [RD, YE, GR].forEach(function (c, q) { cy(0.04, 0.05, c, px - 0.16 + q * 0.16, 1.46, 0.3, id, { ax: 'z', seg: 10 }); }); for (j = 0; j < 4; j++) bx(pw * 0.5, 0.025, 0.02, DK, px, 0.45 + j * 0.08, 0.285, id); bx(0.16, 0.12, 0.02, YE, px, 1.2, 0.285, id); } popM();
  }
  function pump(x, z, s, id, ry, y0) { pushM(x, y0 || 0, z, ry || 0); bx(2.3 * s, 0.16, 0.8 * s, DK, 0, 0.12, 0, id); motor(-0.5 * s, 0.2 + 0.46 * s, 0, 0.95 * s, id); cy(0.36 * s, 0.26 * s, OR, 0.62 * s, 0.2 + 0.46 * s, 0, id, { ax: 'x', seg: 20 }); cy(0.2 * s, 0.3 * s, OR, 0.86 * s, 0.2 + 0.46 * s, 0, id, { ax: 'x', seg: 14 }); cy(0.25 * s, 0.06, G1, 1.02 * s, 0.2 + 0.46 * s, 0, id, { ax: 'x', seg: 14 }); cy(0.13 * s, 0.55 * s, OR, 0.62 * s, 0.2 + 0.85 * s, 0.18 * s, id, { seg: 12 }); cy(0.22 * s, 0.06, G1, 0.62 * s, 0.2 + 1.13 * s, 0.18 * s, id, { seg: 14 }); popM(); }
  function grate(w, d, x, y, z, id) { // lantai kisi
    var i, n = Math.round(w / 0.35), m = Math.round(d / 0.35); for (i = 0; i <= n; i++) bx(0.05, 0.07, d, G2, x - w / 2 + i * w / n, y, z, id); for (i = 0; i <= m; i++) bx(w, 0.05, 0.05, G2, x, y, z - d / 2 + i * d / m, id); [-1, 1].forEach(function (k) { bx(w, 0.18, 0.08, YE, x, y - 0.02, z + k * d / 2, id); bx(0.08, 0.18, d, YE, x + k * w / 2, y - 0.02, z, id); });
  }
  function tbs(r, c, x, y, z, id) { // tandan buah
    var g = new THREE.SphereGeometry(r, 16, 12); lumpy(g, r); g.scale(1, 0.82, 1.3); put(g, c, x, y, z, id, { ry: x * 7 + z * 3, rx: z * 2 });
  }
  function lumpy(g, r) { var p = g.attributes.position, v = new THREE.Vector3(); for (var i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); var k = 1 + 0.17 * Math.sin(v.x / r * 9.1 + 1) * Math.sin(v.y / r * 8.3) * Math.sin(v.z / r * 9.7 + 2) * 0.9 + 0.05 * Math.sin(v.x / r * 19) * Math.sin(v.y / r * 17 + 1) * Math.sin(v.z / r * 21); p.setXYZ(i, v.x * k, v.y * k, v.z * k); } g.computeVertexNormals(); }
  function sprocket(x, y, z, r, id) { cy(r, 0.12, DK, x, y, z, id, { ax: 'x', seg: 24 }); for (var i = 0; i < 18; i++) { var a = i / 18 * Math.PI * 2; bx(0.1, 0.12, 0.1, DK, x, y + Math.cos(a) * r, z + Math.sin(a) * r, id, { rx: a }); } cy(r * 0.3, 0.2, G2, x, y, z, id, { ax: 'x', seg: 14 }); }
  function garis(w, d, x, z, id) { bx(w, 0.02, d, YE, x, 0.225, z, id, { nc: true }); }
  function slab(w, d, x, z, c, y, hgt) { var m = new THREE.Mesh(new THREE.BoxGeometry(w, hgt || 0.03, d), tekstur(new THREE.MeshStandardMaterial({ color: c, roughness: 0.92 }), 'beton', true)); m.position.set(x, y, z); m.receiveShadow = true; scene.add(m); return m; }

  /* ---------- mesin ---------- */
  var SY = 1.5; // sumbu tabung sterilizer: rel lori lurus dengan rel di dalam tabung
  function sterilizerVessel(zz) {
    var X0 = 24, X1 = 52, r = 1.4, y = SY, L2 = X1 - X0, cx = (X0 + X1) / 2, i;
    cy(r, L2, 0xf2f4f5, cx, y, zz, 'steri', { ax: 'x', mm: ST }); cy(r - 0.02, 0.06, 0x14171a, X0 - 0.03, y, zz, 'steri', { ax: 'x' }); cy(r + 0.12, 0.3, G2, X0 + 0.1, y, zz, 'steri', { ax: 'x', mm: ST }); dome(r, 0xf2f4f5, X1, y, zz, 'steri', { ax: 'x+', mm: ST });
    [-10, -3.3, 3.3, 10].forEach(function (k) { tor(r + 0.02, 0.07, G2, cx + k, y, zz, 'steri', { ax: 'x', seg: 36 }); bx(0.6, 0.8, 2.5, G1, cx + k, 0.5, zz, 'steri'); bx(1.4, 0.2, 2.9, W2, cx + k, 0.16, zz, 'steri'); });
    [[X1 + 0.35, 1]].forEach(function (d) {
      cy(r + 0.18, 0.38, G1, d[0], y, zz, 'steri', { ax: 'x', mm: ST }); tor(r + 0.05, 0.1, G2, d[0] - d[1] * 0.2, y, zz, 'steri', { ax: 'x', seg: 36 });
      for (i = 0; i < 18; i++) { var a = i / 18 * Math.PI * 2; cy(0.09, 0.3, G3, d[0] + d[1] * 0.1, y + Math.cos(a) * (r + 0.02), zz + Math.sin(a) * (r + 0.02), 'steri', { ax: 'x', seg: 6 }); }
      cy(0.2, 0.3, BL, d[0] + d[1] * 0.3, y, zz, 'steri', { ax: 'x', seg: 10 }); tor(0.55, 0.05, BL, d[0] + d[1] * 0.46, y, zz, 'steri', { ax: 'x', seg: 18 });
      bx(0.08, 0.1, 1.1, BL, d[0] + d[1] * 0.46, y, zz, 'steri'); bx(0.08, 1.1, 0.1, BL, d[0] + d[1] * 0.46, y, zz, 'steri');
      bx(0.2, 0.2, 0.9, G2, d[0] + d[1] * 0.1, y + r + 0.15, zz - 0.8, 'steri');
    });
    cy(0.32, 0.9, G1, 40, y + r + 0.4, zz, 'steri', { seg: 12 }); cy(0.4, 0.14, G2, 40, y + r + 0.9, zz, 'steri', { seg: 12 }); // katup pengaman
    cy(0.26, 0.12, W, 31, y + r + 0.1, zz + 0.7, 'steri', { seg: 18 }); cy(0.27, 0.05, BL, 31, y + r + 0.13, zz + 0.7, 'steri', { seg: 18 }); // manometer
    run([[28, 6.0, zz], [28, y + r + 0.1, zz]], 0.24, G2, 'steri'); valve(28, 5.2, zz, 'steri', OR); flens(28, y + r + 0.35, zz, 0.24, 'y', 'steri');
    for (i = 1; i < 14; i++) cy(r + 0.018, 0.07, G1, X0 + i * 2, y, zz, 'steri', { ax: 'x', seg: 36, mm: AL }); bx(L2, 0.03, 0.12, G1, cx, y + r + 0.005, zz + 0.3, 'steri', { mm: AL }); // selubung isolasi
    [33, 46].forEach(function (x) { cy(0.2, 0.55, G1, x, y + r + 0.2, zz - 0.3, 'steri', { seg: 14 }); cy(0.3, 0.07, G2, x, y + r + 0.45, zz - 0.3, 'steri', { seg: 14 }); cy(0.16, 0.6, RD, x, y + r + 0.78, zz - 0.3, 'steri', { seg: 12 }); ln([x, y + r + 0.85, zz - 0.3], [x, y + r + 0.95, zz - 0.9], 0.09, G2, 'steri', {}); }); // katup pengaman
    gauge(36, y + r + 0.6, zz + 0.5, 'z', 'steri'); manway(43.5, y + r - 0.02, zz, 0.42, 'y', 'steri');
    run([[26, 0.42, zz + 1.35], [51, 0.42, zz + 1.35]], 0.1, G2, 'steri'); [27, 34.5, 42, 49.5].forEach(function (x) { ln([x, 0.42, zz + 1.35], [x, 0.75, zz + 1.05], 0.08, G2, 'steri', {}); sp(0.13, BL, x, 0.55, zz + 1.25, 'steri', { seg: 8 }); }); // pipa kondensat
    for (i = 0; i < 24; i++) { var ab = i / 24 * Math.PI * 2; cy(0.055, 0.16, G3, X0 + 0.28, y + Math.cos(ab) * (r + 0.07), zz + Math.sin(ab) * (r + 0.07), 'steri', { ax: 'x', seg: 6 }); }
  }
  function screwPress(x, z) {
    var i; cy(0.72, 3.2, G1, x, 1.9, z - 0.2, 'press', { ax: 'z', mm: ST }); for (i = 0; i < 9; i++) cy(0.78, 0.09, i % 4 ? G2 : 0x4c7fd8, x, 1.9, z - 1.6 + i * 0.36, 'press', { ax: 'z', seg: 28, mm: AL }); // sangkar press
    [-1.75, 1.45].forEach(function (k) { cy(0.92, 0.16, G2, x, 1.9, z + k, 'press', { ax: 'z', seg: 28 }); ring(x, 1.9, z + k + 0.05, 0.82, 14, 'z', 'press', 0.05); });
    cy(0.7, 1.2, 0x8d979f, x, 1.9, z + 2.2, 'press', { ax: 'z', r2: 0.3, mm: AL }); [-0.42, 0.42].forEach(function (k) { cy(0.17, 1.1, OR, x + k * 1.75, 2.3, z + 2.2, 'press', { ax: 'z', seg: 14 }); cy(0.08, 0.8, G1, x + k * 1.75, 2.3, z + 3.0, 'press', { ax: 'z', seg: 10, mm: AL }); }); bx(1.9, 0.35, 0.16, DK, x, 2.3, z + 3.4, 'press'); // silinder hidrolik
    gearbox(x, 1.9, z - 2.55, 1.35, 'press', Math.PI / 2); motor(x, 1.9, z - 4.2, 1.15, 'press', -Math.PI / 2); bx(1.4, 1.05, 3.6, LT, x, 0.72, z - 3.4, 'press');
    bx(1.4, 0.18, 4.6, DK, x, 0.95, z + 0.5, 'press'); [-1.3, 0.4, 2.1].forEach(function (k) { bx(1.2, 0.7, 0.2, G2, x, 0.6, z + k, 'press'); }); bx(1.0, 0.1, 3.0, G1, x, 1.08, z - 0.1, 'press', { rz: 0.06 });
    gauge(x + 0.95, 2.9, z - 1.4, 'z', 'press'); ln([x + 0.95, 2.6, z - 1.4], [x + 0.75, 2.3, z + 1.7], 0.03, DK, 'press', { seg: 6 });
  }
  function clarTank(x, z, r, h) {
    cy(r, h, 0xf3f5f6, x, h / 2, z, 'clar', { mm: ST }); cy(r + 0.05, h * 0.2, G1, x, h * 0.1, z, 'clar'); dome(r, 0xf3f5f6, x, h, z, 'clar', { k: 0.3 }); tor(r + 0.03, 0.07, BL, x, h * 0.6, z, 'clar', { ax: 'y', seg: 32 });
    cy(0.3, 0.7, G2, x, h + 0.55, z, 'clar', { seg: 10 }); hrail(x - 1.2, z - 0.1, x + 1.2, z - 0.1, h + 0.5, W, 'clar'); ladder(x + r + 0.1, 0.2, h, z + 0.4, YE, 'clar', true); [0.25, 0.42, 0.78].forEach(function (f) { cy(r + 0.02, 0.06, G2, x, h * f, z, 'clar', { seg: 40, mm: AL }); }); gearbox(x, h + 1.0, z, 0.9, 'clar', 0); motorV(x, h + 1.85, z, 0.8, 'clar'); manway(x - 0.9, 1.7, z + Math.sqrt(r * r - 0.81) + 0.02, 0.38, 'z', 'clar'); bx(0.16, h * 0.7, 0.1, DK, x + 0.9, h * 0.5, z + Math.sqrt(r * r - 0.81) + 0.1, 'clar'); bx(0.07, h * 0.62, 0.05, 0xe39a2c, x + 0.9, h * 0.48, z + Math.sqrt(r * r - 0.81) + 0.17, 'clar'); cy(r * 0.8, 0.05, G1, x, h + r * 0.24, z, 'clar', { seg: 30 });
  }
  function cpoTank(x, z, r, h) {
    cy(r, h, 0xf5f6f7, x, h / 2, z, 'tank', { mm: ST, seg: 40 }); cy(r + 0.06, 0.8, OR, x, 0.4, z, 'tank', { seg: 40 }); cy(r + 0.06, 0.45, OR, x, h - 0.2, z, 'tank', { seg: 40 }); dome(r, 0xf5f6f7, x, h, z, 'tank', { k: 0.12, seg: 40 });
    [0.3, 0.55, 0.78].forEach(function (f) { tor(r + 0.03, 0.06, G2, x, h * f, z, 'tank', { ax: 'y', seg: 40 }); });
    for (var a = 0; a < 6.3; a += 0.8) bx(0.05, 0.7, 0.05, W, x + Math.cos(a) * (r * 0.78), h + 0.5, z + Math.sin(a) * (r * 0.78), 'tank');
    tor(r * 0.78, 0.035, W, x, h + 0.95, z, 'tank', { ax: 'y', seg: 30 }); cy(0.5, 0.25, G1, x + r * 0.3, h + r * 0.1 + 0.15, z, 'tank', { seg: 14 });
    tankStairs(x, z, r, h, 0.3, 'tank', YE); manway(x - 2.2, 1.6, z + Math.sqrt(r * r - 4.84) + 0.05, 0.55, 'z', 'tank'); [0.15, 0.42, 0.67].forEach(function (f) { cy(r + 0.02, 0.05, G1, x, h * f, z, 'tank', { seg: 48, mm: AL }); });
    for (var ts = 0; ts < 5; ts++) for (var tp2 = 0; tp2 < 9; tp2++) { var ta2 = (tp2 + (ts % 2) * 0.5) / 9 * Math.PI * 2; bx(0.05, h * 0.18, 0.04, G1, x + Math.cos(ta2) * (r + 0.01), h * (0.12 + ts * 0.19), z + Math.sin(ta2) * (r + 0.01), 'tank', { ry: -ta2 }); } // garis las pelat
    bx(0.5, h * 0.8, 0.08, W, x + 0.6, h * 0.5, z + r + 0.1, 'tank'); for (ts = 0; ts < 16; ts++) bx(ts % 4 ? 0.2 : 0.36, 0.05, 0.03, DK, x + 0.6, h * (0.14 + ts * 0.047), z + r + 0.16, 'tank'); bx(0.6, 0.12, 0.1, RD, x + 0.6, h * 0.62, z + r + 0.18, 'tank'); [[-1.5, 1.2], [1.8, -1.4]].forEach(function (q) { cy(0.16, 0.7, G2, x + q[0], h + 0.8, z + q[1], 'tank', { seg: 10 }); cy(0.34, 0.16, G1, x + q[0], h + 1.2, z + q[1], 'tank', { seg: 14 }); });
    run([[x - r - 0.3, 0.9, z], [x - r - 2.2, 0.9, z], [x - r - 2.2, 0.9, z + 6]], 0.28, G2, 'tank'); valve(x - r - 1.0, 0.9, z, 'tank', BL);
  }
  /* ---------- stasiun baru (bangunan terbuka: lantai, tiang, rangka atap; atap bisa ditampilkan) ---------- */
  function lori(x, z, full) {
    bx(2.7, 0.3, 1.35, G3, x, 0.78, z, 'lori'); [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(function (o) { bx(0.08, 1.2, 0.08, G2, x + o[0] * 1.3, 1.4, z + o[1] * 0.64, 'lori'); cy(0.22, 0.12, 0x2b3036, x + o[0] * 1.0, 0.4, z + o[1] * 0.78, 'lori', { ax: 'z', seg: 10 }); });
    bx(2.65, 0.06, 0.06, G2, x, 1.98, z + 0.64, 'lori'); bx(2.65, 0.06, 0.06, G2, x, 1.98, z - 0.64, 'lori'); bx(2.6, 0.5, 0.05, G1, x, 1.0, z + 0.66, 'lori'); bx(2.6, 0.5, 0.05, G1, x, 1.0, z - 0.66, 'lori');
    [-1.3, 1.3].forEach(function (k) { bx(0.05, 0.9, 1.25, G1, x + k, 1.45, z, 'lori'); bx(0.4, 0.12, 0.16, DK, x + k * 1.1, 0.72, z, 'lori'); }); [-0.9, -0.45, 0, 0.45, 0.9].forEach(function (k) { [-1, 1].forEach(function (q) { bx(0.06, 1.0, 0.05, G2, x + k, 1.45, z + q * 0.68, 'lori'); }); }); [1.3, 1.65].forEach(function (y) { [-1, 1].forEach(function (q) { bx(2.6, 0.09, 0.03, G1, x, y, z + q * 0.66, 'lori'); }); });
    if (full) { var cs = [0xc9501a, 0x7a2a10, 0xd9822b]; for (var i = 0; i < 13; i++) tbs(0.33, cs[i % 3], x - 0.84 + (i % 5) * 0.42, 1.5 + (i > 9 ? 0.55 : i > 4 ? 0.28 : 0), z + ((i % 2) ? 0.3 : -0.3) * (i > 9 ? 0.4 : 1), 'lori'); }
  }
  function sortasiStation() {
    steelFrame(-32, 22, 10, 6, 4.4, 'sortasi');
    bx(7.5, 0.9, 1.5, G1, -32, 0.65, 22, 'sortasi'); bx(7.7, 0.1, 1.7, W, -32, 1.15, 22, 'sortasi'); [[-3, 0.6], [-1, 0.6], [1.2, 0.6], [3, 0.6]].forEach(function (q, i) { sp(0.4, [0xc9501a, 0x7a2a10, 0xd9822b, 0xe0651f][i], -32 + q[0], 1.5, 22, 'sortasi', { s: [1, 0.8, 1.4], seg: 7 }); });
    bx(1.4, 1.0, 1.0, BL, -35.3, 0.7, 23.8, 'sortasi'); bx(1.4, 1.0, 1.0, OR, -28.8, 0.7, 20.2, 'sortasi');
  }
  function rampDoorsAndTrack() {
    for (var i = 0; i < 17; i++) { bx(0.22, 1.1, 0.5, BL, 3.12, 0.95, 8.35 + i * 0.7, 'ramp'); bx(0.5, 0.12, 0.5, G2, 3.4, 0.36, 8.35 + i * 0.7, 'ramp', { rz: -0.4 }); }
    [10.8, 14, 17.2].forEach(function (zz, k) {
      for (var j = 0; j < 25; j++) bx(0.12, 0.1, 2.0, G3, 4.0 + j * 1.0, 0.2, zz, 'lori'); [-0.5, 0.5].forEach(function (o) { bx(24.8, 0.1, 0.1, G2, 16.4, 0.34, zz + o, 'lori'); });
      if (k !== 1) [8.8, 12.4, 16, 19.6].forEach(function (x, m) { lori(x, zz, m !== 3); });
    });
    // jalur silang transfer carriage: dari rel ramp ke rel sterilizer
    [-0.55, 0.55].forEach(function (o) { bx(0.1, 0.1, 31, G2, 28 + o, 0.34, 25.4, 'lori'); }); for (i = 0; i < 28; i++) bx(2.2, 0.08, 0.14, G3, 28, 0.2, 10.2 + i * 1.1, 'lori');
    bx(4, 3, 3.2, W, 31.5, 1.5, 25.4, 'lori'); bx(4.4, 0.3, 3.6, BL, 31.5, 3.2, 25.4, 'lori');
  }
  function steriRails() {
    [10.8, 14, 17.2].forEach(function (zz, k) {
      for (var j = 0; j < 20; j++) bx(0.12, 0.1, 2.0, G3, 4.0 + j * 1.0, 0.2, zz, 'lori'); [-0.5, 0.5].forEach(function (o) { bx(20, 0.1, 0.1, G2, 14, 0.34, zz + o, 'lori'); });
    });
    [12.4, 15.6].forEach(function (zz) { cy(0.4, 1.5, G3, 19.2, 0.95, zz, 'lori', { seg: 12 }); cy(0.55, 0.12, BL, 19.2, 1.75, zz, 'lori', { seg: 14 }); bx(0.9, 0.8, 0.8, BL, 17.9, 0.55, zz, 'lori'); });
  }
  /* ---------- lori berjalan: ramp > transfer carriage > masuk sterilizer ---------- */
  var TR = null, TC = 4.5, NL = 5, NA = NL * 2, TB = NA * TC + 9, LANE = [3.2, 0, -3.2]; // dua tabung bekerja bersamaan (jalur 0 dan 1), jalur 2 tidak dipakai. Selama 45 menit merebus (45 detik di sini), NA lori berikutnya disusun di depan pintu
  function buildTrain() {
    var part = function (fn) { var g = new THREE.Group(); beginCol(); fn(); flush(g); g.rotation.y = TH; scene.add(g); return g; };
    TR = { t: TC * 4 + 0.4, car: [], set: [], door: [] };
    for (var i = 0; i < 6 + NA; i++) (i < 6 ? TR.car : TR.set).push(part(function () { lori(0, 0, true); }));
    TR.cg = part(function () { bx(2.7, 0.16, 2.5, BL, 0, 0.3, 0, 'lori'); [-0.5, 0.5].forEach(function (o) { bx(2.7, 0.06, 0.1, G2, 0, 0.4, o, 'lori'); }); [-1, 1].forEach(function (a) { [-0.9, 0.9].forEach(function (b) { cy(0.17, 0.14, G3, a * 0.55, 0.3, b, 'lori', { ax: 'x', seg: 10 }); }); }); bx(0.7, 0.8, 1.0, OR, -1.75, 0.6, 0, 'lori'); });
    for (i = 0; i < 3; i++) TR.door.push(part(function () { // engsel di tepi, pintu membuka ke luar
      var r = 1.4, z0 = 1.55; cy(r + 0.16, 0.34, G1, -0.2, SY, z0, 'steri', { ax: 'x', mm: ST }); dome(r, 0xf2f4f5, -0.34, SY, z0, 'steri', { ax: 'x-', mm: ST }); tor(r + 0.05, 0.09, G2, -0.06, SY, z0, 'steri', { ax: 'x', seg: 36 });
      for (var q = 0; q < 14; q++) { var a = q / 14 * Math.PI * 2; cy(0.09, 0.3, G3, -0.32, SY + Math.cos(a) * r, z0 + Math.sin(a) * r, 'steri', { ax: 'x', seg: 6 }); }
      cy(0.14, 2.4, BL, -0.1, SY, 0, 'steri', { seg: 10 }); [-0.75, 0.75].forEach(function (k) { bx(0.16, 0.28, 1.3, 0x4c7fd8, -0.42, SY + k, 0.55, 'steri'); cy(0.2, 0.34, DK, -0.1, SY + k, 0, 'steri', { seg: 12 }); }); tor(0.42, 0.05, RD, -1.2, SY, z0, 'steri', { ax: 'x', seg: 20 }); [0, 1.05, 2.1].forEach(function (a2) { bx(0.05, 0.05, 0.8, RD, -1.2, SY, z0, 'steri', { rx: a2 }); }); cy(0.09, 0.3, G2, -1.08, SY, z0, 'steri', { ax: 'x', seg: 10 }); bx(0.03, 0.34, 0.6, YE, -1.0, SY - 0.75, z0, 'steri', { rz: -0.5 });
    }));
    moveTrain(0);
  }
  function moveTrain(dt) {
    if (!TR) return; TR.t += dt;
    var c0 = TR.t % TB, j = Math.min(NA, Math.floor(c0 / TC)), stack = j < NA, c = stack ? (c0 - j * TC) * 6 / TC : c0 - NA * TC, p1 = LANE[j % 2];
    TR.cook = stack ? 45 - c0 / (NA * TC) * 45 : 0; TR.n = j; TR.c = c;
    var sm = function (a, e) { var u = Math.max(0, Math.min(1, (c - a) / (e - a))); return u * u * (3 - 2 * u); };
    var put3 = function (g, t, p) { var w = Wv(t, 0, p); g.position.set(w[0], 0, w[2]); };
    // tahap 1: transfer carriage bolak-balik, menyusun lori di depan sterilizer
    var pc = !stack ? 22 : 22 + (p1 - 22) * (c < 3.6 ? sm(1.3, 3) : 1 - sm(4.2, 5.8));
    put3(TR.cg, -34, pc);
    // tahap 2: jalur penuh, pintu dibuka, semua lori masuk bersama, pintu ditutup
    var push = stack ? 0 : 19.5 * sm(1.9, 6.4), open = stack ? 0 : sm(0, 1.8) * (1 - sm(6.6, 8.6));
    TR.set.forEach(function (g, k) {
      var slot = -18.9 - 2.9 * Math.floor(k / 2), pk = LANE[k % 2]; g.visible = k <= j && !(!stack && c > 8.6);
      if (k < j) put3(g, slot + push, pk);
      else if (k === j) { if (c < 3) put3(g, -25.5 - 8.5 * sm(0, 1.2), c < 1.3 ? 22 : pc); else put3(g, -34 + (slot + 34) * sm(3, 4.7), p1); }
    });
    // antrean di bawah pintu ramp maju satu tempat setiap ada lori yang diambil
    TR.car.forEach(function (g, k) { put3(g, -25.5 + 3.6 * (k + 1 - (stack ? sm(0.6, 2.4) : 1)), 22); });
    TR.door.forEach(function (d, k) { put3(d, -14, LANE[k] - 1.55); d.rotation.y = TH - (k < 2 ? open : 0) * 1.78; });
  }
  function hoistStation() { // hoisting crane (2) dan auto feeder (2)
    [12.4, 15.6].forEach(function (zz) {
      bx(8.2, 0.34, 0.34, BL, 56.6, 6.8, zz, 'hoist'); bx(8.2, 0.1, 0.9, G1, 56.6, 7.0, zz, 'hoist');
      bx(1.2, 0.6, 1.1, W, 55.2, 6.2, zz, 'hoist'); bx(1.3, 0.35, 1.2, OR, 55.2, 5.8, zz, 'hoist'); ln([54.8, 5.7, zz - 0.35], [54.8, 3.9, zz - 0.35], 0.04, G3, 'hoist', { seg: 5 }); ln([55.6, 5.7, zz - 0.35], [55.6, 3.9, zz - 0.35], 0.04, G3, 'hoist', { seg: 5 }); cy(0.34, 0.9, 0x4c7fd8, 55.2, 6.35, zz, 'hoist', { ax: 'z', seg: 18 }); motor(54.2, 6.35, zz, 0.7, 'hoist'); [-0.45, 0.45].forEach(function (k) { [-0.3, 0.3].forEach(function (q) { cy(0.16, 0.1, DK, 55.2 + k, 6.72, zz + q, 'hoist', { ax: 'z', seg: 14 }); }); }); bx(1.5, 0.12, 0.2, DK, 55.2, 3.85, zz - 0.35, 'hoist'); [-0.65, 0.65].forEach(function (k) { ln([55.2 + k, 3.8, zz - 0.35], [55.2 + k * 1.9, 2.05, zz - 0.35], 0.035, DK, 'hoist', { seg: 6 }); }); ln([56.6, 6.1, zz + 0.6], [56.6, 2.4, zz + 0.6], 0.025, DK, 'hoist', { seg: 5 }); bx(0.16, 0.45, 0.14, YE, 56.6, 2.2, zz + 0.6, 'hoist');
      lori(55.2, zz, true); cy(0.5, 1.3, G1, 58.6, 3.2, zz, 'hoist', { r2: 1.4 }); bx(2.6, 0.2, 2.6, BL, 58.6, 3.95, zz, 'hoist'); bx(1.1, 1.8, 1.1, W, 58.6, 1.6, zz, 'hoist'); motor(57.4, 1.3, zz + 0.9, 0.7, 'hoist'); for (var hq = 0; hq < 5; hq++) bx(2.3, 0.05, 0.05, DK, 58.6, 4.08, zz - 0.9 + hq * 0.45, 'hoist');
      [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(function (o) { bx(0.16, 3.2, 0.16, G2, 58.6 + o[0] * 1.2, 1.6, zz + o[1] * 1.2, 'hoist'); });
    });
    bx(0.9, 0.8, 8.8, BL, 60.0, 2.8, 14, 'hoist'); for (var i = 0; i < 7; i++) bx(0.95, 0.06, 0.2, W, 60.0, 3.25, 10.8 + i * 1.07, 'hoist'); [10.8, 14, 17.2].forEach(function (zz) { ln([60.0, 2.6, zz], [61.1, 3.3, zz], 0.3, G2, 'hoist', { seg: 8 }); });
  }
  function thresherStation() {
    steelFrame(62.9, 14, 14.0, 12.4, 8.4, 'thresh');
    [10.8, 14, 17.2].forEach(function (zz) {
      for (var dj = 0; dj < 30; dj++) { var da = dj / 30 * Math.PI * 2; bx(5.3, 0.13, 0.07, 0xb9bfc4, 63.8, 3.4 + Math.cos(da) * 1.36, zz + Math.sin(da) * 1.36, 'thresh', { rx: da, mm: AL }); } // drum berjeruji
      cy(0.13, 6.6, G2, 63.8, 3.4, zz, 'thresh', { ax: 'x', seg: 14, mm: AL }); [61.6, 63.0, 64.6, 66.0].forEach(function (x) { for (var q = 0; q < 4; q++) bx(0.08, 2.6, 0.1, G2, x, 3.4, zz, 'thresh', { rx: q * Math.PI / 4 }); });
      [61.1, 66.5].forEach(function (x) { tor(1.36, 0.11, G3, x, 3.4, zz, 'thresh', { ax: 'x', seg: 36 }); bx(0.5, 0.42, 0.55, DK, x + (x < 63 ? -0.45 : 0.45), 3.4, zz, 'thresh'); bx(0.3, 3.0, 0.45, W2, x + (x < 63 ? -0.45 : 0.45), 1.7, zz, 'thresh'); });
      for (dj = 0; dj < 9; dj++) tbs(0.36, [0x8a3a16, 0xb9561c, 0x6d4a2a][dj % 3], 61.8 + dj * 0.52, 2.35 + (dj % 2) * 0.25, zz + ((dj * 7) % 5 - 2) * 0.22, 'thresh');
      bx(5.4, 0.12, 2.5, G1, 63.8, 1.72, zz, 'thresh', { rx: 0.0 }); [-1, 1].forEach(function (k) { bx(5.4, 1.0, 0.07, G1, 63.8, 2.15, zz + k * 1.52, 'thresh', { rx: k * 0.35 }); }); // bak penampung brondolan
      sprocket(67.25, 3.4, zz, 0.75, 'thresh'); sprocket(67.25, 1.75, zz + 0.1, 0.3, 'thresh'); [-1, 1].forEach(function (k) { ln([67.25, 3.4, zz + k * 0.74], [67.25, 1.75, zz + 0.1 + k * 0.3], 0.045, DK, 'thresh', { seg: 5 }); });
      [62.3, 63.8, 65.3].forEach(function (x) { tor(1.44, 0.075, BL, x, 3.4, zz, 'thresh', { ax: 'x', seg: 36 }); });
      [62.2, 65.4].forEach(function (x) { [-1, 1].forEach(function (k) { bx(0.22, 1.7, 0.22, G1, x, 0.95, zz + k * 1.1, 'thresh'); }); hbeam(0.24, 2.4, 0.26, G1, x, 1.55, zz, 'thresh'); }); gearbox(68.1, 1.75, zz + 0.1, 1.0, 'thresh'); motor(69.5, 1.8, zz + 0.1, 0.95, 'thresh', Math.PI); bx(2.9, 1.1, 1.2, LT, 68.7, 0.75, zz + 0.1, 'thresh');
      cy(0.3, 1.0, G2, 63.8, 1.35, zz, 'thresh', { r2: 0.6, seg: 10 }); ln([66.4, 2.4, zz], [68.4, 1.5, zz], 0.28, G2, 'thresh', { seg: 8 });
    });
    bx(1.3, 10.6, 1.3, 0xf2f4f5, 63.8, 5.5, 5.8, 'thresh'); bx(1.5, 0.35, 1.5, BL, 63.8, 10.9, 5.8, 'thresh'); motor(65.3, 10.3, 5.8, 1.0, 'thresh', Math.PI); [2, 4.4, 6.8, 9.2].forEach(function (y) { bx(0.7, 0.9, 0.05, G2, 63.8, y, 6.47, 'thresh'); ring(63.8, y, 6.5, 0.42, 8, 'z', 'thresh', 0.03); }); ladder(62.9, 0.2, 10.6, 6.5, YE, 'thresh', true); bx(1.5, 0.9, 1.5, G1, 63.8, 0.5, 6.6, 'thresh');
    for (var k = 0; k < 4; k++) bx(1.4, 0.1, 1.4, G2, 63.8, 2.5 + k * 2.4, 5.8, 'thresh');
    bx(1.5, 1.7, 2.0, 0x4c7fd8, 68.8, 1.7, 19.4, 'thresh'); panel(58.2, 20.3, 1.8, 'thresh', 0, 0.2); cy(0.5, 1.8, G3, 68.8, 1.9, 19.4, 'thresh', { ax: 'z', seg: 14 });
    hrail(56.2, 20.0, 69.4, 20.0, 0.2, W, 'thresh');
  }
  function pressStation() {
    steelFrame(52, 1.25, 12, 11.6, 9.0, 'press');
    [47.8, 50.6, 53.4, 56.2].forEach(function (x) { digesterS(x, 0.8); screwPress(x, 1.0); cy(0.3, 0.9, G2, x, 2.55, 0.8, 'press', { seg: 8 }); });
    grate(11.4, 1.5, 52, 4.0, -1.35, 'press'); hrail(46.3, -2.1, 57.7, -2.1, 4.0, YE, 'press'); stairs(45.4, 0.2, 2.2, 45.4, 4.0, -1.4, 0.9, YE, 'press'); panel(58.6, 4.6, 2.2, 'press', -Math.PI / 2, 0.2); garis(12, 0.12, 52, 6.2, 'press');
    bx(11.4, 0.22, 0.7, BL2, 52, 0.5, -1.9, 'press'); bx(11.4, 0.5, 0.08, W, 52, 0.7, -2.27, 'press'); bx(11.4, 0.5, 0.08, W, 52, 0.7, -1.53, 'press');
    bx(2.4, 3.6, 2.4, W, 44.6, 1.8, 5.2, 'press'); bx(2.5, 0.2, 2.5, BL, 44.6, 3.7, 5.2, 'press'); cy(0.35, 2.4, 0xf2f4f5, 44.6, 5.0, 5.2, 'press', { r2: 1.1 }); cy(0.2, 1.6, G2, 44.6, 6.8, 5.2, 'press', { seg: 8 });
    pump(42.4, 5.2, 1.2, 'press', Math.PI, 0.1);
  }
  function digesterS(x, z) {
    var i; cy(1.2, 3.4, 0xe9ecee, x, 4.6, z, 'press', { mm: ST, seg: 36 }); cy(1.3, 0.12, G1, x, 6.32, z, 'press', { seg: 36, mm: AL }); ring(x, 6.36, z, 1.24, 20, 'y', 'press', 0.04); cy(1.2, 0.1, G1, x, 6.42, z, 'press', { seg: 36, mm: AL });
    [3.0, 3.85, 4.7, 5.55].forEach(function (y) { cy(1.235, 0.08, G2, x, y, z, 'press', { seg: 36, mm: AL }); }); for (i = 0; i < 8; i++) { var a = i / 8 * Math.PI * 2 + 0.2; bx(0.05, 3.2, 0.09, G1, x + Math.cos(a) * 1.21, 4.6, z + Math.sin(a) * 1.21, 'press', { ry: -a, mm: AL }); }
    gearbox(x, 6.95, z, 1.25, 'press', Math.PI / 2, BL); motorV(x, 7.95, z, 1.0, 'press'); manway(x, 4.4, z - 1.22, 0.36, 'z', 'press'); gauge(x + 0.55, 5.2, z - 1.2, 'z', 'press'); bx(0.7, 0.6, 0.7, G1, x + 1.3, 5.9, z, 'press');
    run([[x - 1.3, 3.4, z + 0.5], [x - 1.3, 6.9, z + 0.5]], 0.07, G2, 'press'); valve(x - 1.3, 3.6, z + 0.5, 'press', RD); cy(0.45, 0.5, G2, x, 2.75, z, 'press', { seg: 20, r2: 0.95 });
  }
  function silo2(x, z) {
    cy(0.35, 2.2, 0xf2f4f5, x, 3.6, z, 'kernel', { r2: 1.5, mm: ST }); cy(1.5, 3.4, 0xf2f4f5, x, 6.4, z, 'kernel', { mm: ST }); dome(1.5, 0xf2f4f5, x, 8.1, z, 'kernel', { k: 0.35 }); tor(1.52, 0.07, BL, x, 6.0, z, 'kernel', { ax: 'y', seg: 28 });
    [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(function (o) { ln([x + o[0] * 1.1, 4.6, z + o[1] * 1.1], [x + o[0] * 0.9, 0.2, z + o[1] * 0.9], 0.1, G2, 'kernel', { seg: 6 }); });
  }
  function kernelStation() {
    steelFrame(52, -10, 10.4, 9.6, 9.0, 'kernel');
    cy(0.8, 4.6, 0xdfe6ee, 52, 1.9, -7.2, 'kernel', { ax: 'x', mm: ST }); dome(0.8, 0xdfe6ee, 49.7, 1.9, -7.2, 'kernel', { ax: 'x-' }); dome(0.8, 0xdfe6ee, 54.3, 1.9, -7.2, 'kernel', { ax: 'x+' }); [50.8, 53.2].forEach(function (x) { tor(0.82, 0.06, BL, x, 1.9, -7.2, 'kernel', { ax: 'x' }); bx(0.4, 1.0, 1.2, G1, x, 0.5, -7.2, 'kernel'); });
    [50.0, 51.4, 52.6, 54.0].forEach(function (x) { cy(0.825, 0.07, G2, x, 1.9, -7.2, 'kernel', { ax: 'x', seg: 28, mm: AL }); }); [-0.45, 0.45].forEach(function (k) { [50.8, 53.2].forEach(function (x) { cy(0.17, 0.3, DK, x, 1.12, -7.2 + k, 'kernel', { ax: 'x', seg: 12 }); }); }); gearbox(55.6, 1.5, -7.2, 0.8, 'kernel'); motor(56.7, 1.5, -7.2, 0.8, 'kernel', Math.PI); manway(52, 2.72, -7.2, 0.26, 'y', 'kernel');
    run([[47.6, 3.7, -9.2], [47.6, 8.2, -9.2], [49.4, 8.6, -7.6]], 0.34, G1, 'kernel'); cy(0.85, 0.6, 0x4c7fd8, 48.6, 0.9, -11.4, 'kernel', { ax: 'z', seg: 24 }); motor(48.6, 0.95, -10.3, 0.75, 'kernel', Math.PI / 2); ladder(55.7, 0.2, 8.0, -12.2, YE, 'kernel', true); panel(53.6, -5.6, 1.8, 'kernel', 0, 0.2); [50, 54].forEach(function (x) { [5.2, 6.8, 7.6].forEach(function (y) { cy(1.52, 0.05, G2, x, y, -12.2, 'kernel', { seg: 32, mm: AL }); }); manway(x, 6.6, -10.7, 0.32, 'z', 'kernel'); });
    cy(0.3, 3.0, 0xf2f4f5, 47.6, 2.2, -9.2, 'kernel', { r2: 1.0, mm: ST }); bx(1.7, 1.8, 1.7, BL, 52, 1.0, -9.9, 'kernel'); silo2(50, -12.2); silo2(54, -12.2);
    run([[47.6, 3.7, -9.2], [47.6, 4.6, -9.2], [50, 4.6, -12.2]], 0.2, G2, 'kernel'); run([[52, 1.9, -9.9], [52, 4.0, -11.0]], 0.2, G2, 'kernel');
  }
  function fireDoor(cx) {
    var fd = new THREE.Mesh(new THREE.BoxGeometry(5.0, 3.2, 0.25), furnaceMat); fd.position.copy(tp(cx, 2.2, -16.4)); fd.rotation.y = ta(); fd.userData.id = 'boiler'; fd.castShadow = true; scene.add(fd); pickables.push(fd);
    [-2.4, 0, 2.4].forEach(function (k) { var pk = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.1, 0.14), furnaceMat); pk.position.copy(tp(cx + k, 7.0, -16.5)); pk.rotation.y = ta(); scene.add(pk); var fr = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.5, 0.1), new THREE.MeshStandardMaterial({ color: 0x2c333a, roughness: 0.7 })); fr.position.copy(tp(cx + k, 7.0, -16.55)); fr.rotation.y = ta(); fr.castShadow = true; scene.add(fr); });
    var pk2 = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.5, 0.14), furnaceMat); pk2.position.copy(tp(cx, 0.9, -16.45)); pk2.rotation.y = ta(); scene.add(pk2);
  }
  function boilerUnit(cx, side, up) {
    var cz = -22, bw = 8.6, chx = cx + side * (bw / 2 + 6.5), fanx = cx + side * (bw / 2 + 4.6), sx = cx + side * (bw / 2 + 1.4);
    bx(bw, 9, 11, 0xd9dbd9, cx, 4.5, cz, 'boiler');
    for (var bi = 0; bi < 26; bi++) { [cx - bw / 2 - 0.02, cx + bw / 2 + 0.02].forEach(function (x) { bx(0.07, 8.6, 0.16, 0xc6cac9, x, 4.6, cz - 5.3 + bi * 0.424, 'boiler', { mm: AL }); }); } // selubung bergelombang
    for (bi = 0; bi < 21; bi++) if (Math.abs(bi - 10) > 0) bx(0.16, 2.5, 0.07, 0xc6cac9, cx - 4.1 + bi * 0.41, 4.75, cz + 5.52, 'boiler', { mm: AL });
    [-3.6, 3.6].forEach(function (k) { [1.9, 7.9].forEach(function (y) { bx(0.8, 0.95, 0.12, DK, cx + k, y, cz + 5.62, 'boiler'); bx(0.62, 0.76, 0.08, G2, cx + k, y, cz + 5.7, 'boiler'); bx(0.08, 0.3, 0.1, RD, cx + k + 0.22, y, cz + 5.78, 'boiler'); }); });
    gauge(cx - 1.2, 8.35, cz + 5.75, 'z', 'boiler'); gauge(cx + 1.2, 8.35, cz + 5.75, 'z', 'boiler'); bx(0.14, 1.5, 0.16, DK, cx + 3.4, 10.8, cz + 0.9, 'boiler'); bx(0.06, 1.2, 0.04, 0x7fd0e8, cx + 3.4, 10.8, cz + 1.0, 'boiler'); // gelas penduga
    [-3.3, -1.5, 0.3, 2.1].forEach(function (k) { cy(1.175, 0.09, G2, cx + k, 10.8, cz, 'boiler', { ax: 'x', seg: 36, mm: AL }); }); [-2.6, 1.6].forEach(function (k) { bx(0.5, 0.9, 2.2, DK, cx + k, 9.75, cz, 'boiler'); }); manway(cx + 3.86, 10.8, cz, 0.36, 'x', 'boiler');
    for (bi = 0; bi < 9; bi++) ln([cx - 3.4 + bi * 0.72, 9.4, cz + 2.6], [cx - 3.4 + bi * 0.72, 10.5, cz + 1.05], 0.09, 0x9b8f84, 'boiler', { seg: 8, mm: AL }); // pipa air
    grate(bw + 0.4, 1.3, cx, 4.66, cz + 6.15, 'boiler'); panel(cx + side * 3.0, -13.4, 2.6, 'boiler', 0, 0.2); run([[cx - side * 3.9, 0.7, cz + 6.6], [cx - side * 3.9, 9.9, cz + 6.6], [cx - side * 3.9, 9.9, cz + 1.0]], 0.13, 0x4c7fd8, 'boiler'); valve(cx - side * 3.9, 1.6, cz + 6.6, 'boiler', RD); pump(cx - side * 2.6, cz + 8.6, 1.0, 'boiler', 0, 0.2); bx(bw + 0.4, 0.4, 11.4, OR, cx, 9.2, cz, 'boiler'); bx(bw + 0.2, 0.3, 11.2, G1, cx, 0.15, cz, 'boiler');
    [3, 6.2].forEach(function (y) { bx(bw + 0.2, 0.18, 11.2, G1, cx, y, cz, 'boiler'); });
    [1.5, 4.5, 7.5].forEach(function (y) { bx(bw + 0.4, 0.22, 0.12, G1, cx, y, cz + 5.58, 'boiler'); bx(0.12, 0.22, 11.3, G1, cx + bw / 2 + 0.08, y, cz, 'boiler'); bx(0.12, 0.22, 11.3, G1, cx - bw / 2 - 0.08, y, cz, 'boiler'); });
    cy(1.15, 7.4, 0xdde3e8, cx - 0.5, 10.8, cz, 'boiler', { ax: 'x', mm: ST }); dome(1.15, 0xdde3e8, cx - 4.2, 10.8, cz, 'boiler', { ax: 'x-', mm: ST }); dome(1.15, 0xdde3e8, cx + 3.2, 10.8, cz, 'boiler', { ax: 'x+', mm: ST });
    [-2.3, -0.5, 1.3].forEach(function (k) { cy(0.12, 0.9, G2, cx + k, 12.1, cz, 'boiler', { seg: 8 }); cy(0.2, 0.18, G3, cx + k, 12.6, cz, 'boiler', { seg: 8 }); });
    ladder(cx - bw / 2 + 0.7, 0.2, 9.4, cz + 5.7, G2, 'boiler', true); hrail(cx - bw / 2 - 0.2, cz + 6.5, cx + bw / 2 + 0.2, cz + 6.5, 4.6, W, 'boiler'); bx(bw + 0.4, 0.12, 1.3, G1, cx, 4.55, cz + 6.15, 'boiler'); stairs(sx, 0.1, cz + 10.5, sx, 4.55, cz + 6.1, 1.1, W, 'boiler');
    bx(6.6, 2.2, 2.2, G1, cx + side * (bw / 2 + 3.1), 5.0, cz, 'boiler'); cy(2.0, 1.6, G2, fanx, 4.5, -22.2, 'boiler', { ax: 'z', mm: ST }); bx(2.2, 3.2, 2.2, G1, fanx, 1.6, -22.2, 'boiler'); cy(0.8, 1.0, BL, fanx, 4.5, -20.8, 'boiler', { ax: 'z', seg: 14 }); bx(1.6, 0.9, 1.8, LT, fanx, 0.6, -18.7, 'boiler'); motor(fanx, 1.55, -18.7, 1.2, 'boiler', Math.PI / 2); for (var fq = 0; fq < 5; fq++) tor(2.0 - fq * 0.02, 0.05, G3, fanx, 4.5, -22.95 + fq * 0.37, 'boiler', { ax: 'z', seg: 30 }); [0, 1.57].forEach(function (a) { bx(0.12, 3.6, 0.1, G3, fanx, 4.5, -21.35, 'boiler', { rz: a }); });
    bx(2.4, 2.6, 4.2, G1, (fanx + chx) / 2, 1.4, -24.2, 'boiler'); bx(2.6, 2.4, 2.6, G1, chx, 1.2, -26, 'boiler'); cy(1.6, 31, W, chx, 16.5, -26, 'boiler', { r2: 0.95, mm: ST });
    [[8, 0.06], [16, 0.04], [24, 0.02]].forEach(function (b) { tor(1.62 - b[0] * 0.021, 0.08, G2, chx, b[0], -26, 'boiler', { ax: 'y', seg: 28 }); });
    cy(1.0, 1.4, OR, chx, 29.2, -26, 'boiler', { r2: 0.96 }); cy(0.96, 1.4, W, chx, 27.8, -26, 'boiler', { r2: 0.98 }); cy(0.98, 1.4, OR, chx, 26.4, -26, 'boiler', { r2: 1.0 }); cy(0.9, 0.5, G3, chx, 32.2, -26, 'boiler', { seg: 20 }); cy(0.04, 2.2, G3, chx, 33.5, -26, 'boiler', { seg: 5 });
    ladder(chx, 0.5, 31.5, -24.3, G2, 'boiler', true); [14, 24].forEach(function (y) { tor(2.3, 0.04, W, chx, y + 1, -26, 'boiler', { ax: 'y', seg: 24 }); tor(2.3, 0.03, W, chx, y + 0.5, -26, 'boiler', { ax: 'y', seg: 24 }); cy(2.25, 0.12, G1, chx, y, -26, 'boiler'); });
    for (var yb = 4; yb < 30; yb += 4) { var rad = 1.6 - 0.65 * (yb - 1) / 31; ln([chx, yb, -26 + rad], [chx, yb, -24.3], 0.03, G2, 'boiler', { seg: 5 }); }
    bx(3.2, 3.0, 2.6, 0xe9ecef, cx + 0.5, 4.0, -13.8, 'boiler'); bx(3.4, 0.2, 2.8, OR, cx + 0.5, 5.6, -13.8, 'boiler'); [-1, 1].forEach(function (k) { bx(0.7, 0.7, 2.4, G2, cx + 0.5 + k, 5.6, -15.6, 'boiler', { rx: 0.35 }); cy(0.4, 0.5, G3, cx + 0.5 + k, 6.4, -16.3, 'boiler', { seg: 10 }); });
    run([[cx - 2.5, 12.1, cz], [cx - 2.5, up, cz], [28, up, cz]], 0.42, 0, null, { mt: pipeMat }); if (up > 13.7) run([[28, up, cz], [28, 13.6, cz]], 0.42, 0, null, { mt: pipeMat });
    fireDoor(cx); // bingkai, engsel, dan gagang pintu dapur
    [[0, 3.95, 5.6, 0.3], [0, 0.5, 5.6, 0.22]].forEach(function (q) { bx(q[2], q[3], 0.4, DK, cx + q[0], q[1], -16.36, 'boiler'); }); [-2.65, 2.65, 0].forEach(function (k) { bx(k ? 0.3 : 0.14, 3.4, 0.42, DK, cx + k, 2.2, -16.34, 'boiler'); }); [-1.2, 1.2].forEach(function (k) { bx(0.5, 0.12, 0.14, RD, cx + k, 2.1, -16.1, 'boiler'); }); [1.1, 3.3].forEach(function (y) { [-2.6, 2.6].forEach(function (k) { cy(0.12, 0.5, G2, cx + k, y, -16.08, 'boiler', { seg: 10 }); }); });
  }

  var corrC = null;
  function corrTex(rep, rows) { // seng bergelombang: alur, sambungan lembar, noda karat
    if (!corrC) { corrC = document.createElement('canvas'); corrC.width = 1024; corrC.height = 1024; var g = corrC.getContext('2d'), i; g.scale(2, 2); for (i = 0; i < 512; i++) { var v = 0.5 + 0.5 * Math.sin(i / 512 * Math.PI * 2 * 20), k = Math.round(168 + v * 62); g.fillStyle = 'rgb(' + k + ',' + (k + 1) + ',' + (k + 1) + ')'; g.fillRect(i, 0, 1, 512); }
      for (i = 0; i < 5; i++) { g.fillStyle = 'rgba(20,24,28,' + (0.04 + (i * 37 % 10) / 90) + ')'; g.fillRect(i * 102.4, 0, 102.4, 512); g.fillStyle = 'rgba(30,34,38,.55)'; g.fillRect(i * 102.4, 0, 2, 512); }
      [0, 256].forEach(function (y) { g.fillStyle = 'rgba(25,28,32,.5)'; g.fillRect(0, y, 512, 4); g.fillStyle = 'rgba(60,64,68,.8)'; for (i = 0; i < 20; i++) g.fillRect(i * 25.6 + 6, y + 9, 4, 4); });
      for (i = 0; i < 46; i++) { var x = (i * 97) % 512, y2 = (i * 151) % 512, l = 40 + (i * 29) % 130, q = g.createLinearGradient(0, y2, 0, y2 + l); q.addColorStop(0, 'rgba(142,74,34,' + (0.16 + (i % 5) * 0.06) + ')'); q.addColorStop(1, 'rgba(142,74,34,0)'); g.fillStyle = q; g.fillRect(x, y2, 5 + (i % 4) * 6, l); } }
    var t = new THREE.CanvasTexture(corrC); t.encoding = THREE.sRGBEncoding; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rows || 1); t.anisotropy = renderer.capabilities.getMaxAnisotropy(); return t;
  }
  function roofPlane(x0, x1, zc, yc, depth, ang, color) { // bidang atap bergelombang, dimiringkan terhadap sumbu x
    var len = x1 - x0 + 1.4, mat = new THREE.MeshStandardMaterial({ color: color ? 0xe2e6e9 : 0xf0f2f3, roughness: 0.5, metalness: 0.45, map: corrTex(len / 8, depth / 9) });
    var m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.18, depth), mat); m.position.copy(tp((x0 + x1) / 2, yc, zc)); m.quaternion.setFromEuler(new THREE.Euler(ang, ta(), 0, 'YXZ')); m.castShadow = true; m.receiveShadow = true; m.visible = roofOn; scene.add(m); roofs.push(m); return m;
  }
  function gableRoof(x0, x1, z0, z1, eave, ridge) {
    var zc = (z0 + z1) / 2, hw = (z1 - z0) / 2, rise = ridge - eave, sl = Math.hypot(hw, rise) + 0.9, a = Math.atan2(rise, hw);
    roofPlane(x0, x1, zc + hw / 2, eave + rise / 2, sl, a); roofPlane(x0, x1, zc - hw / 2, eave + rise / 2, sl, -a);
    var rd = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 1.6, 0.3, 0.7), new THREE.MeshStandardMaterial({ color: 0x7e868e, roughness: 0.6, metalness: 0.3 })); rd.position.copy(tp((x0 + x1) / 2, ridge + 0.1, zc)); rd.quaternion.setFromEuler(new THREE.Euler(0, ta(), 0, 'YXZ')); rd.castShadow = true; rd.visible = roofOn; scene.add(rd); roofs.push(rd);
    // kolom dan balok tepi
    var n = Math.max(2, Math.round((x1 - x0) / 6) + 1), i;
    for (i = 0; i < n; i++) { var px = x0 + i * (x1 - x0) / (n - 1); [z0, z1].forEach(function (zq) { ibeam(px, zq, eave, 0.48, null); bx(1.0, 0.45, 1.0, LT, px, 0.22, zq, null); bx(0.8, 0.1, 0.8, G2, px, 0.48, zq, null); }); }
    hbeam(x1 - x0, 0.28, 0.44, BL2, (x0 + x1) / 2, eave, z0, null); hbeam(x1 - x0, 0.28, 0.44, BL2, (x0 + x1) / 2, eave, z1, null);
  }
  function mainBuilding() { // satu gedung produksi: atap bertingkat, mengikuti foto acuan
    bx(62, 0.14, 53.5, LT, 42, 0.12, -5.5, null);
    gableRoof(19, 72, 6.5, 21.5, 8.8, 11.8); // sterilizer, hoisting, thresher
    gableRoof(38, 70, -14.5, 6.5, 11.5, 14.8); // press dan stasiun inti
    gableRoof(46, 74, -32, -14.5, 7.4, 10.4); // klarifikasi
    gableRoof(10, 34, -26.5, 4.5, 14.5, 18.6); // boiler dan ruang mesin
    // atap samping yang lebih rendah di sisi tenggara (seperti teras pada foto)
    roofPlane(19, 72, 23.6, 7.4, Math.hypot(4.2, 2.8) + 0.6, Math.atan2(2.8, 4.2), 0xb9bfc5);
    var n = 9, i; for (i = 0; i < n; i++) { var px = 19 + i * 53 / (n - 1); bx(0.4, 6.0, 0.4, W, px, 3.0, 25.7, null); } bx(53, 0.28, 0.35, BL2, 45.5, 6.0, 25.7, null);
    [[45.5, 20.9], [45.5, 6.95]].forEach(function (q) { garis(50, 0.14, q[0], q[1], null); }); [[20.4, 4.9], [53.6, -14.9]].forEach(function (q) { bx(0.3, 0.9, 0.3, RD, q[0], 1.2, q[1], null); });
    [[6.95, 6.6], [-14.1, 9.4]].forEach(function (q) { bx(q[0] > 0 ? 50 : 30, 0.06, 0.5, G2, q[0] > 0 ? 45.5 : 54, q[1], q[0], null); [-0.16, 0, 0.16].forEach(function (k) { bx(q[0] > 0 ? 50 : 30, 0.07, 0.08, k ? DK : 0x8a4b2a, q[0] > 0 ? 45.5 : 54, q[1] + 0.07, q[0] + k, null); }); }); // baki kabel
    // papan tulisan seperti di foto acuan
    var sc3 = document.createElement('canvas'); sc3.width = 1024; sc3.height = 128; var sg = sc3.getContext('2d'); sg.fillStyle = '#23272b'; sg.fillRect(0, 0, 1024, 128); sg.fillStyle = '#f2c230'; sg.font = '400 74px "Titan One", Fredoka, sans-serif'; sg.textAlign = 'center'; sg.textBaseline = 'middle'; sg.fillText('PABRIK KELAPA SAWIT', 512, 68);
    var sm = new THREE.Mesh(new THREE.PlaneGeometry(20, 2.5), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc3), toneMapped: false })); sm.position.copy(tp(46, 7.1, 21.62)); sm.rotation.y = ta(); scene.add(sm);
  }
  function steamMain() {
    run([[28, 13.6, -22], [28, 13.6, 14], [28, 6.0, 14]], 0.42, 0, null, { mt: pipeMat });
    run([[28, 6.0, 10.8], [28, 6.0, 17.2]], 0.3, G2, 'steri'); [-1, 1].forEach(function (s2) { run([[28, 6.0, 14], [28, 6.0, 14 + s2 * 3.2]], 0.26, 0, null, { mt: pipeMat }); });
    run([[28, 13.6, -5.4], [28, 5.0, -5.4], [44.8, 5.0, -5.4]], 0.34, 0, null, { mt: pipeMat });
    [-16, -8, 0, 6].forEach(function (z2) { bx(0.3, 13.2, 0.3, W, 28, 6.6, z2, null); bx(1.0, 0.2, 0.3, G1, 28, 13.1, z2, null); });
    valve(28, 10.6, 8, 'boiler', OR);
  }
  function turbineHall() {
    var cz = -5;
    steelFrame(37.5, cz, 18.4, 8.8, 6.2, 'power');
    [31.8, 37.6, 43.4].forEach(function (x0) {
      cy(0.85, 2.6, 0xdfe6ee, x0 - 1.2, 1.9, cz - 0.4, 'power', { ax: 'x', mm: ST }); dome(0.85, 0xdfe6ee, x0 - 2.5, 1.9, cz - 0.4, 'power', { ax: 'x-' }); bx(1.3, 1.0, 1.2, G2, x0 + 0.6, 1.1, cz - 0.4, 'power'); bx(2.0, 1.5, 1.6, BL, x0 + 2.0, 1.2, cz - 0.4, 'power');
      for (var i = 0; i < 5; i++) bx(0.1, 1.3, 1.7, BL2, x0 + 1.2 + i * 0.38, 1.2, cz - 0.4, 'power'); bx(5.4, 0.35, 1.9, LT, x0 + 0.2, 0.35, cz - 0.4, 'power');
      bx(2.7, 0.14, 2.0, G1, x0 - 1.2, 1.9, cz - 0.4, 'power', { mm: AL }); [-1, 1].forEach(function (k) { for (var tq = 0; tq < 8; tq++) cy(0.05, 0.34, G3, x0 - 2.35 + tq * 0.33, 1.92, cz - 0.4 + k * 0.92, 'power', { seg: 6 }); }); [x0 - 2.1, x0 - 1.2, x0 - 0.3].forEach(function (x) { cy(0.88, 0.1, G2, x, 1.9, cz - 0.4, 'power', { ax: 'x', seg: 32, mm: AL }); });
      cy(0.3, 0.6, 0x4c7fd8, x0 - 2.9, 1.9, cz - 0.4, 'power', { ax: 'x', seg: 16 }); gauge(x0 - 1.8, 3.1, cz + 0.4, 'z', 'power'); gauge(x0 - 0.6, 3.1, cz + 0.4, 'z', 'power'); gearbox(x0 + 0.55, 1.75, cz - 0.4, 1.2, 'power'); cy(0.62, 0.6, BL, x0 + 3.25, 1.35, cz - 0.4, 'power', { ax: 'x', seg: 20 }); bx(0.7, 0.45, 0.5, G1, x0 + 2.0, 2.15, cz - 0.4, 'power');
      ln([x0 - 0.3, 1.1, cz + 0.6], [x0 + 2.8, 1.1, cz + 0.6], 0.06, 0xb87333, 'power', { mm: AL }); ln([x0 - 0.3, 0.95, cz + 0.6], [x0 + 2.8, 0.95, cz + 0.6], 0.06, 0xb87333, 'power', { mm: AL });
      ln([x0 - 1.2, 5.0, cz - 0.4], [x0 - 1.2, 2.75, cz - 0.4], 0.26, G2, 'power', { seg: 8 }); valve(x0 - 1.2, 3.6, cz - 0.4, 'power', RD);
    });
    [-6, -4.4, -2.8, -1.2, 0.4, 2.0].forEach(function (k) { panel(37.5 + k * 1.2 + 1.0, cz - 3.7, 1.8, 'power', 0, 0.2); });
    run([[46.6, 5.0, -5.4], [46.6, 0.9, -5.4]], 0.2, G2, 'power');
  }
  function vtank(x, z, r, h, c, id) {
    cy(r, h, 0xf3f5f6, x, h / 2, z, id || 'clar', { mm: ST }); dome(r, 0xf3f5f6, x, h, z, id || 'clar', { k: 0.3 }); tor(r + 0.03, 0.06, c || BL, x, h * 0.62, z, id || 'clar', { ax: 'y', seg: 28 }); cy(r + 0.04, 0.35, G1, x, 0.18, z, id || 'clar'); cy(0.18, 0.5, G2, x, h + 0.5, z, id || 'clar', { seg: 8 }); [0.33, 0.85].forEach(function (f) { cy(r + 0.02, 0.05, G2, x, h * f, z, id || 'clar', { seg: 32, mm: AL }); }); manway(x, h * 0.36, z + r + 0.02, 0.26, 'z', id || 'clar'); motorV(x, h + 0.95, z, 0.6, id || 'clar'); gauge(x + 0.55, h * 0.75, z + Math.sqrt(r * r - 0.3) + 0.12, 'z', id || 'clar');
  }
  function klarStation() {
    var cz = -2;
    steelFrame(12, cz, 25, 14, 7.0, 'clar');
    [22.5, 20].forEach(function (x) { bx(2.0, 0.9, 1.4, BL, x, 1.2, 3.2, 'clar'); bx(1.8, 0.12, 1.2, G3, x, 1.7, 3.2, 'clar'); bx(2.1, 0.12, 1.5, W, x, 1.8 + 0.1, 3.2, 'clar'); [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(function (o) { cy(0.1, 0.5, G2, x + o[0] * 0.8, 0.5, 3.2 + o[1] * 0.55, 'clar', { seg: 6 }); }); });
    vtank(17, 3.2, 1.5, 3.0, OR); vtank(13.4, 3.2, 1.5, 3.0, BL); vtank(9.6, 3.2, 1.2, 2.6, BL); vtank(5.9, 3.2, 1.4, 3.2, OR);
    cy(0.25, 2.2, W, 2.0, 1.3, 3.2, 'clar', { r2: 0.9, seg: 16 }); cy(0.9, 1.0, G1, 2.0, 3.0, 3.2, 'clar', { seg: 16 }); cy(0.2, 1.4, G2, 2.0, 4.0, 3.2, 'clar', { seg: 8 });
    clarTank(21, cz, 2.3, 5.2); clarTank(15.5, cz, 2.3, 5.2); vtank(10.8, cz, 1.4, 3.4, OR); vtank(7.4, cz, 1.4, 3.4, OR); vtank(3.8, cz, 1.2, 2.8, BL); vtank(1.2, cz, 1.2, 2.8, BL);
    [22, 19.2, 16.4].forEach(function (x) { cy(0.95, 4.4, 0xf3f5f6, x, 2.2, -6.4, 'clar', { mm: ST }); dome(0.95, 0xf3f5f6, x, 4.4, -6.4, 'clar'); tor(0.97, 0.05, BL, x, 3.2, -6.4, 'clar', { ax: 'y', seg: 24 }); bx(0.9, 0.7, 0.8, G1, x, 0.4, -7.6, 'clar'); cy(0.25, 0.9, G3, x, 0.9, -7.6, 'clar', { seg: 10 }); ln([x, 4.9, -6.4], [x, 4.9, -8.6], 0.12, G2, 'clar', { seg: 8 }); });
    [11.5, 8].forEach(function (x) { bx(1.7, 1.3, 1.7, 0x4c7fd8, x, 0.85, -6.4, 'clar'); ring(x, 2.0, -6.4, 0.78, 14, 'y', 'clar', 0.045); cy(0.82, 0.1, G2, x, 1.95, -6.4, 'clar', { seg: 26, mm: AL }); motor(x, 0.95, -4.95, 0.9, 'clar', Math.PI / 2); gauge(x - 0.5, 2.6, -5.8, 'z', 'clar'); cy(0.7, 0.8, W, x, 1.9, -6.4, 'clar', { seg: 18 }); dome(0.7, W, x, 2.3, -6.4, 'clar', { k: 0.6 }); bx(0.7, 0.8, 0.7, G3, x + 1.3, 0.6, -6.4, 'clar'); });
    [4.5, 2.2].forEach(function (x) { pump(x, -6.4, 0.95, 'clar', 0, 0.2); });
    run([[24.0, 3.0, -4.2], [0.8, 3.0, -4.2]], 0.24, G2, 'clar'); [24, 12, 0.8].forEach(function (x) { bx(0.2, 3.0, 0.2, G1, x, 1.5, -4.2, 'clar'); });
    [21, 15.5, 10.8, 7.4, 3.8, 1.2].forEach(function (x, i) { var r = i < 2 ? 2.3 : i < 4 ? 1.4 : 1.2; ln([x, 3.0, -4.2], [x, 3.0, cz - r], 0.12, G2, 'clar', { seg: 6 }); });
    [22, 19.2, 16.4].forEach(function (x) { ln([x, 3.0, -4.2], [x, 3.0, -6.4 + 0.95], 0.12, G2, 'clar', { seg: 6 }); });
    valve(18, 3.0, -4.2, 'clar', BL); valve(8, 3.0, -4.2, 'clar', BL); panel(13.6, 5.2, 2.6, 'clar', Math.PI, 0.2); pump(18.4, 0.9, 0.9, 'clar', 0, 0.2); pump(12.8, 0.9, 0.9, 'clar', 0, 0.2);
  }
  function basin(x, z, w, d, c, id) { bx(w + 0.7, 0.9, 0.5, W, x, 0.45, z + d / 2 + 0.2, id); bx(w + 0.7, 0.9, 0.5, W, x, 0.45, z - d / 2 - 0.2, id); bx(0.5, 0.9, d + 0.9, W, x - w / 2 - 0.2, 0.45, z, id); bx(0.5, 0.9, d + 0.9, W, x + w / 2 + 0.2, 0.45, z, id); bx(w, 0.06, d, c, x, 0.5, z, id, { mm: { metalness: 0.2, roughness: 0.15 } }); }
  function build() {
    winMat = new THREE.MeshStandardMaterial({ color: 0x9db4c9, emissive: 0xffd58a, emissiveIntensity: 0, roughness: 0.15, metalness: 0.35 });
    roofMat = new THREE.MeshStandardMaterial({ color: 0xcfe2f4, transparent: true, opacity: 0.16, roughness: 0.3, depthWrite: false });
    pipeMat = tekstur(new THREE.MeshStandardMaterial({ color: 0xd5d8da, emissive: 0xff7a1c, emissiveIntensity: 0, metalness: 0.72, roughness: 0.36 }), 'logam');
    roofSolid = new THREE.MeshStandardMaterial({ color: 0xf6f7f8, roughness: 0.85 }); roofTrim = new THREE.MeshStandardMaterial({ color: BL2, roughness: 0.7 });
    furnaceMat = new THREE.MeshStandardMaterial({ color: 0x3a3f45, emissive: 0x000000, roughness: 0.6, emissiveMap: apiTex() });
    var dm = new THREE.Object3D(), i;
    var ground = new THREE.Mesh(new THREE.PlaneGeometry(2200, 2200), tekstur(new THREE.MeshStandardMaterial({ color: 0x8fb56a, roughness: 1 }), 'rumput', true)); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
    slab(300, 150, 0, 2, 0xb9b5a9, 0.06, 0.12); slab(302, 152, 0, 2, 0xb4bcc4, 0.02, 0.04);
    var RD = 0x5b6063;
    // ---- jalan (mengikuti denah): bundaran, akses ke kantor dan timbangan
    rseg(-150, -58, -2, -58, 10); rseg(4, -58, 150, -58, 10); rseg(-14, -58, -14, -49, 8); rseg(12, -58, 30, -7, 8); rseg(30, -7, 100, -7, 7); rseg(-13, -35, -4, -5, 6); rseg(-4, -5, 30, -7, 6); rseg(-97, -58, -97, -44, 6); rseg(30, -7, 30, 40, 6);
    disc(-14, -35, 14, RD); disc(-14, -35, 7, 0xe3ecdc, 0.15, 0.12); disc(30, -7, 6, RD); disc(30, -7, 2.6, 0xc9dff0, 0.17, 0.14);
    var rp = []; for (var q = 0; q < TPATH.length; q += 2) rp.push(TPATH[q]); for (q = 0; q < rp.length - 1; q++) if (Math.hypot(rp[q + 1][0] - rp[q][0], rp[q + 1][1] - rp[q][1]) < 40) rseg(rp[q][0], rp[q][1], rp[q + 1][0], rp[q + 1][1], 9.5);
    for (q = 1; q < rp.length - 1; q++) if (Math.hypot(rp[q + 1][0] - rp[q][0], rp[q + 1][1] - rp[q][1]) < 40 && Math.abs(Math.sin(Math.atan2(rp[q + 1][1] - rp[q][1], rp[q + 1][0] - rp[q][0]) - Math.atan2(rp[q][1] - rp[q - 1][1], rp[q][0] - rp[q - 1][0]))) > 0.01) disc(rp[q][0], rp[q][1], 4.75, 0x5b6063, 0.15);
    rseg(135, 62, 20, 62, 9.5);
    beginCol();
    for (i = 0; i < 40; i++) { bx(1.4, 0.03, 0.2, W, -146 + i * 3.6, 0.2, -58, null, { nc: true }); bx(1.4, 0.03, 0.2, W, 6 + i * 3.6, 0.2, -58, null, { nc: true }); }
    // bundaran dengan air mancur bintang
    [0, 1, 2, 3].forEach(function (k) { bx(1.2, 2.6, 0.5, BL, -14, 1.3, -35, 'umum', { ry: k * 0.785 }); }); sp(1.2, 0xc9dff0, -14, 2.8, -35, 'umum', { seg: 12 });
    // ---- pos jaga
    [[12, -53.5], [-17, -53.5], [122, 56], [-6, 62]].forEach(function (q2) { bx(2.6, 2.8, 2.6, W, q2[0], 1.4, q2[1], 'umum'); bx(3.2, 0.3, 3.2, BL, q2[0], 3.0, q2[1], 'umum'); win(q2[0], 1.8, q2[1] + 1.32, 2.2, 2, 'z+', 1.0); });
    // ---- gerbang truk (timur) dan timbangan
    G(202, 30, function () {
    bx(1.6, 4.6, 1.2, W, -74, 2.3, 28.2, 'gate'); bx(1.6, 4.6, 1.2, W, -74, 2.3, 35.8, 'gate'); bx(2.0, 0.9, 9.4, BL, -74, 5.0, 32, 'gate'); bx(0.18, 0.18, 4.6, RD, -74, 1.5, 30, 'gate'); bx(0.5, 1.5, 0.5, G1, -74, 0.75, 27.7, 'gate');
    });
    G(108, 30, function () {
    bx(16, 0.5, 4.8, G1, -60, 0.3, 32, 'gate'); bx(15.2, 0.12, 4.2, G2, -60, 0.58, 32, 'gate'); [-7.4, -3.7, 0, 3.7, 7.4].forEach(function (k) { bx(0.3, 0.3, 4.9, G3, -60 + k, 0.3, 32, 'gate'); });
    bx(3.6, 3.2, 3.2, W, -60, 1.9, 27.0, 'gate'); bx(4.0, 0.3, 3.6, BL, -60, 3.65, 27.0, 'gate'); win(-60, 2.2, 28.62, 3.2, 2, 'z+', 1.2); bx(1.0, 1.9, 0.1, G2, -58, 1.15, 28.65, 'gate');
    });
    // ---- kantor dan bangunan umum menurut denah
    bld(-103, -48, 24, 8, 5, BL, 'office'); bld(-60, -45, 8, 6, 4, OR, 'office'); bld(-84, -47, 8, 5, 3.4, BL2, 'office'); bld(-134, -64, 10, 6, 4, BL, 'office'); bld(-134, -52, 8, 10, 5, G1, 'gudang'); bld(-134, -40, 6, 6, 3.6, G2, 'umum');
    bld(-6, -15, 10, 6, 4, BL, 'office'); bld(18, 1, 5.5, 5.5, 4, BL2, 'umum'); dome(2.2, 0xe9eef2, 18, 4.3, 1, 'umum', { k: 0.8 });
    bld(46, 5, 12, 6, 4, BL, 'office'); bld(61, 5, 11, 6, 4, BL, 'office'); bld(80, 7, 10, 6, 4, BL, 'office'); bld(42, 15, 8, 5, 3.6, BL2, 'office'); bld(68, 25, 11, 7, 5, OR, 'gudang'); bld(126, -1, 7, 22, 6, G1, 'gudang');
    bld(66, 37, 9, 6, 3.6, G1, 'umum'); bx(4, 2, 3, BL, 70, 1.0, 37, 'umum');
    bld(-96, 12, 9, 4.5, 3.4, G1, 'umum'); bld(-104, -1, 6, 5, 3.4, G1, 'umum');
    // area parkir dengan mobil
    bx(13, 0.08, 5.4, 0xa9aca6, 6, 0.12, 8, 'umum'); bx(13, 0.1, 0.2, W, 6, 0.16, 8, 'umum'); [-5.2, -3.1, -1, 1.1, 3.2, 5.3].forEach(function (k, n) { moto(6 + k, 6.6, Math.PI / 2, [BL, 0xe9eef2, OR, 0x2b3036, BL2, 0xc9ced4][n % 6]); moto(6 + k, 9.4, -Math.PI / 2, [0xe9eef2, BL, 0x2b3036, OR, 0xc9ced4, BL2][n % 6]); });
    [-6, 6].forEach(function (k) { [5.6, 10.4].forEach(function (zz) { bx(0.25, 2.6, 0.25, G1, 6 + k, 1.4, zz, 'umum'); }); }); bx(13.6, 0.18, 5.8, BL, 6, 2.8, 8, 'umum');
    bx(7, 0.08, 14, 0xa9aca6, -10, 0.12, 30, 'umum'); bx(14, 0.08, 7, 0xa9aca6, -108, 0.12, 5, 'umum'); [0, 1, 2].forEach(function (k) { car(-104 + k * 4.5, 5, 0, [BL, OR, 0xe9eef2][k]); });
    // pom bensin
    bx(8, 0.3, 5, BL, -34, 4.4, -47, 'umum'); [-3, 3].forEach(function (k) { bx(0.3, 4.4, 0.3, W, -34 + k, 2.2, -47, 'umum'); }); bx(1.0, 1.6, 0.8, OR, -35.5, 0.8, -47, 'umum'); bx(1.0, 1.6, 0.8, OR, -32.5, 0.8, -47, 'umum');
    // taman bintang di dekat Jalan utama
    [-80, -72, -64].forEach(function (x2) { disc(x2, -53, 3.4, 0xe3ecdc, 0.14, 0.14); bx(0.5, 2.0, 0.5, BL, x2, 1.2, -52, 'umum'); sp(1.0, 0xe9eef2, x2, 2.6, -52, 'umum', { seg: 10 }); });
    // papan nama perusahaan (anonim)
    bx(88, 7, 0.5, 0xf2f5f7, 80, 6.5, -38, 'umum'); bx(88.6, 0.4, 0.7, BL, 80, 10.2, -38, 'umum'); bx(88.6, 0.4, 0.7, BL, 80, 2.8, -38, 'umum'); [38, 122].forEach(function (x2) { bx(0.6, 6.5, 0.6, G1, x2, 3.2, -38, 'umum'); });
    // ---- jalur lori: ramp > carriage > sterilizer (sejajar menurut denah)
    GRot(-8, 14, Wd(2, 22)[0], Wd(2, 22)[1], TH - Math.PI, function () {
      bx(22, 1.6, 12, W, -8, 0.8, 14, 'ramp'); bx(22.2, 0.1, 12.2, G1, -8, 1.62, 14, 'ramp'); bx(22, 0.3, 0.7, OR, -8, 1.7, 20.1, 'ramp'); bx(22, 0.3, 0.7, OR, -8, 1.7, 7.9, 'ramp'); bx(0.5, 1.0, 12, G1, -19.2, 2.1, 14, 'ramp'); bx(0.5, 1.0, 12, G1, 3.0, 2.1, 14, 'ramp');
      bx(12, 0.25, 4.2, G1, -8, 0.9, 5.7, 'ramp', { rx: -0.37 }); [-12, -8, -4].forEach(function (k) { for (var q0 = 0; q0 < 4; q0++) bx(1.0, 0.1, 0.12, G3, k + 1, 0.55 + q0 * 0.05, 6.8 - q0 * 0.5, 'ramp'); });
      bx(5.5, 3, 3.5, W, -15.5, 3.1, 4.5, 'ramp'); bx(6, 0.3, 4, BL, -15.5, 4.7, 4.5, 'ramp'); win(-15.5, 3.2, 6.3, 5, 3, 'z+', 1.1);
      rampDoorsAndTrack();
      bx(30.5, 0.14, 33.4, LT, 19.2, 0.12, 24.6, null); gableRoof(4, 34, 8, 41, 5.4, 8.6);
    });
    GRot(38, 14, SX, SZ, TH, function () {
      NOROOF = true; steelFrame(38, 14, 34, 10.5, 7.2, 'steri'); [10.8, 14, 17.2].forEach(sterilizerVessel); steriRails();
      bx(34, 0.14, 1.3, G1, 38, 5.2, 19.6, 'steri'); hrail(21, 20.1, 55, 20.1, 5.2, W, 'steri'); stairs(21.5, 0.1, 22.8, 21.5, 5.2, 20.0, 1.2, W, 'steri');
      hoistStation(); thresherStation();
      G(10, -9.25, pressStation);
      G(-7.4, 11, kernelStation);
      G(48, -22, klarStation);
      run([[58, 0.9, -11.2], [58, 0.9, -15.5]], 0.26, G2, 'press');
      mainBuilding();
    });
    // sortasi di jalur masuk
    G(28 - (-32), 62.5 - 22, sortasiStation);
    // ---- boiler + ruang mesin (turbin) di barat laut sterilizer
    GRot(37, -20, Wd(-16, -30)[0], Wd(-16, -30)[1], TH, function () { steelFrame(37, -20, 20, 18, 11, 'boiler'); boilerUnit(32.5, -1, 13.6); boilerUnit(41.5, 1, 14.5); steamMain(); turbineHall(); NOROOF = false; });
    // ---- hopper tangkos
    GRot(67, 1, -9.6, 20.8, -0.61, function () { steelFrame(67, 1, 8, 7, 12, 'hoper'); cy(1.3, 3.4, 0xf3f5f6, 67, 9.6, 1, 'hoper', { r2: 3.1, mm: ST }); cy(3.2, 0.5, BL, 67, 11.4, 1, 'hoper'); cy(0.9, 1.6, G2, 67, 6.7, 1, 'hoper', { r2: 1.3 }); cy(0.9, 0.9, G3, 67, 5.6, 1, 'hoper'); });
    // ---- tangki timbun CPO (3 unit) menurut denah, dermaga pengiriman, pipa dari klarifikasi
    [[-86, -33, 5.5, 12], [-102, -33, 5.5, 12], [-118, -33, 5.5, 12]].forEach(function (q2) { cpoTank(q2[0], q2[1], q2[2], q2[3]); bx(13, 0.9, 0.4, G1, q2[0], 0.45, q2[1] + 7.5, 'tank'); bx(13, 0.9, 0.4, G1, q2[0], 0.45, q2[1] - 7.5, 'tank'); bx(0.4, 0.9, 15, G1, q2[0] - 6.5, 0.45, q2[1], 'tank'); bx(0.4, 0.9, 15, G1, q2[0] + 6.5, 0.45, q2[1], 'tank'); });
    (function () { var k0 = Wv(9, 1.3, -38); run([k0, [k0[0], 1.3, -24.5], [-118, 1.3, -24.5]], 0.26, G2, 'tank'); [-86, -102, -118].forEach(function (x2) { run([[x2, 1.3, -24.5], [x2, 1.3, -27.5]], 0.22, G2, 'tank'); }); })();
    steelFrame(-124, -2, 8, 7, 5.0, 'tank'); bx(2.4, 1.2, 1.2, BL, -124, 0.8, -3.6, 'tank'); cy(0.3, 3.4, G2, -124, 2.8, -3, 'tank', { seg: 8 }); bx(1.0, 0.3, 4, G1, -124, 4.4, -2, 'tank');
    // ---- kolam deoiling, bak vet-vit, fat pit di barat daya
    basin(-118, 15, 8, 6, 0xb9c8a8, 'ipal'); basin(-118, 24, 8, 5, 0xc7d3b0, 'ipal'); basin(-108, 17, 6, 5, 0xd2d6b8, 'ipal'); bx(5, 3, 4, W2, -98, 1.5, 21, 'ipal'); bx(5.4, 0.3, 4.4, BL, -98, 3.1, 21, 'ipal');
    // ---- water treatment, bengkel
    G(-120, 58, function () {
    [[18, -12], [22, -13]].forEach(function (q) { [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (o) { bx(0.3, 4.6, 0.3, W, q[0] + o[0] * 1.2, 2.3, q[1] + o[1] * 1.2, 'water'); }); bx(3.4, 0.2, 3.4, G1, q[0], 4.6, q[1], 'water'); cy(2.0, 3.6, BL2, q[0], 6.5, q[1], 'water', { mm: ST }); dome(2.0, BL2, q[0], 8.3, q[1], 'water', { k: 0.4 }); });
    bx(3, 2.2, 5, G1, 15, 1.1, -19, 'water'); cy(0.9, 5, W, 15, 2.6, -19, 'water', { ax: 'z', mm: ST }); run([[10, 0.9, -11.8], [10, 0.9, -9.5], [18, 0.9, -9.5], [18, 0.9, -11]], 0.25, G2, 'water');
    });
    G(90, 56, function () {
    bx(6, 3.4, 4, W2, 14, 1.7, -29, 'bengkel'); bx(6.4, 0.3, 4.4, BL, 14, 3.5, -29, 'bengkel');
    });
    // ---- loading ramp lama (denah)
    bx(8, 1.2, 5, W, 66, 0.6, 33, 'ramp'); bx(8, 0.2, 5, G1, 66, 1.3, 33, 'ramp');
    [[-120, -52], [-60, -52], [0, -52], [60, -52], [110, -52], [-14, -20], [30, -18], [50, 0], [90, 0], [-60, 52], [0, 58], [60, 58], [110, 58], [-40, -8], [10, 12], [-100, 0], [-46, 34]].forEach(function (q) { lamp(q[0], q[1]); });
    for (i = 0; i < 70; i++) { var sx = -145 + (i * 41 % 290), sz = (i % 2 ? 78 : -74) + (i % 5) * 0.4; sp(0.9 + (i % 3) * 0.25, 0x86ad66, sx, 0.55, sz, null, { s: [1.3, 0.8, 1.1], seg: 8 }); }
    [[-30, 52], [14, -50], [60, -50], [112, -30], [112, 36], [-18, 44], [100, 44]].forEach(function (q) { cy(0.18, 2.4, 0x8d7656, q[0], 1.2, q[1], null, { seg: 6 }); sp(1.8, 0x7ba65c, q[0], 3.4, q[1], null, { s: [1, 0.85, 1], seg: 10 }); });
    flush(scene);
    var lg = new THREE.PointLight(0xffd58a, 0, 80); lg.position.set(-40, 9, 20); scene.add(lg); lamps.push(lg);
    var lg2 = new THREE.PointLight(0xffd58a, 0, 80); lg2.position.set(60, 9, 0); scene.add(lg2); lamps.push(lg2);
    // pohon sawit
    var trunkG = new THREE.CylinderGeometry(0.32, 0.5, 8, 8), trunkM = new THREE.MeshStandardMaterial({ color: 0x9c8462, roughness: 0.9 }), frondG = pelepah();
    var frondM = new THREE.MeshStandardMaterial({ color: 0x3f7a2c, roughness: 0.75, side: THREE.DoubleSide }), pos = [], seed = 11; function r() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    while (pos.length < 200) { var px = (r() - 0.5) * 640, pz = (r() - 0.5) * 460; if (px > -155 && px < 155 && pz > -78 && pz < 86) continue;  pos.push([px, pz]); }
    for (var ti = 0; ti < 26; ti++) pos.push([-150 + (ti % 13) * 25, ti < 13 ? 88 : -82]);
    var tI = new THREE.InstancedMesh(trunkG, trunkM, pos.length), fI = new THREE.InstancedMesh(frondG, frondM, pos.length * 13), k = 0; tI.castShadow = true; fI.castShadow = true;
    pos.forEach(function (q, i2) {
      var hgt = (i2 >= 200 ? 0.55 : 0.8) + r() * 0.4; dm.position.set(q[0], 4 * hgt, q[1]); dm.rotation.set(0, 0, 0); dm.scale.set(1, hgt, 1); dm.updateMatrix(); tI.setMatrixAt(i2, dm.matrix);
      for (var f = 0; f < 13; f++) { dm.position.set(q[0], 8 * hgt, q[1]); dm.rotation.set((f % 2 ? -0.42 : 0.1) + r() * 0.2, (f / 13) * Math.PI * 2 + r() * 0.3, 0, 'YXZ'); var sc4 = 1.2 * Math.min(1, hgt + 0.3); dm.scale.set(sc4, sc4, sc4); dm.updateMatrix(); fI.setMatrixAt(k++, dm.matrix); }
    });
    dm.scale.set(1, 1, 1); dm.rotation.set(0, 0, 0); scene.add(tI); scene.add(fI);
    // tumpukan TBS di ramp
    var eg = new THREE.SphereGeometry(0.5, 14, 10); lumpy(eg, 0.5); eg.scale(1, 0.8, 1.35);
    pileMesh = new THREE.InstancedMesh(eg, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75 }), pileN); pileMesh.castShadow = true; pileMesh.receiveShadow = true;
    var pts = []; for (var i3 = 0; i3 < pileN; i3++) { var u = i3 / pileN, sc3 = 0.3 + 0.7 * u, a = r() * Math.PI * 2, rr = Math.sqrt(r()); var hh = 1.95 + (1 - rr) * 4.4 * (0.3 + 0.7 * u) * (0.6 + 0.4 * r()); pts.push({ x: Wd(2 - Math.cos(a) * rr * sc3 * 9.6, 22 - Math.sin(a) * rr * sc3 * 4.8)[0], z: Wd(2 - Math.cos(a) * rr * sc3 * 9.6, 22 - Math.sin(a) * rr * sc3 * 4.8)[1], y: hh, rot: r() * 3 }); }
    var cA = new THREE.Color(0xc9501a), cB = new THREE.Color(0x7a2a10), cC = new THREE.Color(0xd9822b), cc = new THREE.Color();
    pts.forEach(function (p, i4) {
      dm.position.set(p.x, p.y, p.z); dm.rotation.set(r() * 0.8, p.rot, r() * 0.8); var s2 = 0.9 + r() * 0.5; dm.scale.set(s2, s2, s2); dm.updateMatrix(); pileMesh.setMatrixAt(i4, dm.matrix);
      cc.copy(r() < 0.5 ? cA : r() < 0.6 ? cB : cC); pileMesh.setColorAt(i4, cc);
    });
    dm.scale.set(1, 1, 1); pileMesh.count = 0; pileMesh.userData.id = 'ramp'; pickables.push(pileMesh); scene.add(pileMesh);
    var rc = document.createElement('canvas'); rc.width = 512; rc.height = 160; rampCtx = rc.getContext('2d'); rampTex = new THREE.CanvasTexture(rc);
    rampSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: rampTex, depthTest: false, transparent: true, fog: false, toneMapped: false })); rampSprite.position.set(Wd(2, 22)[0], 19, Wd(2, 22)[1]); rampSprite.renderOrder = 11; rampSprite.visible = false; rampSprite.userData.bw = 14; rampSprite.userData.bh = 14 * 160 / 512; scene.add(rampSprite); labels.push(rampSprite);
    // sabuk dan konveyor yang tampak
    beginCol(); conveyor(PATH.slice(9, 11), 1.2, 'thresh'); conveyor(PATH.slice(11), 1.2, 'press', null, true); conveyor(FIBER, 1.0, 'press', null, true); conveyor([CW(68.6, 1.3, 8.6), CW(68.6, 1.3, 18.2)], 1.1, 'thresh', G3);
    conveyor([CW(67.4, 1.9, -4.05), CW(55.8, 1.9, -4.05)], 1.0, 'press', G3, true);
    var cr0 = CW(68.8, 2.2, 20.6); conveyor([cr0, [cr0[0] + 4, 6.5, cr0[2] + 4], [-16, 9.5, 14], [-10, 11.5, 19.5]], 1.1, 'hoper', G3, true);
    [[cr0[0] + 4, cr0[2] + 4], [-27, 6.4], [-16, 14]].forEach(function (q) { bx(0.4, 9, 0.4, W, q[0], 4.5, q[1], 'hoper'); });
    flush(scene);
    var bg = new THREE.SphereGeometry(0.52, 18, 14), bm = new THREE.MeshStandardMaterial({ color: 0xc2561a, roughness: 0.7, emissive: 0x2a1004 }); lumpy(bg, 0.52); bg.scale(1.1, 0.8, 1.25);
    for (var q = 0; q < 38; q++) { var bb = new THREE.Mesh(bg, bm); bb.userData.u = q / 38; bb.visible = false; scene.add(bb); belt.push(bb); }
    var fg = new THREE.SphereGeometry(0.45, 9, 7), fm = new THREE.MeshStandardMaterial({ color: 0x9a7440, roughness: 0.95 }); lumpy(fg, 0.45); fg.scale(1.1, 0.6, 1.1);
    for (var q2 = 0; q2 < 18; q2++) { var f2 = new THREE.Mesh(fg, fm); f2.userData.u = q2 / 18; f2.userData.fiber = true; f2.visible = false; scene.add(f2); belt.push(f2); }
    for (var t = 0; t < TRUCK_POOL; t++) trucks.push(makeTruck());
    makePeople();
    var sc2 = document.createElement('canvas'); sc2.width = sc2.height = 64; var sg = sc2.getContext('2d'); var gr = sg.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, 'rgba(250,251,252,.95)'); gr.addColorStop(1, 'rgba(250,251,252,0)'); sg.fillStyle = gr; sg.fillRect(0, 0, 64, 64);
    var stx = new THREE.CanvasTexture(sc2);
    for (var s1 = 0; s1 < 34; s1++) { var spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: stx, transparent: true, depthWrite: false, opacity: 0, color: 0xc7ccd1 })); spr.userData.age = Math.random(); scene.add(spr); smoke.push(spr); }
    for (var s3 = 0; s3 < 30; s3++) { var sp2 = new THREE.Sprite(new THREE.SpriteMaterial({ map: stx, transparent: true, depthWrite: false, opacity: 0 })); sp2.userData.age = Math.random(); sp2.userData.k = s3 % 3; scene.add(sp2); steam.push(sp2); }
    function lb(txt, v, big) { label(txt, v[0], v[1], v[2], big); }
    lb('1 Timbangan', [48, 9, 62]); lb('2 Sortasi', [28, 8.4, 62.5]); lb('3 Loading ramp', Wv(2, 14.5, 22)); lb('4 Lori dan transfer carriage', Wv(-27, 5, 8)); lb('5 Sterilizer', Wv(-14, 3.6, 0)); lb('6 Hoisting crane dan auto feeder', CW(58, 10.5, 14)); lb('7 Thresher', CW(63, 12.5, 14));
    lb('8 Digester dan screw press', CW(62, 13.5, -8)); lb('9 Klarifikasi', CW(60, 10.5, -24)); lb('10 Tangki CPO', [-102, 17, -33]);
    lb('Kantor PKS', [-6, 8, -15]); lb('SDM dan KDTU', [-103, 9, -48]); lb('Kantor manajer', [-60, 8, -45]); lb('Kantor teknik, sipil, KDTP', [63, 8, 5]); lb('Gudang limbah B3', [68, 9, 25]); lb('Gudang pupuk', [126, 10, -1]); lb('Bengkel', [90, 10, 30]); lb('Water treatment', [-110, 14, 42]);
    lb('Empty bunch hopper', [-9.6, 17, 20.8]); lb('Stasiun inti sawit', CW(44.6, 13, 1)); lb('Boiler (2 unit)', Wv(-16, 15.5, -30), true); lb('Ruang mesin (3 turbin)', Wv(-15.5, 9.5, -15)); lb('Kolam deoiling', [-118, 6, 18]); lb('Parkir motor', [6, 6, 8]); lb('Mushola', [18, 8, 1]); lb('Pom bensin', [-34, 7, -47]); lb('Loading ramp lama', [66, 6, 33]); lb('Pos jaga', [12, 6, -53.5]); lb('Jalan utama', [-70, 3, -58]); lb('Jalan samping', [70, 3, -58]);
    var pb = document.createElement('canvas'); pb.width = 2048; pb.height = 440; var pg = pb.getContext('2d'); pg.scale(2, 2); pg.fillStyle = '#f2f5f7'; pg.fillRect(0, 0, 1024, 220); pg.fillStyle = '#2f6fe0'; pg.fillRect(0, 0, 1024, 14); pg.fillRect(0, 206, 1024, 14); pg.fillStyle = '#1f2d3a'; pg.textAlign = 'center'; pg.font = '400 78px "Titan One", Fredoka, sans-serif'; pg.fillText('PT XYZ', 512, 105); pg.font = '400 44px Fredoka, sans-serif'; pg.fillText('Unit Usaha Pabrik Kelapa Sawit', 512, 170);
    var pm = new THREE.Mesh(new THREE.PlaneGeometry(87, 6.3), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(pb), toneMapped: false })); pm.position.set(80, 6.5, -37.7); scene.add(pm);
    STP = { gate: [48, 1, 62, 44], sortasi: [28, 1, 62.5, 40], ramp: Wv(2, 2, 22).concat([60]), lori: Wv(-34, 1, 11).concat([46]), steri: Wv(0, 3, 0).concat([70]), hoist: CW(58, 4, 14).concat([36]), thresh: CW(63, 3, 14).concat([44]), press: CW(62, 3, -8).concat([50]), clar: CW(60, 2, -24).concat([54]), tank: [-102, 5, -33, 64], kernel: CW(44.6, 3, 1).concat([40]), power: Wv(-15.5, 2, -15).concat([46]), hoper: [-9.6, 5, 20.8, 42], boiler: Wv(-16, 6, -30).concat([64]), water: [-110, 3, 42, 40], ipal: [-114, 0, 18, 50], office: [-6, 4, -15, 40] };
    camTarget = controls.target.clone(); camPos = camera.position.clone();
  }

  function makeTruck() {
    var g = new THREE.Group(), glass = new THREE.MeshStandardMaterial({ color: 0x6b8196, metalness: 0.5, roughness: 0.15 });
    if (!hlMat) hlMat = new THREE.MeshStandardMaterial({ color: 0xfff6d6, emissive: 0xffe9a8, emissiveIntensity: 0.15 });
    beginCol();
    bx(7.8, 0.32, 1.9, G3, 0, 0.98, 0); bx(2.1, 1.3, 2.5, W, 2.9, 1.85, 0); bx(1.55, 1.05, 2.4, W, 2.55, 2.95, 0); bx(1.75, 0.14, 2.6, BL, 2.55, 3.52, 0); bx(0.07, 0.85, 2.2, 0, 3.34, 2.95, 0, null, { mt: glass, nc: true }); bx(1.0, 0.7, 0.07, 0, 2.55, 3.0, 1.21, null, { mt: glass, nc: true }); bx(1.0, 0.7, 0.07, 0, 2.55, 3.0, -1.21, null, { mt: glass, nc: true });
    bx(0.1, 0.7, 1.8, G3, 3.97, 1.75, 0); bx(0.4, 0.34, 2.6, BL, 4.0, 1.0, 0); bx(0.1, 0.28, 0.45, 0, 3.98, 1.45, 0.85, null, { mt: hlMat, nc: true }); bx(0.1, 0.28, 0.45, 0, 3.98, 1.45, -0.85, null, { mt: hlMat, nc: true });
    bx(0.2, 0.5, 0.1, G3, 3.1, 3.2, 1.4); bx(0.2, 0.5, 0.1, G3, 3.1, 3.2, -1.4); cy(0.1, 2.5, G2, 1.75, 3.1, 1.15, null, { seg: 8 }); cy(0.36, 1.3, G1, 0.5, 0.78, 1.2, null, { ax: 'z', seg: 12 }); bx(0.8, 0.12, 0.5, G3, 3.2, 0.7, 1.35);
    bx(5.1, 0.18, 2.5, G3, -1.0, 1.24, 0); bx(5.1, 1.1, 0.12, W, -1.0, 1.85, 1.24); bx(5.1, 1.1, 0.12, W, -1.0, 1.85, -1.24); bx(5.1, 0.2, 0.14, BL, -1.0, 1.7, 1.25); bx(5.1, 0.2, 0.14, BL, -1.0, 1.7, -1.25);
    bx(0.12, 1.4, 2.5, W, 1.5, 1.95, 0); bx(0.12, 1.0, 2.5, W, -3.5, 1.75, 0); [-3, -1.8, -0.6, 0.6].forEach(function (x) { bx(0.1, 1.35, 0.1, G2, x, 1.9, 1.3); bx(0.1, 1.35, 0.1, G2, x, 1.9, -1.3); });
    var wg = 0.58;[[2.9, 1], [-1.3, 2], [-2.55, 2]].forEach(function (p) { [-1.12, 1.12].forEach(function (zz) { cy(wg, 0.42, 0x2b3036, p[0], wg, zz, null, { ax: 'z', seg: 16 }); cy(0.3, 0.46, G1, p[0], wg, zz * 1.02, null, { ax: 'z', seg: 10 }); }); bx(1.5, 0.12, 2.8, G3, p[0], 1.28, 0, null, {}); });
    flush(g);
    var load = new THREE.Group(); beginCol(); var cols = [0xc9501a, 0x7a2a10, 0xd9822b], q;
    for (q = 0; q < 40; q++) { tbs(0.42, cols[q % 3], -3.1 + (q % 8) * 0.55 + (Math.random() - 0.5) * 0.2, 2.45 + (q % 5 === 0 ? 0.3 : 0) + (q > 24 ? 0.35 : 0), (Math.floor(q / 8) % 5 - 2) * 0.46 + (Math.random() - 0.5) * 0.15, null); }
    flush(load); g.add(load); g.userData.load = load;
    g.visible = false; scene.add(g); return g;
  }

  var people = [];
  function makePeople() {
    var mk = function (vest, helm) {
      var g = new THREE.Group(); beginCol();
      cy(0.2, 0.75, vest, 0, 0.95, 0, null, { seg: 10 }); cy(0.19, 0.6, G3, -0.1, 0.32, 0, null, { seg: 8 }); cy(0.19, 0.6, G3, 0.1, 0.32, 0, null, { seg: 8 }); sp(0.2, W, 0, 1.52, 0, null, { seg: 10 }); dome(0.23, helm, 0, 1.55, 0, null, { k: 0.85, seg: 12 }); bx(0.5, 0.05, 0.3, helm, 0, 1.55, 0.1, null, {});
      flush(g); g.scale.setScalar(1.15); scene.add(g); return g;
    };
    var spec = [
      [OR, YE, [[56, 66.5], [68, 66.5], [56, 66.5]], 1.2], [BL, W, [[-46, 50], [-30, 44], [-46, 50]], 1.0], [OR, YE, [[-26, 4], [-8, 4], [-8, 16], [-26, 4]], 1.1],
      [BL, YE, [[-70, -4], [-70, 10], [-70, -4]], 0.9], [OR, W, [[-44, -22], [-26, -22], [-44, -22]], 1.0], [BL, YE, [[10, -32], [10, -46], [10, -32]], 0.8],
      [OR, YE, [[50, -2], [76, -2], [50, -2]], 1.0], [BL, W, [[-112, -30], [-100, -36], [-112, -30]], 1.1]
    ];
    spec.forEach(function (s) { var gp = mk(s[0], s[1]); var pth = s[2], tot = 0, lens = [0]; for (var i = 1; i < pth.length; i++) { tot += Math.hypot(pth[i][0] - pth[i - 1][0], pth[i][1] - pth[i - 1][1]); lens.push(tot); } people.push({ g: gp, p: pth, L: lens, T: tot, v: s[3], o: Math.random() * tot, y: 0.14 }); });
    [[50, 60, OR, YE], [-36, 38, BL, W], [-60, -2, OR, YE], [20, 8, BL, YE], [94, 35, OR, W], [-14, -30, BL, YE], [-98, 28, OR, YE], [-5, -20, BL, W]].forEach(function (s) { var gp = mk(s[2], s[3]); gp.position.set(s[0], 0.14, s[1]); gp.rotation.y = Math.random() * 6; });
    // wheel loader di ramp
    var ld = new THREE.Group(); beginCol();
    bx(2.6, 1.3, 1.9, BL, 0, 1.0, 0); bx(1.6, 1.4, 1.8, W, -0.4, 2.2, 0); bx(1.65, 0.1, 1.9, BL, -0.4, 2.95, 0); bx(0.06, 0.9, 1.7, 0, 0.4, 2.3, 0, null, { mt: winMat, nc: true }); [-1, 1].forEach(function (s) { cy(0.6, 0.5, 0x2b3036, 0.9, 0.6, s * 1.0, null, { ax: 'z', seg: 14 }); cy(0.6, 0.5, 0x2b3036, -0.9, 0.6, s * 1.0, null, { ax: 'z', seg: 14 }); cy(0.3, 0.54, G1, 0.9, 0.6, s * 1.0, null, { ax: 'z', seg: 8 }); });
    ln([1.2, 1.2, 0.7], [2.5, 1.0, 0.7], 0.1, G3, null, {}); ln([1.2, 1.2, -0.7], [2.5, 1.0, -0.7], 0.1, G3, null, {}); bx(1.0, 0.7, 2.3, G1, 2.9, 0.7, 0, null, { rz: -0.2 }); bx(0.12, 0.9, 2.3, G1, 3.35, 1.05, 0); bx(0.7, 0.7, 2.3, G1, 3.0, 0.4, 0);
    flush(ld); ld.scale.setScalar(0.9); scene.add(ld); people.loader = ld;
    buildTrain();
  }

  function pathPos(pts, u, out) {
    var n = pts.length - 1, f = u * n, i = Math.min(n - 1, Math.floor(f)), t = f - i;
    out.set(pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t, pts[i][2] + (pts[i + 1][2] - pts[i][2]) * t);
  }

  function applyScene() {
    if (!ready || !L) return;
    var frac = Math.pow(Math.min(1, L.R / 1600), 0.8); pileMesh.count = Math.round(frac * pileN);
    var hot = L.boilerOn;
    furnaceMat.emissive.setHex(hot ? 0xffffff : 0x000000); furnaceMat.emissiveIntensity = hot ? 1.5 : 0;
    boilerLight.intensity = hot ? 0.7 + 1.3 * Math.max(0, -Math.sin(Math.PI * (L.h - 6) / 12)) : 0; pipeMat.emissiveIntensity = hot ? 0.05 : 0;
    // papan beban
    var txt = fmt(L.R, 1) + ' ton';
    if (txt !== rampTxt) {
      rampTxt = txt; var g = rampCtx; g.clearRect(0, 0, 512, 160); g.shadowColor = 'rgba(30,45,70,.3)'; g.shadowBlur = 12; g.shadowOffsetY = 4; g.fillStyle = 'rgba(255,255,255,.97)'; g.beginPath(); g.moveTo(30, 10); g.lineTo(482, 10); g.arcTo(506, 10, 506, 34, 24); g.lineTo(506, 126); g.arcTo(506, 150, 482, 150, 24); g.lineTo(30, 150); g.arcTo(6, 150, 6, 126, 24); g.lineTo(6, 34); g.arcTo(6, 10, 30, 10, 24); g.fill(); g.shadowColor = 'transparent'; g.fillStyle = '#2f6fe0'; g.fillRect(6, 10, 500, 6);
      g.fillStyle = '#5c6b7a'; g.font = '400 30px "Titan One", Fredoka, sans-serif'; g.textAlign = 'center'; g.fillText('BEBAN LOADING RAMP', 256, 50);
      g.fillStyle = '#e8731a'; g.font = '400 66px "Titan One", Fredoka, sans-serif'; g.fillText(txt, 256, 120); rampTex.needsUpdate = true;
    }
    // langit dan cahaya menurut jam
    var elev = Math.sin(Math.PI * (L.h - 6) / 12), day = Math.max(0, Math.min(1, (elev + 0.05) / 0.4)), night = Math.max(0, Math.min(1, (-elev + 0.05) / 0.3));
    var dusk = Math.max(0, 1 - Math.abs(elev) / 0.35) * (elev < 0.35 ? 1 : 0);
    tmpC.copy(skyNight).lerp(skyDay, day); if (dusk > 0) tmpC.lerp(skyDusk, dusk * 0.6);
    scene.background.copy(tmpC); scene.fog.color.copy(tmpC);
    var ang = Math.PI * (L.h - 6) / 12; sunOff.set(-Math.cos(ang) * 150 - 40, Math.max(14, Math.sin(ang) * 150 + 14), 90); shBaru = true; sun.intensity = Math.max(0, Math.min(1, elev * 1.5)) * 1.35 + (elev > -0.1 && elev <= 0 ? 0.08 : 0);
    sun.color.setHex(elev < 0.3 ? 0xffc9a0 : 0xfff4e6);
    hemi.intensity = 0.14 + 0.23 * day; var ev = Math.round((0.12 + 0.42 * day) * 40) / 40; if (ev !== envDay) { envDay = ev; MATS.forEach(function (m) { m.envMapIntensity = ev; }); } moon.intensity = 0.32 * night;
    winMat.emissiveIntensity = 1.4 * night; if (hlMat) hlMat.emissiveIntensity = 0.15 + 2.4 * night; lamps.forEach(function (l) { if (l.isLight) l.intensity = 0.75 * night; else l.material.emissiveIntensity = 2 * night; });
  }

  function loop() {
    requestAnimationFrame(loop); jagaMutu();
    var dt = Math.min(0.05, clock.getDelta()), tt = clock.elapsedTime;
    if (S.play) {
      S.t += dt / S.secPerDay;
      if (S.t >= N - 0.001) { S.t = N - 0.001; setPlay(false); }
      tick(false);
    }
    var flow = L.phase === 'olah' ? 1 : 0;
    belt.forEach(function (b) {
      if (!flow) { b.visible = false; return; }
      b.userData.u = (b.userData.u + dt * 0.26 * (b.userData.fiber ? 0.8 : 1)) % 1;
      pathPos(b.userData.fiber ? FIBER : FRUIT, b.userData.u, v3); b.position.copy(v3); b.visible = true;
    });
    if (L.phase !== 'mati') moveTrain(dt);
    liveLine();
    updateTrucks();
    people.forEach(function (p) {
      var s = (p.o + tt * p.v) % p.T, k = 1; while (k < p.L.length - 1 && p.L[k] < s) k++;
      var a = p.p[k - 1], b = p.p[k], f = (s - p.L[k - 1]) / Math.max(1e-6, p.L[k] - p.L[k - 1]);
      p.g.position.set(a[0] + (b[0] - a[0]) * f, p.y + Math.abs(Math.sin(tt * p.v * 5 + p.o)) * 0.07, a[1] + (b[1] - a[1]) * f); p.g.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]);
    });
    if (people.loader) { var ph = (tt * 0.07) % 1, tri = ph < 0.5 ? ph * 2 : 2 - ph * 2; var lw = Wv(2 - (-15 + 14 * tri + 8), 1.64, 22 - (9.4 - 14)); people.loader.position.set(lw[0], 1.64, lw[2]); people.loader.rotation.y = ph < 0.5 ? TH - Math.PI : TH; people.loader.visible = pileMesh.count > 8; }
    smoke.forEach(function (s, sx) { var ch = CHIM[sx % 2];
      s.userData.age += dt * 0.22; if (s.userData.age > 1) s.userData.age = 0; var a = s.userData.age;
      s.position.set(ch[0] + a * 9 + Math.sin(tt + a * 9) * 0.8, 33.5 + a * 15, ch[1] + Math.cos(tt * 0.7 + a * 7) * 0.8); s.scale.setScalar(2.2 + a * 9);
      s.material.opacity = L.boilerOn ? (1 - a) * 0.55 : 0;
    });
    steam.forEach(function (s) {
      s.userData.age += dt * 0.4; if (s.userData.age > 1) s.userData.age = 0; var a = s.userData.age;
      var sp3 = Wv(-10 + s.userData.k * 10, 3.6 + a * 7, LANE[steam.indexOf(s) % 2]); // uap dari dua tabung yang sedang merebus
      s.position.set(sp3[0] + Math.sin(tt * 2 + a * 6) * 0.5, sp3[1], sp3[2]); s.scale.setScalar(1.5 + a * 4);
      s.material.opacity = L.phase === 'olah' && TR && TR.cook > 0 ? (1 - a) * 0.4 : 0;
    });
    if (camTarget && camTarget._go) { controls.target.lerp(camTarget, 0.08); camera.position.lerp(camPos, 0.08); if (controls.target.distanceTo(camTarget) < 0.3 && camera.position.distanceTo(camPos) < 0.4) camTarget._go = false; }
    orbStep();
    if (selected) { var p = 0.5 + 0.5 * Math.sin(tt * 4); selected.forEach(function (m) { if (m.material && m.material.emissive && m.material !== furnaceMat && m !== pileMesh) m.material.emissive.setRGB(0.1 + 0.12 * p, 0.12 + 0.14 * p, 0.05); }); }
    labels.forEach(function (l) { var f = Math.max(0.3, Math.min(1.5, camera.position.distanceTo(l.position) / 150)); l.scale.set(l.userData.bw * f, l.userData.bh * f, 1); });
    if (selSpr && selSpr.visible) { var fs = Math.max(0.7, Math.min(1.3, camera.position.distanceTo(selSpr.position) / 80)); selSpr.scale.set(selSpr.userData.bw * fs, selSpr.userData.bh * fs, 1); }
    if (seen) {
      if (vX || vY) { putar(vX, vY); vX *= 0.92; vY *= 0.92; if (Math.abs(vX) + Math.abs(vY) < 0.15) vX = vY = 0; }
      controls.update(); gerak(); bingkai();
      var nw = performance.now(), diam = nw - kT > 400, jeda = diam ? (HP ? (mutu > 2 ? 80 : mutu > 1 ? 50 : 30) : mutu > 1 ? 45 : 0) : 0;
      if ((HP && nw - scT < 180 && diam) || nw - rnT < jeda) return; // saat halaman digulir atau pandangan diam, HP tidak dibebani terus
      rnT = nw; aturBayang(); aturTajam(); renderer.render(scene, camera);
    }
  }


  var cand = [];
  function updateTrucks() {
    var LA = Math.min(6, 5 * 24 / S.secPerDay), LD = LA * 0.7, U = LD * 0.25, t = S.t, i0 = L.i, c = 0, j, k;
    cand.length = 0;
    for (j = Math.max(0, i0 - 1); j <= Math.min(N - 1, i0 + 1); j++) {
      var n = truckN(j); if (!n) continue;
      var k0 = Math.max(0, Math.ceil((t - j - LD / 24) * n - 0.5)), k1 = Math.min(n - 1, Math.floor((t + LA / 24 - j) * n - 0.5));
      for (k = k0; k <= k1; k++) cand.push((j + (k + 0.5) / n - t) * 24);
    }
    if (cand.length > trucks.length) { cand.sort(function (a, b) { return Math.abs(a) - Math.abs(b); }); cand.length = trucks.length; }
    var rest = TTOT - S_DOCK, ang;
    trucks.forEach(function (tr, idx) {
      if (idx >= cand.length) { tr.visible = false; return; }
      var tau = cand[idx], sv;
      if (tau >= 0) sv = S_DOCK * (1 - tau / LA);
      else if (tau > -U) sv = S_DOCK;
      else sv = S_DOCK + rest * Math.min(1, (-tau - U) / (LD - U));
      tpos(sv, tmpP); tr.position.set(tmpP.x, 0.1, tmpP.z); tr.rotation.y = Math.atan2(-tmpP.dz, tmpP.dx);
      tr.userData.load.scale.setScalar(tau > 0 ? 1 : Math.max(0.001, 1 + tau / U));
      tr.userData.load.visible = tau > -U;
      tr.visible = true;
    });
  }
  function sc(tx, ty, tz, d) { return [[tx - 0.5 * d, ty + 0.62 * d, tz + 0.78 * d], [tx, ty, tz]]; }
  var CAMS = { all: [[-104, 140, 262], [-26, 0, 6]] };
  function camFor(k) { if (CAMS[k]) return CAMS[k]; var q = STP[k === 'line' ? 'steri' : k]; if (!q) return CAMS.all; var d = k === 'line' ? 120 : q[3]; return sc(q[0], q[1], q[2], d); }
  function goCam(k) { var c = camFor(k); if (k === 'all') setRoof(true); else if (INNER[k]) setRoof(false); camPos.set(c[0][0], c[0][1], c[0][2]); camTarget.set(c[1][0], c[1][1], c[1][2]); camTarget._go = true; }
  // ketajaman: selalu penuh saat pandangan diam; perangkat lambat hanya diringankan saat digeser
  function tajam() { return Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)); }
  function jagaMutu() {
    var n = performance.now(), d = n - qL; qL = n; if (!qMul) qMul = n; if (!seen || d > 1500 || n - qMul < 3000) { qT = qN = 0; return; }
    qT += d; if (++qN < 50 && qT < 3000) return; var av = qT / qN; qT = qN = 0;
    if (av > 36 && mutu < 3) mutu++; else if (av < 19 && n - kT < 300 && mutu > 0 && naik < 2) { mutu--; naik++; }
  }
  function gerak() {
    var n = performance.now(), dk = camera.position.distanceTo(kPos) + controls.target.distanceTo(kTgt), jr = camera.position.distanceTo(controls.target); if (dk > jr * 0.0008) kT = n; kPos.copy(camera.position); kTgt.copy(controls.target);
  }
  function aturTajam() {
    var n = performance.now(), jr = camera.position.distanceTo(controls.target);
    var pr = tajam(); if (mutu && n - kT < 220) pr = Math.max(1, Math.min(pr, [2, 1.6, 1.4, 1.25][mutu])); if (Math.abs(pr - renderer.getPixelRatio()) > 0.01) renderer.setPixelRatio(pr);
    var nr = Math.max(1, Math.min(8, jr * 0.06)); if (Math.abs(nr - camera.near) > nr * 0.15) { camera.near = nr; camera.updateProjectionMatrix(); }
  }
  function aturBayang() { // peta bayangan dirapatkan ke bagian yang dilihat supaya tepinya halus
    var jr = camera.position.distanceTo(controls.target), k = jr < 60 ? 0 : jr < 130 ? 1 : jr < 230 ? 2 : 3; if (camera.aspect < 0.8 && k < 3 && jr < 60) k = 1;
    var h = [36, 62, 105, 165][k], g = h / 4, x = k > 2 ? 0 : Math.round(controls.target.x / g) * g, z = k > 2 ? 0 : Math.round(controls.target.z / g) * g, c = sun.shadow.camera;
    if (h !== c.right || x !== sun.target.position.x || z !== sun.target.position.z) { c.left = -h; c.right = h; c.top = k > 2 ? 115 : h; c.bottom = -c.top; c.updateProjectionMatrix(); sun.shadow.normalBias = 0.05 + h * 0.0012; sun.target.position.set(x, 0, z); sun.target.updateMatrixWorld(); shBaru = true; }
    sun.position.copy(sunOff).add(sun.target.position); if (shBaru || ++shF % [2, 3, 5, 8][mutu] === 0) { renderer.shadowMap.needsUpdate = true; shBaru = false; }
  }
  function resize() { var st = $('stage'), w = st.clientWidth, h = st.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w / h < 1.25 ? Math.min(44, 22 * 1.25 / (w / h)) : 22; kT = performance.now(); bingkai(true); }
  function bingkai(force) { // geser titik pusat pandangan ke bagian layar yang tidak tertutup kartu
    var w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight, c = $('card'), buka = !c.hidden && $('menu').hidden, x = 0, y = 0;
    if (w < 700 && h > w) { var atas = 84, bawah = buka ? c.offsetTop : h - 80; y = h / 2 - (atas + bawah) / 2; }
    else if (h < 520 && buka) x = -(c.offsetLeft + c.offsetWidth) / 2;
    var dx = x - voX, dy = y - voY, jalan = Math.abs(dx) + Math.abs(dy) > 0.5; if (!jalan && !force) return;
    if (force) { voX = x; voY = y; } else { voX += dx * 0.16; voY += dy * 0.16; kT = performance.now(); }
    if (Math.abs(voX) + Math.abs(voY) > 1) camera.setViewOffset(w, h, voX, voY, w, h); else camera.clearViewOffset(); camera.updateProjectionMatrix();
  }
  var _sp = new THREE.Spherical(), _of = new THREE.Vector3();
  function putar(dx, dy) { var k = 2 * Math.PI / Math.max(420, renderer.domElement.clientHeight); _of.copy(camera.position).sub(controls.target); _sp.setFromVector3(_of); _sp.theta -= dx * k; _sp.phi = Math.max(0.12, Math.min(controls.maxPolarAngle, _sp.phi - dy * k * 0.7)); camera.position.copy(controls.target).add(_of.setFromSpherical(_sp)); }
  function sentuh() { // sentuhan: geser ke atas/bawah menggulir halaman, ke samping memutar, dua jari zoom dan menggeser, ketuk memilih
    var st = $('stage'), cv = renderer.domElement, g = null, L2 = { passive: false, capture: true };
    function dua(t) { return { d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY), x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 }; }
    function henti() { orb = null; camTarget._go = false; vX = vY = 0; }
    st.addEventListener('touchstart', function (e) {
      if (e.target !== cv) return; e.stopPropagation(); var t = e.touches; vX = vY = 0;
      if (t.length === 1) g = { n: 1, x: t[0].clientX, y: t[0].clientY, x0: t[0].clientX, y0: t[0].clientY, at: performance.now(), jauh: 0 };
      else if (t.length === 2) { e.preventDefault(); henti(); g = { n: 2, q: dua(t), jauh: 99 }; }
    }, L2);
    st.addEventListener('touchmove', function (e) {
      if (e.target !== cv || !g) return; e.stopPropagation(); var t = e.touches;
      if (g.n === 1 && t.length === 1) {
        var x = t[0].clientX, y = t[0].clientY; g.jauh = Math.max(g.jauh, Math.hypot(x - g.x0, y - g.y0)); if (g.jauh < 9 && !(Math.abs(y - g.y0) > 3)) return;
        if (!g.jalan && Math.abs(y - g.y0) > Math.abs(x - g.x0) * 1.2) { g.lepas = true; } if (g.lepas) return; // geseran tegak: biarkan halaman bergulir
        if (g.jauh < 9) return;
        if (e.cancelable) e.preventDefault(); if (!g.jalan) { g.jalan = true; henti(); g.x = x; g.y = y; return; }
        putar(x - g.x, y - g.y); g.vx = x - g.x; g.vy = y - g.y; g.vt = performance.now(); g.x = x; g.y = y;
      } else if (t.length === 2) {
        if (e.cancelable) e.preventDefault(); var q = dua(t); if (g.n !== 2) { g = { n: 2, q: q, jauh: 99 }; return; }
        _of.copy(camera.position).sub(controls.target); var len = _of.length(), baru = Math.max(controls.minDistance, Math.min(420, len * g.q.d / Math.max(20, q.d))); _of.setLength(baru);
        var k = 2 * baru * Math.tan(camera.fov * Math.PI / 360) / renderer.domElement.clientHeight, a = Math.atan2(_of.x, _of.z), mx = -(q.x - g.q.x) * k, my = -(q.y - g.q.y) * k * 1.3;
        controls.target.x = Math.max(-150, Math.min(150, controls.target.x + Math.cos(a) * mx + Math.sin(a) * my)); controls.target.z = Math.max(-90, Math.min(90, controls.target.z - Math.sin(a) * mx + Math.cos(a) * my));
        camera.position.copy(controls.target).add(_of); g.q = q;
      }
    }, L2);
    st.addEventListener('touchend', function (e) {
      if (e.target !== cv) return; e.stopPropagation(); if (!g) return;
      if (g.n === 1 && g.jauh < 12 && performance.now() - g.at < 600) { if (e.cancelable) e.preventDefault(); pick({ clientX: g.x0, clientY: g.y0 }); }
      else if (g.jalan && performance.now() - g.vt < 60) { vX = Math.max(-26, Math.min(26, g.vx)); vY = Math.max(-14, Math.min(14, g.vy)); }
      if (e.touches.length) g = { n: 1, x: e.touches[0].clientX, y: e.touches[0].clientY, x0: 0, y0: 0, at: 0, jauh: 99, jalan: true }; else g = null;
    }, L2);
    st.addEventListener('touchcancel', function (e) { if (e.target === cv) { e.stopPropagation(); g = null; } }, L2);
  }
  function select(id, title) {
    if (selected) selected.forEach(function (m) { if (m.material && m.material.emissive && m.material !== furnaceMat && m !== pileMesh) m.material.emissive.setRGB(0, 0, 0); });
    selected = null;
    if (!id) { if (!tourOn) $('card').hidden = true; if (selSpr) selSpr.visible = false; return; }
    selected = pickables.filter(function (m) { return m.userData.id === id; });
    if (!tourOn) stationCard(id, title);
  }
  function pick(e) {
    var r = renderer.domElement.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(mouse, camera);
    var hit = raycaster.intersectObjects(pickables, false)[0];
    if (!hit && HP) [[14, 0], [-14, 0], [0, 14], [0, -14], [22, 22], [-22, -22], [22, -22], [-22, 22]].some(function (o) { mouse.set(((e.clientX + o[0] - r.left) / r.width) * 2 - 1, -((e.clientY + o[1] - r.top) / r.height) * 2 + 1); raycaster.setFromCamera(mouse, camera); return (hit = raycaster.intersectObjects(pickables, false)[0]); });
    if (tourOn) endTour(); menu(false);
    if (!hit) { select(null); return; }
    var bd = 22, bn = null, bp = null, hid = hit.object.userData.id; LABELS.forEach(function (l) { if (l.id && l.id !== hid) return; var d = hit.point.distanceTo(new THREE.Vector3(l.p[0], hit.point.y, l.p[2])); if (d < bd) { bd = d; bn = l.t; bp = l.p; } });
    select(hit.object.userData.id, bn);
    showName(bn || INFO[hit.object.userData.id][0], bp || [hit.point.x, hit.point.y + 5, hit.point.z], 52);
  }
})();
