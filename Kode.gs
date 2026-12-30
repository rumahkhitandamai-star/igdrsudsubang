// ID SPREADSHEET DAN FOLDER
const SHEET_ID = '16abr7-2np5jY5uG6G16fAjDPoFa_4wVUHxVxxsv3PWw';
const FOLDER_ID = '1roxR2bu5O-Q1O05bjvh9_N69QHXw8NZ_'; // Folder Ekspor & Arsip (igdrsudsubang)
const SLIDESHOW_FOLDER_ID = '1R6S-RavuW1z6RO3g_CcBvU2kqbhgAycj'; // Folder 9 Foto Slideshow Beranda
const BACKUP_FOLDER_ID = '1Y7HY4BO5NtEdJ7Y8ds68WJwoeffECKqR'; // Folder Backup Database IGD
function getSessionSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('IGD_SESSION_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + '_' + Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Math.random().toString() + '_' + Date.now()));
    props.setProperty('IGD_SESSION_SECRET', secret);
  }
  return secret;
}

const ALLOWED_SHEETS = [
  'USERS', 'KUNJUNGAN', 'LIFE SAVING', 'KLB', 'RETENSI', 'IDUL FITRI',
  'INVENTARIS ALAT KESEHATAN', 'INVENTARIS ALAT TENUN', 'INVENTARIS ALAT RUMAH TANGGA',
  'RESPON TIME'
];

function normalizeRetensiJam_(v) {
  if (!v) return '';
  const s = v.toString().trim().toLowerCase().replace(/\s*wib/g, '');
  if (s.startsWith('07') || s.startsWith('7.') || s.startsWith('7:') || /\b0?7[.:]00\b/.test(s)) return '07:00';
  if (s.startsWith('19') || /\b19[.:]00\b/.test(s)) return '19:00';
  return s.replace(':', '.');
}

// ==========================================
// 0. KEAMANAN & MANAJEMEN SESI SERVER-SIDE
// ==========================================
function hashPassword_(pwd) {
  if (!pwd) return '';
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, pwd + '_rsudsubang_salt');
  return Utilities.base64Encode(digest);
}

function createSessionToken_(user, role, otorisasi) {
  const timestamp = Date.now();
  const payload = [user, role, otorisasi || '', timestamp].join('|');
  const secret = getSessionSecret_();
  const sigBytes = Utilities.computeHmacSha256Signature(payload, secret);
  const sig = Utilities.base64Encode(sigBytes);
  return Utilities.base64Encode(Utilities.newBlob(payload + ':::' + sig).getBytes());
}

function verifySessionToken_(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const raw = Utilities.newBlob(Utilities.base64Decode(token)).getDataAsString();
    const parts = raw.split(':::');
    if (parts.length !== 2) return null;
    const payload = parts[0];
    const sig = parts[1];
    const secret = getSessionSecret_();
    const expectedSigBytes = Utilities.computeHmacSha256Signature(payload, secret);
    const expectedSig = Utilities.base64Encode(expectedSigBytes);
    if (sig !== expectedSig) return null;

    const subParts = payload.split('|');
    if (subParts.length < 4) return null;
    const user = subParts[0];
    const role = subParts[1];
    const otorisasi = subParts[2];
    const timestamp = parseInt(subParts[3], 10);
    // Token berlaku selama 7 hari
    if (isNaN(timestamp) || Date.now() - timestamp > 7 * 24 * 60 * 60 * 1000) return null;
    return { user: user, role: role, otorisasi: otorisasi };
  } catch (e) {
    return null;
  }
}

function assertUserCanAccess_(session, sheetName, action) {
  if (!session) {
    throw new Error('Sesi tidak valid atau telah kedaluwarsa. Silakan login kembali.');
  }

  const roleLower = (session.role || '').toLowerCase().trim();

  // Super Admin memiliki akses penuh ke seluruh sheet
  if (roleLower === 'super admin' || roleLower === 'superadmin') return true;

  // Pengelolaan sheet USERS dibatasi khusus Super Admin
  if (sheetName === 'USERS') {
    throw new Error('Akses Ditolak: Hanya Super Admin yang berwenang mengelola data Pengguna.');
  }

  // Validasi OTORISASI menu
  const auths = (session.otorisasi || '').split(',').map(function(s) { return s.trim().toLowerCase(); });
  const sLower = (sheetName || '').toLowerCase().trim();
  const matched = auths.some(function(a) {
    if (a === sLower) return true;
    if (sLower.indexOf('inventaris') === 0 && a.indexOf('inventaris') >= 0) return true;
    return false;
  });

  if (sLower.indexOf('inventaris') === 0) {
    if (!matched) {
      throw new Error('Akses Ditolak: Anda tidak memiliki hak akses ke modul ' + sheetName + '.');
    }
  } else if (!matched && roleLower !== 'admin') {
    throw new Error('Akses Ditolak: Anda tidak memiliki hak akses ke modul ' + sheetName + '.');
  }

  return true;
}

function sanitizeCellVal_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^[=+\-@]/.test(s)) {
      if (!isNaN(Number(s))) return v;
      return "'" + v;
    }
  }
  return v;
}

function sanitizeRowData_(row) {
  if (!Array.isArray(row)) return row;
  return row.map(sanitizeCellVal_);
}

function maskUsersPasswordColumn_(vals) {
  if (!Array.isArray(vals) || vals.length <= 1) return vals;
  const headers = vals[0].map(function(h) { return (h || '').toString().trim().toUpperCase(); });
  const idxPwd = headers.indexOf('PASSWORD');
  if (idxPwd >= 0) {
    for (let r = 1; r < vals.length; r++) {
      if (vals[r] && vals[r].length > idxPwd) {
        vals[r][idxPwd] = '••••••••';
      }
    }
  }
  return vals;
}

// ==========================================
// 0. PENTING: JALANKAN FUNGSI INI 1X DARI EDITOR UNTUK FIX IZIN DRIVE
// ==========================================
function fixDrivePermissions() {
  // Perintah create file di bawah ini secara eksplisit akan memaksa 
  // Google Apps Script meminta izin penuh: https://www.googleapis.com/auth/drive
  DriveApp.createFile('Test_Izin_Drive.txt', 'Anda bisa menghapus file ini nanti');
  DocumentApp.create('Test_Izin_Doc');
  UrlFetchApp.fetch('https://www.google.com');
}

// ==========================================
// 1. SETUP APLIKASI WEB
// ==========================================
function doGet(e) {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('IGD RSUD Subang')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL); // Agar bisa di embed di Blogger/Sites
}

// ==========================================
// 2. SISTEM LOGIN & STRUKTUR USERS
// ==========================================
function ensureUsersSheetStructure(sheet) {
  try {
    if (!sheet) {
      sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName('USERS');
    }
    if (!sheet) return;
    const lastCol = sheet.getLastColumn();
    const lastRow = sheet.getLastRow();
    if (lastCol === 0 || lastRow === 0) return;

    const headerValues = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
    const headers = headerValues.map(h => (h || '').toString().trim().toUpperCase());
    
    // 1. Jika belum ada kolom NO dan ID di posisi awal
    if (headers[0] !== 'NO' && headers.indexOf('NO') === -1) {
      sheet.insertColumnsBefore(1, 2);
      sheet.getRange(1, 1).setValue('NO');
      sheet.getRange(1, 2).setValue('ID');
      
      const updatedRow = sheet.getLastRow();
      if (updatedRow > 1) {
        for (let r = 2; r <= updatedRow; r++) {
          sheet.getRange(r, 1).setValue(r - 1);
          sheet.getRange(r, 2).setValue('USR' + ('000' + (r - 1)).slice(-3));
        }
      }
    }
    
    // 2. Jika belum ada kolom OTORISASI di akhir
    const curHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(h => (h || '').toString().trim().toUpperCase());
    if (curHeaders.indexOf('OTORISASI') === -1) {
      const nextCol = sheet.getLastColumn() + 1;
      sheet.getRange(1, nextCol).setValue('OTORISASI');
      const updatedRow = sheet.getLastRow();
      if (updatedRow > 1) {
        const defaultAuth = 'Beranda,Kunjungan,Life Saving,KLB,Retensi,Idul Fitri,Inventaris,Respon Time';
        const visitorAuth = 'Beranda,Kunjungan,Life Saving,KLB,Retensi,Idul Fitri,Respon Time';
        const adminAuth = 'Beranda,Kunjungan,Life Saving,KLB,Retensi,Idul Fitri,Users,Inventaris,Respon Time';
        const colNama = curHeaders.indexOf('NAMA') !== -1 ? curHeaders.indexOf('NAMA') + 1 : 3;
        const colRole = curHeaders.indexOf('HAK AKSES') !== -1 ? curHeaders.indexOf('HAK AKSES') + 1 :
                        (curHeaders.indexOf('ROLE') !== -1 ? curHeaders.indexOf('ROLE') + 1 : 5);
        for (let r = 2; r <= updatedRow; r++) {
          const u = (sheet.getRange(r, colNama).getValue() || '').toString().trim().toLowerCase();
          const rRole = (sheet.getRange(r, colRole).getValue() || '').toString().trim().toLowerCase().replace(/\s+/g, ' ');
          const isSuper = (rRole === 'superadmin' || rRole === 'super admin' || u === 'admin');
          const isVisitor = (rRole === 'visitor');
          sheet.getRange(r, nextCol).setValue(isSuper ? adminAuth : (isVisitor ? visitorAuth : defaultAuth));
        }
      }
    }

    // 3. Normalisasi idempoten kolom OTORISASI berdasarkan Role:
    // - Admin: jika kosong diberi defaultAdminAuth (termasuk Inventaris); jika sudah diatur Super Admin, pertahankan
    // - Visitor / User: HANYA 6 menu klinis (Beranda,Kunjungan,Life Saving,KLB,Retensi,Idul Fitri), tanpa Inventaris & Users
    const allHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(h => (h || '').toString().trim().toUpperCase());
    const idxOto = allHeaders.indexOf('OTORISASI');
    const idxRole = allHeaders.indexOf('HAK AKSES') !== -1 ? allHeaders.indexOf('HAK AKSES') : allHeaders.indexOf('ROLE');
    const colNamaIdx = allHeaders.indexOf('NAMA');
    const totalRows = sheet.getLastRow();
    if (idxOto !== -1 && totalRows > 1) {
      const dataRange = sheet.getRange(2, 1, totalRows - 1, sheet.getLastColumn()).getValues();
      const defaultVisitorAuth = 'Beranda,Kunjungan,Life Saving,KLB,Retensi,Idul Fitri,Respon Time';
      const defaultAdminAuth = 'Beranda,Kunjungan,Life Saving,KLB,Retensi,Idul Fitri,Inventaris,Respon Time';
      const superAdminAuth = 'Beranda,Kunjungan,Life Saving,KLB,Retensi,Idul Fitri,Users,Inventaris,Respon Time';
      const props = PropertiesService.getScriptProperties();
      const needsRtMigration = !props.getProperty('IGD_MIGRATED_RESPON_TIME_AUTH');

      for (let r = 0; r < dataRange.length; r++) {
        const u = colNamaIdx !== -1 ? (dataRange[r][colNamaIdx] || '').toString().trim().toLowerCase() : '';
        const rowRole = idxRole !== -1 ? (dataRange[r][idxRole] || '').toString().trim().toLowerCase().replace(/\s+/g, ' ') : '';
        const curOto = (dataRange[r][idxOto] || '').toString().trim();
        const isSuper = (rowRole === 'super admin' || rowRole === 'superadmin' || u === 'admin');
        const isVisitorOrUser = (rowRole === 'visitor' || rowRole === 'user' || u === 'visitor');

        if (isSuper) {
          if (!curOto || curOto !== superAdminAuth) {
            sheet.getRange(r + 2, idxOto + 1).setValue(superAdminAuth);
          }
        } else if (isVisitorOrUser) {
          // Akun Visitor/User wajib dinormalisasi tanpa Inventaris & Users (termasuk Respon Time)
          if (!curOto || curOto.toLowerCase().indexOf('inventaris') !== -1 || curOto.toLowerCase().indexOf('users') !== -1) {
            sheet.getRange(r + 2, idxOto + 1).setValue(defaultVisitorAuth);
          } else if (needsRtMigration && curOto.toLowerCase().indexOf('respon time') === -1) {
            sheet.getRange(r + 2, idxOto + 1).setValue(curOto + ',Respon Time');
          }
        } else {
          // Akun Admin: jika kolom OTORISASI kosong beri defaultAdminAuth; hormati konfigurasi yang sudah disimpan Super Admin
          if (!curOto) {
            sheet.getRange(r + 2, idxOto + 1).setValue(defaultAdminAuth);
          } else if (needsRtMigration && curOto.toLowerCase().indexOf('respon time') === -1) {
            sheet.getRange(r + 2, idxOto + 1).setValue(curOto + ',Respon Time');
          }
        }
      }
      if (needsRtMigration) {
        props.setProperty('IGD_MIGRATED_RESPON_TIME_AUTH', '1');
      }
    }
  } catch(err) {
    console.warn('Peringatan penyesuaian struktur sheet USERS: ' + err.toString());
  }
}

function authenticateUser(nama, password) {
  try {
    const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName('USERS');
    if (!sheet) return { status: false, message: 'Sheet USERS tidak ditemukan.' };
    
    // Pastikan integritas kolom sheet USERS telah siap
    ensureUsersSheetStructure(sheet);

    // Gunakan getDisplayValues() untuk menjamin nilai string persis seperti yang tertulis di sheet
    const data = sheet.getDataRange().getDisplayValues();
    if (data.length <= 1) return { status: false, message: 'Data USERS masih kosong.' };

    const headers = data[0].map(h => (h || '').toString().trim().toUpperCase());
    
    // Temukan indeks kolom NAMA dan PASSWORD secara dinamis berdasarkan baris header
    let idxNama = headers.findIndex(h => h === 'NAMA' || h === 'USERNAME' || h === 'USER' || h === 'NAMA PENGGUNA');
    let idxPwd = headers.findIndex(h => h === 'PASSWORD' || h === 'PASS' || h === 'SANDI' || h === 'KATA SANDI');
    let idxRole = headers.findIndex(h => h === 'HAK AKSES' || h === 'ROLE' || h === 'PERAN');
    let idxOto = headers.findIndex(h => h === 'OTORISASI' || h === 'AKSES' || h === 'MENU' || h === 'AUTHORIZATION');

    // Fallback cerdas jika header tidak terdeteksi
    if (idxNama === -1) idxNama = (headers.length > 2 && headers[0] === 'NO') ? 2 : 0;
    if (idxPwd === -1) idxPwd = (idxNama === 2) ? 3 : 1;

    const inputU = (nama || '').toString().trim().toLowerCase();
    const inputP = (password || '').toString().trim();

    if (!inputU || !inputP) {
      return { status: false, message: 'Nama pengguna dan password wajib diisi.' };
    }

    for (let i = 1; i < data.length; i++) {
      const u = (data[i][idxNama] || '').toString().trim().toLowerCase();
      const p = (data[i][idxPwd] || '').toString().trim();

      // Pencocokan kredensial sesuai kolom NAMA dan PASSWORD pada sheet USERS (mendukung plaintext & hash)
      const isPwdMatch = (p === inputP || p === hashPassword_(inputP));
      if (u === inputU && isPwdMatch) {
        const rawRole = (idxRole !== -1 && data[i][idxRole] ? data[i][idxRole] : 'Admin').toString().trim();
        const roleLower = rawRole.toLowerCase().replace(/\s+/g, ' ');
        const isSuper = (roleLower === 'super admin' || roleLower === 'superadmin' || u === 'admin');

        // Untuk Super Admin, selalu berikan Full Akses ke semua menu
        let otorisasi = isSuper 
          ? 'Beranda,Kunjungan,Life Saving,KLB,Retensi,Idul Fitri,Users,Inventaris,Respon Time' 
          : (idxOto !== -1 && data[i][idxOto] ? data[i][idxOto] : '').toString().trim();

        // Default otorisasi jika kolom OTORISASI kosong:
        // Visitor/User: semua menu kecuali Inventaris, Users, Setting
        // Admin: semua menu kecuali Users, Setting (termasuk Inventaris & Respon Time)
        if (!otorisasi) {
          if (roleLower === 'visitor' || roleLower === 'user') {
            otorisasi = 'Beranda,Kunjungan,Life Saving,KLB,Retensi,Idul Fitri,Respon Time';
          } else {
            otorisasi = 'Beranda,Kunjungan,Life Saving,KLB,Retensi,Idul Fitri,Inventaris,Respon Time';
          }
        }

        const finalUser = (data[i][idxNama] || '').toString().trim();
        const finalRole = isSuper ? 'Super Admin' : rawRole;

        return { 
          status: true, 
          user: finalUser,
          role: finalRole,
          menus: otorisasi,
          token: createSessionToken_(finalUser, finalRole, otorisasi)
        };
      }
    }
    return { status: false, message: 'Kredensial tidak valid.' };
  } catch (e) {
    return { status: false, message: e.toString() };
  }
}

// ==========================================
// 3. FUNGSI CRUD & AUTO NUMBERING
// ==========================================
function ensureInventarisSheets() {
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const invSheets = ['INVENTARIS ALAT KESEHATAN', 'INVENTARIS ALAT TENUN', 'INVENTARIS ALAT RUMAH TANGGA'];
    const headers = [
      'NO', 'ID', 'NAMA BARANG', 'MERK / MODEL/TYPE', 'TAHUN PEROLEHAN',
      'NO / KODE BARANG', 'HARGA BELI / PEROLEHAN', 'KONDISI BAIK',
      'KONDISI RUSAK BERAT', 'JUMLAH BARANG / REGISTER', 'KETERANGAN'
    ];
    invSheets.forEach(name => {
      let sheet = ss.getSheetByName(name);
      if (!sheet) {
        sheet = ss.insertSheet(name);
        sheet.appendRow(headers);
        sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      } else if (sheet.getLastRow() === 0) {
        sheet.appendRow(headers);
        sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      }
    });
  } catch (err) {
    console.warn('Peringatan penyesuaian sheet Inventaris: ' + err.toString());
  }
}

function ensureResponTimeSheet() {
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const headers = [
      'NO', 'ID', 'TANGGAL', 'JAM DATANG',
      'JAM DITERIMA PERAWAT/POS/SATPAM',
      'JAM DIPERIKSA DOKTER TRIAGE',
      'JAM DIPERIKSA DOKTER IGD',
      'RESPON PERAWAT/POS/SATPAM',
      'RESPON DOKTER TRIAGE',
      'RESPON DOKTER IGD'
    ];
    let sheet = ss.getSheetByName('RESPON TIME');
    if (!sheet) {
      sheet = ss.insertSheet('RESPON TIME');
      sheet.appendRow(headers);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    } else if (sheet.getLastRow() === 0) {
      sheet.appendRow(headers);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    } else {
      // Sinkronkan label header lama '(MENIT)' jika ada
      const curHdr = sheet.getRange(1, 1, 1, Math.min(sheet.getLastColumn(), headers.length)).getDisplayValues()[0];
      if (curHdr.length >= 10 && curHdr[7] === 'RESPON PERAWAT/POS/SATPAM (MENIT)') {
        sheet.getRange(1, 8, 1, 3).setValues([[headers[7], headers[8], headers[9]]]);
      }
    }
  } catch (err) {
    console.warn('Peringatan penyesuaian sheet RESPON TIME: ' + err.toString());
  }
}

function parseTime24ToSeconds_(val) {
  if (!val) return null;
  const s = String(val).trim().replace(/\./g, ':');
  if (/AM|PM/i.test(s)) return null;
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const hh = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  const ss = m[3] !== undefined ? parseInt(m[3], 10) : 0;
  if (isNaN(hh) || isNaN(mm) || isNaN(ss) || hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
  return hh * 3600 + mm * 60 + ss;
}

function normalizeResponTimeRows_(vals) {
  if (!Array.isArray(vals) || vals.length <= 1) return vals;
  return vals.map(function(row, idx) {
    if (idx === 0 || !Array.isArray(row)) return row;
    const out = row.slice();
    for (let c = 3; c <= 6; c++) {
      if (out.length > c && out[c]) {
        const norm = normalizeTimeHHMMSS_(out[c]);
        if (norm) out[c] = norm;
      }
    }
    return out;
  });
}

function parseTimeToSeconds_(val) {
  if (!val) return null;
  const s = String(val).trim().replace(/\./g, ':');
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!m) return null;
  let hh = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  const ss = m[3] !== undefined ? parseInt(m[3], 10) : 0;
  const ampm = m[4] ? m[4].toUpperCase() : '';
  if (ampm === 'PM' && hh < 12) hh += 12;
  if (ampm === 'AM' && hh === 12) hh = 0;
  if (isNaN(hh) || isNaN(mm) || isNaN(ss) || hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
  return hh * 3600 + mm * 60 + ss;
}

function normalizeTimeHHMMSS_(val) {
  const totalSec = parseTimeToSeconds_(val);
  if (totalSec === null) return '';
  const hh = Math.floor(totalSec / 3600);
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = totalSec % 60;
  return ('0' + hh).slice(-2) + ':' + ('0' + mm).slice(-2) + ':' + ('0' + ss).slice(-2);
}

function calcResponSeconds_(startSec, endSec) {
  if (startSec === null || endSec === null) return null;
  let diff = endSec - startSec;
  if (diff < 0 && (diff + 86400) <= 43200) {
    diff += 86400;
  }
  return diff;
}

function formatResponDuration_(totalSec) {
  if (totalSec === null || totalSec === undefined || isNaN(totalSec) || totalSec < 0) return '';
  const secInt = Math.round(totalSec);
  const mins = Math.floor(secInt / 60);
  const secs = secInt % 60;
  const minStr = mins < 10 ? ('0' + mins) : String(mins);
  const secStr = ('0' + secs).slice(-2);
  return minStr + ' Menit ' + secStr + ' Detik';
}

function getRevMap_() {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty('IGD_REV_MAP');
  if (!raw) return {};
  try {
    return JSON.parse(raw) || {};
  } catch (e) {
    return {};
  }
}

function bumpRev_(sheetName) {
  try {
    const props = PropertiesService.getScriptProperties();
    const revMap = getRevMap_();
    const cur = parseInt(revMap[sheetName], 10) || 0;
    revMap[sheetName] = cur + 1;
    props.setProperty('IGD_REV_MAP', JSON.stringify(revMap));
    return revMap[sheetName];
  } catch (e) {
    console.warn('Peringatan bumpRev_: ' + e.toString());
    return 0;
  }
}

function readSheetCached_(name, sheet, fingerprint) {
  const cache = CacheService.getScriptCache();
  const safeName = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, name)).replace(/[^a-zA-Z0-9]/g, '').substring(0, 14);
  const safeFp = String(fingerprint).replace(/[^a-zA-Z0-9]/g, '_');
  const cacheKey = 'S_' + safeName + '_' + safeFp;

  try {
    const cached = cache.get(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}

  const vals = sheet.getDataRange().getDisplayValues();
  let finalVals = (name === 'USERS') ? maskUsersPasswordColumn_(vals) : vals;
  if (name === 'RESPON TIME') {
    finalVals = normalizeResponTimeRows_(finalVals);
  }

  try {
    const str = JSON.stringify(finalVals);
    if (str.length < 100000) {
      cache.put(cacheKey, str, 300); // 5 menit TTL
    }
  } catch (e) {}

  return finalVals;
}

function getAllSheetsData(token, clientRevs) {
  const session = verifySessionToken_(token);
  if (!session) {
    throw new Error('Sesi tidak valid atau telah kedaluwarsa. Silakan login kembali.');
  }

  ensureUsersSheetStructure();
  ensureInventarisSheets();
  ensureResponTimeSheet();
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const result = {};
  const currentFingerprints = {};
  const roleLower = (session.role || '').toLowerCase().trim();
  const revMap = getRevMap_();

  let cRevs = clientRevs;
  if (typeof cRevs === 'string') {
    try { cRevs = JSON.parse(cRevs); } catch(e) { cRevs = null; }
  }
  if (!cRevs || typeof cRevs !== 'object') cRevs = null;

  ALLOWED_SHEETS.forEach(name => {
    if (name === 'USERS' && roleLower !== 'super admin' && roleLower !== 'superadmin') {
      result[name] = [];
      return;
    }
    const sheet = ss.getSheetByName(name);
    if (!sheet) {
      result[name] = [];
      return;
    }

    const rev = revMap[name] || 0;
    const lastRow = sheet.getLastRow();
    const fp = rev + ':' + lastRow;
    currentFingerprints[name] = fp;

    // Delta Sync: jika revisi & jumlah baris di klien masih sama persis, lewati
    if (cRevs && cRevs[name] === fp) {
      return;
    }

    result[name] = readSheetCached_(name, sheet, fp);
  });

  result['__revs'] = currentFingerprints;
  return result;
}

function getSheetData(sheetName, token) {
  if (!ALLOWED_SHEETS.includes(sheetName)) {
    throw new Error('Akses Ditolak: Modul sheet "' + sheetName + '" tidak diizinkan.');
  }

  const session = verifySessionToken_(token);
  assertUserCanAccess_(session, sheetName, 'read');

  if (sheetName === 'USERS') {
    ensureUsersSheetStructure();
  }
  if (sheetName && sheetName.indexOf('INVENTARIS') === 0) {
    ensureInventarisSheets();
  }
  if (sheetName === 'RESPON TIME') {
    ensureResponTimeSheet();
  }
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(sheetName);
  if (!sheet) throw new Error('Sheet ' + sheetName + ' tidak ditemukan.');

  const revMap = getRevMap_();
  const rev = revMap[sheetName] || 0;
  const fp = rev + ':' + sheet.getLastRow();

  return readSheetCached_(sheetName, sheet, fp);
}

function renumberSheet(sheetName) {
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(sheetName);
  if (!sheet) return;
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    // Pastikan kolom A adalah kolom 'NO' sebelum melakukan penomoran ulang
    const firstColHeader = (sheet.getRange(1, 1).getValue() || '').toString().trim().toUpperCase();
    if (firstColHeader !== 'NO') return; // Lindungi jika kolom A bukan NO

    const numRows = lastRow - 1;
    const numbers = [];
    for (let i = 1; i <= numRows; i++) {
      numbers.push([i]);
    }
    // Update kolom NO (Kolom A / 1)
    sheet.getRange(2, 1, numRows, 1).setValues(numbers);
  }
}

function normalizeDateStr_(val) {
  if (!val) return '';
  var s = val.toString().trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  
  var bulanIndo = {
    'januari': '01', 'februari': '02', 'maret': '03', 'april': '04',
    'mei': '05', 'juni': '06', 'juli': '07', 'agustus': '08',
    'september': '09', 'oktober': '10', 'november': '11', 'desember': '12'
  };
  
  var parts = s.split(/[\s,/-]+/);
  if (parts.length === 3) {
    var candidate = '';
    if (parts[0].length === 4) {
      var y = parts[0];
      var m = bulanIndo[parts[1].toLowerCase()] || ("0" + parts[1]).slice(-2);
      var d = ("0" + parts[2]).slice(-2);
      candidate = y + '-' + m + '-' + d;
    } else if (parts[2].length === 4) {
      var y = parts[2];
      var m = bulanIndo[parts[1].toLowerCase()] || ("0" + parts[1]).slice(-2);
      var d = ("0" + parts[0]).slice(-2);
      candidate = y + '-' + m + '-' + d;
    }
    if (candidate && !isNaN(new Date(candidate).getTime())) {
      return candidate;
    }
  }
  
  try {
    var d = new Date(s);
    if (!isNaN(d.getTime())) {
      var yr = d.getFullYear(), mo = ("0" + (d.getMonth() + 1)).slice(-2), da = ("0" + d.getDate()).slice(-2);
      return yr + '-' + mo + '-' + da;
    }
  } catch(e) { return s; }
  return s;
}

function saveData(sheetName, rowData, isUpdate, token) {
  if (!ALLOWED_SHEETS.includes(sheetName)) {
    throw new Error('Akses Ditolak: Modul sheet "' + sheetName + '" tidak diizinkan.');
  }

  const session = verifySessionToken_(token);
  assertUserCanAccess_(session, sheetName, isUpdate ? 'update' : 'create');

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    if (sheetName && sheetName.indexOf('INVENTARIS') === 0) {
      ensureInventarisSheets();
    }
    if (sheetName === 'RESPON TIME') {
      ensureResponTimeSheet();
    }
    const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(sheetName);
    if (!sheet) throw new Error('Sheet ' + sheetName + ' tidak ditemukan.');

    const cleanRowData = sanitizeRowData_(rowData);

    // Validasi & kalkulasi otomatis durasi khusus sheet RESPON TIME (format 24 Jam HH:MM:SS & durasi XX Menit YY Detik dari Jam Datang)
    if (sheetName === 'RESPON TIME') {
      const tgl = (cleanRowData[2] || '').toString().trim();
      const tDatang = parseTime24ToSeconds_(cleanRowData[3]);
      const tPerawat = parseTime24ToSeconds_(cleanRowData[4]);
      const tTriage = parseTime24ToSeconds_(cleanRowData[5]);
      const tDokter = parseTime24ToSeconds_(cleanRowData[6]);
      if (!tgl) throw new Error('Tanggal Respon Time wajib diisi.');
      if (tDatang === null || tPerawat === null || tTriage === null || tDokter === null) {
        throw new Error('Seluruh kolom jam (Jam Datang, Perawat/POS/Satpam, Dokter Triage, Dokter IGD) wajib diisi dengan format 24 Jam HH:MM:SS (00:00:00 - 23:59:59).');
      }
      const d1 = calcResponSeconds_(tDatang, tPerawat);
      const d2 = calcResponSeconds_(tDatang, tTriage);
      const d3 = calcResponSeconds_(tDatang, tDokter);
      if (d1 < 0) throw new Error('Jam Diterima Perawat/POS/Satpam tidak boleh lebih awal dari Jam Datang.');
      if (d2 < d1) throw new Error('Jam Diperiksa Dokter Triage tidak boleh lebih awal dari Jam Diterima Perawat/POS/Satpam.');
      if (d3 < d2) throw new Error('Jam Diperiksa Dokter IGD tidak boleh lebih awal dari Jam Diperiksa Dokter Triage.');
      cleanRowData[3] = normalizeTimeHHMMSS_(cleanRowData[3]);
      cleanRowData[4] = normalizeTimeHHMMSS_(cleanRowData[4]);
      cleanRowData[5] = normalizeTimeHHMMSS_(cleanRowData[5]);
      cleanRowData[6] = normalizeTimeHHMMSS_(cleanRowData[6]);
      cleanRowData[7] = formatResponDuration_(d1);
      cleanRowData[8] = formatResponDuration_(d2);
      cleanRowData[9] = formatResponDuration_(d3);
    }

    if (!isUpdate) {
      // Validasi urutan shift & keunikan khusus sheet KUNJUNGAN (TANGGAL + SHIFT + KATEGORI PASIEN)
      if (sheetName === 'KUNJUNGAN') {
        const existingData = sheet.getDataRange().getDisplayValues();
        const newDate = normalizeDateStr_(cleanRowData[2]);
        const newShift = (cleanRowData[3] || '').toString().trim();
        const newKat = (cleanRowData[4] || '').toString().trim();
        const newShiftLower = newShift.toLowerCase();
        const newKatLower = newKat.toLowerCase();

        // Validasi urutan shift (Pagi -> Sore -> Malam)
        const shiftOrder = { 'pagi': 1, 'sore': 2, 'malam': 3 };
        const targetOrder = shiftOrder[newShiftLower];
        if (targetOrder && targetOrder > 1) {
          const shifts = ['Pagi', 'Sore', 'Malam'];
          const reqCats = ['Anak', 'Bedah', 'Non Bedah', 'Kebidanan'];
          for (let sIdx = 0; sIdx < targetOrder - 1; sIdx++) {
            const prevShift = shifts[sIdx];
            const prevShiftLower = prevShift.toLowerCase();
            const filledCats = {};
            for (let i = 1; i < existingData.length; i++) {
              if (normalizeDateStr_(existingData[i][2]) === newDate &&
                  existingData[i][3].toString().trim().toLowerCase() === prevShiftLower) {
                filledCats[existingData[i][4].toString().trim().toLowerCase()] = true;
              }
            }
            const missingCats = reqCats.filter(function(k) { return !filledCats[k.toLowerCase()]; });
            if (missingCats.length > 0) {
              throw new Error('Shift ' + prevShift + ' pada tanggal ' + (cleanRowData[2] || '') + ' belum lengkap (kurang kategori: ' + missingCats.join(', ') + '). Shift ' + newShift + ' belum bisa diisi.');
            }
          }
        }

        // Validasi keunikan
        for (let i = 1; i < existingData.length; i++) {
          if (normalizeDateStr_(existingData[i][2]) === newDate &&
              existingData[i][3].toString().trim().toLowerCase() === newShiftLower &&
              existingData[i][4].toString().trim().toLowerCase() === newKatLower) {
            throw new Error('Data Kunjungan untuk Kategori ' + cleanRowData[4] + ' pada Shift ' + cleanRowData[3] + ' (' + (cleanRowData[2] || '') + ') sudah ada di server.');
          }
        }
      }

      // Validasi keunikan khusus sheet LIFE SAVING (TANGGAL + SHIFT + NAMA PASIEN atau CM)
      if (sheetName === 'LIFE SAVING') {
        const existingData = sheet.getDataRange().getDisplayValues();
        const newDate = normalizeDateStr_(cleanRowData[2]);
        const newShift = (cleanRowData[3] || '').toString().trim().toLowerCase();
        const newNama = (cleanRowData[4] || '').toString().trim().toUpperCase();
        const newCm = (cleanRowData[5] || '').toString().trim();
        for (let i = 1; i < existingData.length; i++) {
          const rowDate = normalizeDateStr_(existingData[i][2]);
          const rowShift = (existingData[i][3] || '').toString().trim().toLowerCase();
          const rowNama = (existingData[i][4] || '').toString().trim().toUpperCase();
          const rowCm = (existingData[i][5] || '').toString().trim();
          if (rowDate === newDate && rowShift === newShift) {
            const cmMatch = newCm && rowCm && newCm === rowCm;
            const namaMatch = newNama && rowNama && newNama === rowNama;
            if (cmMatch || namaMatch) {
              throw new Error('Data Life Saving untuk Pasien ' + (cleanRowData[4] || cleanRowData[5]) + ' pada Shift ' + cleanRowData[3] + ' (' + (cleanRowData[2] || '') + ') sudah ada di server.');
            }
          }
        }
      }

      // Validasi keunikan khusus sheet KLB (KEJADIAN + TANGGAL MASUK + NAMA PASIEN atau CM)
      if (sheetName === 'KLB') {
        const existingData = sheet.getDataRange().getDisplayValues();
        const newKejadian = (cleanRowData[2] || '').toString().trim().toLowerCase();
        const newDate = normalizeDateStr_(cleanRowData[3]);
        const newCm = (cleanRowData[5] || '').toString().trim();
        const newNama = (cleanRowData[6] || '').toString().trim().toUpperCase();
        for (let i = 1; i < existingData.length; i++) {
          const rowKejadian = (existingData[i][2] || '').toString().trim().toLowerCase();
          const rowDate = normalizeDateStr_(existingData[i][3]);
          const rowCm = (existingData[i][5] || '').toString().trim();
          const rowNama = (existingData[i][6] || '').toString().trim().toUpperCase();
          if (rowKejadian === newKejadian && rowDate === newDate) {
            const cmMatch = newCm && rowCm && newCm === rowCm;
            const namaMatch = newNama && rowNama && newNama === rowNama;
            if (cmMatch || namaMatch) {
              throw new Error('Data Pasien ' + (cleanRowData[6] || cleanRowData[5]) + ' pada Kejadian ' + (cleanRowData[2] || '') + ' (' + (cleanRowData[3] || '') + ') sudah ada di server.');
            }
          }
        }
      }

      // Validasi keunikan khusus sheet RETENSI (TANGGAL + JAM)
      if (sheetName === 'RETENSI') {
        const existingData = sheet.getDataRange().getDisplayValues();
        const newDate = normalizeDateStr_(cleanRowData[2]);
        const newJam = normalizeRetensiJam_(cleanRowData[3]);
        for (let i = 1; i < existingData.length; i++) {
          const rowDate = normalizeDateStr_(existingData[i][2]);
          const rowJam = normalizeRetensiJam_(existingData[i][3]);
          if (rowDate === newDate && rowJam === newJam) {
            throw new Error('Laporan Retensi untuk Jam ' + (cleanRowData[3] || '') + ' pada tanggal ' + (cleanRowData[2] || '') + ' sudah ada di server.');
          }
        }
      }

      // Validasi keunikan khusus sheet IDUL FITRI (TAHUN + TANGGAL MASUK + NAMA PASIEN atau CM)
      if (sheetName === 'IDUL FITRI') {
        const existingData = sheet.getDataRange().getDisplayValues();
        const newTahun = (cleanRowData[2] || '').toString().trim().toLowerCase();
        const newDate = normalizeDateStr_(cleanRowData[3]);
        const newCm = (cleanRowData[5] || '').toString().trim();
        const newNama = (cleanRowData[6] || '').toString().trim().toUpperCase();
        for (let i = 1; i < existingData.length; i++) {
          const rowTahun = (existingData[i][2] || '').toString().trim().toLowerCase();
          const rowDate = normalizeDateStr_(existingData[i][3]);
          const rowCm = (existingData[i][5] || '').toString().trim();
          const rowNama = (existingData[i][6] || '').toString().trim().toUpperCase();
          if (rowTahun === newTahun && rowDate === newDate) {
            const cmMatch = newCm && rowCm && newCm === rowCm;
            const namaMatch = newNama && rowNama && newNama === rowNama;
            if (cmMatch || namaMatch) {
              throw new Error('Data Pasien ' + (cleanRowData[6] || cleanRowData[5]) + ' pada Idul Fitri Tahun ' + (cleanRowData[2] || '') + ' (' + (cleanRowData[3] || '') + ') sudah ada di server.');
            }
          }
        }
      }

      // Validasi keunikan khusus sheet USERS (NAMA / Username) & Hash Password
      if (sheetName === 'USERS') {
        const existingData = sheet.getDataRange().getDisplayValues();
        const newNama = (cleanRowData[2] || '').toString().trim().toLowerCase();
        for (let i = 1; i < existingData.length; i++) {
          if (existingData[i][2].toString().trim().toLowerCase() === newNama) {
            throw new Error('Nama pengguna "' + cleanRowData[2] + '" sudah terdaftar.');
          }
        }
        // Hash password baru sebelum simpan
        const rawPwd = (cleanRowData[3] || '').toString().trim();
        cleanRowData[3] = rawPwd ? hashPassword_(rawPwd) : '';
      }

      // Validasi keunikan ID (Index 1) menggunakan display values
      const existingData = sheet.getDataRange().getDisplayValues();
      const newId = String(cleanRowData[1] || '').trim();
      for (let i = 1; i < existingData.length; i++) {
        if (String(existingData[i][1]).trim() === newId) {
          cleanRowData[1] = Math.random().toString(36).substr(2, 6).toUpperCase();
          break;
        }
      }

      if (sheetName === 'RESPON TIME') {
        const nextRow = sheet.getLastRow() + 1;
        sheet.getRange(nextRow, 4, 1, 4).setNumberFormat('@');
        sheet.getRange(nextRow, 1, 1, cleanRowData.length).setValues([cleanRowData]);
      } else {
        sheet.appendRow(cleanRowData);
      }
    } else {
      const displayData = sheet.getDataRange().getDisplayValues();
      const idToFind = String(cleanRowData[1]).trim();
      let found = false;

      // Validasi keunikan khusus sheet KUNJUNGAN saat update
      if (sheetName === 'KUNJUNGAN') {
        const newDate = normalizeDateStr_(cleanRowData[2]);
        const newShift = (cleanRowData[3] || '').toString().trim().toLowerCase();
        const newKat = (cleanRowData[4] || '').toString().trim().toLowerCase();
        for (let i = 1; i < displayData.length; i++) {
          const rowId = String(displayData[i][1]).trim();
          if (rowId !== idToFind) {
            if (normalizeDateStr_(displayData[i][2]) === newDate &&
                displayData[i][3].toString().trim().toLowerCase() === newShift &&
                displayData[i][4].toString().trim().toLowerCase() === newKat) {
              throw new Error('Data Kunjungan untuk Kategori ' + cleanRowData[4] + ' pada Shift ' + cleanRowData[3] + ' (' + (cleanRowData[2] || '') + ') sudah digunakan oleh data lain di server.');
            }
          }
        }
      }

      // Validasi keunikan khusus sheet LIFE SAVING saat update
      if (sheetName === 'LIFE SAVING') {
        const newDate = normalizeDateStr_(cleanRowData[2]);
        const newShift = (cleanRowData[3] || '').toString().trim().toLowerCase();
        const newNama = (cleanRowData[4] || '').toString().trim().toUpperCase();
        const newCm = (cleanRowData[5] || '').toString().trim();
        for (let i = 1; i < displayData.length; i++) {
          const rowId = String(displayData[i][1]).trim();
          if (rowId !== idToFind) {
            const rowDate = normalizeDateStr_(displayData[i][2]);
            const rowShift = (displayData[i][3] || '').toString().trim().toLowerCase();
            const rowNama = (displayData[i][4] || '').toString().trim().toUpperCase();
            const rowCm = (displayData[i][5] || '').toString().trim();
            if (rowDate === newDate && rowShift === newShift) {
              const cmMatch = newCm && rowCm && newCm === rowCm;
              const namaMatch = newNama && rowNama && newNama === rowNama;
              if (cmMatch || namaMatch) {
                throw new Error('Data Life Saving untuk Pasien ' + (cleanRowData[4] || cleanRowData[5]) + ' pada Shift ' + cleanRowData[3] + ' sudah digunakan oleh data lain di server.');
              }
            }
          }
        }
      }

      // Validasi keunikan khusus sheet KLB saat update
      if (sheetName === 'KLB') {
        const newKejadian = (cleanRowData[2] || '').toString().trim().toLowerCase();
        const newDate = normalizeDateStr_(cleanRowData[3]);
        const newCm = (cleanRowData[5] || '').toString().trim();
        const newNama = (cleanRowData[6] || '').toString().trim().toUpperCase();
        for (let i = 1; i < displayData.length; i++) {
          const rowId = String(displayData[i][1]).trim();
          if (rowId !== idToFind) {
            const rowKejadian = (displayData[i][2] || '').toString().trim().toLowerCase();
            const rowDate = normalizeDateStr_(displayData[i][3]);
            const rowCm = (displayData[i][5] || '').toString().trim();
            const rowNama = (displayData[i][6] || '').toString().trim().toUpperCase();
            if (rowKejadian === newKejadian && rowDate === newDate) {
              const cmMatch = newCm && rowCm && newCm === rowCm;
              const namaMatch = newNama && rowNama && newNama === rowNama;
              if (cmMatch || namaMatch) {
                throw new Error('Data Pasien ' + (cleanRowData[6] || cleanRowData[5]) + ' pada Kejadian ' + (cleanRowData[2] || '') + ' sudah digunakan oleh data lain di server.');
              }
            }
          }
        }
      }

      // Validasi keunikan khusus sheet RETENSI saat update
      if (sheetName === 'RETENSI') {
        const newDate = normalizeDateStr_(cleanRowData[2]);
        const newJam = normalizeRetensiJam_(cleanRowData[3]);
        for (let i = 1; i < displayData.length; i++) {
          const rowId = String(displayData[i][1]).trim();
          if (rowId !== idToFind) {
            const rowDate = normalizeDateStr_(displayData[i][2]);
            const rowJam = normalizeRetensiJam_(displayData[i][3]);
            if (rowDate === newDate && rowJam === newJam) {
              throw new Error('Laporan Retensi untuk Jam ' + (cleanRowData[3] || '') + ' pada tanggal ' + (cleanRowData[2] || '') + ' sudah digunakan oleh data lain di server.');
            }
          }
        }
      }

      // Validasi keunikan khusus sheet IDUL FITRI saat update
      if (sheetName === 'IDUL FITRI') {
        const newTahun = (cleanRowData[2] || '').toString().trim().toLowerCase();
        const newDate = normalizeDateStr_(cleanRowData[3]);
        const newCm = (cleanRowData[5] || '').toString().trim();
        const newNama = (cleanRowData[6] || '').toString().trim().toUpperCase();
        for (let i = 1; i < displayData.length; i++) {
          const rowId = String(displayData[i][1]).trim();
          if (rowId !== idToFind) {
            const rowTahun = (displayData[i][2] || '').toString().trim().toLowerCase();
            const rowDate = normalizeDateStr_(displayData[i][3]);
            const rowCm = (displayData[i][5] || '').toString().trim();
            const rowNama = (displayData[i][6] || '').toString().trim().toUpperCase();
            if (rowTahun === newTahun && rowDate === newDate) {
              const cmMatch = newCm && rowCm && newCm === rowCm;
              const namaMatch = newNama && rowNama && newNama === rowNama;
              if (cmMatch || namaMatch) {
                throw new Error('Data Pasien ' + (cleanRowData[6] || cleanRowData[5]) + ' pada Idul Fitri Tahun ' + (cleanRowData[2] || '') + ' sudah digunakan oleh data lain di server.');
              }
            }
          }
        }
      }

      // Validasi keunikan khusus sheet USERS saat update (NAMA tidak boleh duplikat dengan akun lain)
      if (sheetName === 'USERS') {
        const rawValues = sheet.getDataRange().getValues();
        const newNama = (cleanRowData[2] || '').toString().trim().toLowerCase();
        for (let i = 1; i < displayData.length; i++) {
          if (String(displayData[i][1]).trim() !== idToFind && (displayData[i][2] || '').toString().trim().toLowerCase() === newNama) {
            throw new Error('Nama pengguna "' + cleanRowData[2] + '" sudah digunakan oleh akun lain.');
          }
          if (String(displayData[i][1]).trim() === idToFind) {
            const incomingPwd = (cleanRowData[3] || '').toString().trim();
            if (!incomingPwd || incomingPwd === '••••••••') {
              cleanRowData[3] = rawValues[i][3]; // Pertahankan password hash lama
            } else {
              cleanRowData[3] = hashPassword_(incomingPwd); // Hash password baru
            }
          }
        }
      }

      for (let i = 1; i < displayData.length; i++) {
        if (String(displayData[i][1]).trim() === idToFind) {
          if (sheetName === 'RESPON TIME') {
            sheet.getRange(i + 1, 4, 1, 4).setNumberFormat('@');
          }
          sheet.getRange(i + 1, 1, 1, cleanRowData.length).setValues([cleanRowData]);
          found = true;
          break;
        }
      }
      if (!found) {
        throw new Error('Data dengan ID ' + idToFind + ' tidak ditemukan di server.');
      }
    }
    // Lakukan Penomoran Ulang setelah simpan/update
    renumberSheet(sheetName);
    bumpRev_(sheetName);
    // Kembalikan data terbaru untuk Cache FrontEnd
    return getSheetData(sheetName, token);
  } finally {
    lock.releaseLock();
  }
}

function deleteData(sheetName, id, token) {
  if (!ALLOWED_SHEETS.includes(sheetName)) {
    throw new Error('Akses Ditolak: Modul sheet "' + sheetName + '" tidak diizinkan.');
  }

  const session = verifySessionToken_(token);
  assertUserCanAccess_(session, sheetName, 'delete');

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(sheetName);
    if (!sheet) throw new Error('Sheet ' + sheetName + ' tidak ditemukan.');
    const data = sheet.getDataRange().getDisplayValues();
    const idToFind = String(id).trim();
    let found = false;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][1]).trim() === idToFind) {
        sheet.deleteRow(i + 1);
        found = true;
        break;
      }
    }
    if (!found) {
      throw new Error('Data dengan ID ' + id + ' tidak ditemukan di server.');
    }
    renumberSheet(sheetName);
    bumpRev_(sheetName);
    return getSheetData(sheetName, token);
  } finally {
    lock.releaseLock();
  }
}

// ==========================================
// 4. MENGAMBIL & MENGELOLA FOTO SLIDESHOW (DRIVE - MAKS 9 FOTO)
// ==========================================
function getSlideshowImages() {
  try {
    const folder = DriveApp.getFolderById(SLIDESHOW_FOLDER_ID);
    const files = folder.getFiles();
    const slots = [];
    for (let i = 1; i <= 9; i++) {
      slots.push({ slot: i, id: null, url: null, name: null });
    }
    
    const unassigned = [];
    while (files.hasNext()) {
      const file = files.next();
      if (file.isTrashed()) continue;
      const mimeType = file.getMimeType();
      if (!mimeType.startsWith('image/')) continue;
      
      const fname = file.getName();
      const m = fname.match(/slideshow_([1-9])\b/i);
      if (m) {
        const idx = parseInt(m[1], 10) - 1;
        if (idx >= 0 && idx < 9 && !slots[idx].id) {
          slots[idx] = {
            slot: idx + 1,
            id: file.getId(),
            url: 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1920',
            name: fname
          };
          continue;
        }
      }
      unassigned.push({
        id: file.getId(),
        url: 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1920',
        name: fname
      });
    }
    
    // Assign foto lainnya ke slot kosong
    for (let i = 0; i < 9 && unassigned.length > 0; i++) {
      if (!slots[i].id) {
        const item = unassigned.shift();
        slots[i] = {
          slot: i + 1,
          id: item.id,
          url: item.url,
          name: item.name
        };
      }
    }
    
    return slots;
  } catch (e) {
    console.error('getSlideshowImages error: ' + e.toString());
    const fallback = [];
    for (let i = 1; i <= 9; i++) {
      fallback.push({ slot: i, id: null, url: null, name: null });
    }
    return fallback;
  }
}

function uploadSlideshowPhoto(slotIndex, base64Data, mimeType, token) {
  try {
    const session = verifySessionToken_(token);
    const roleLower = (session && session.role ? session.role : '').toLowerCase().trim();
    if (roleLower !== 'super admin' && roleLower !== 'superadmin') {
      return { success: false, message: 'Akses Ditolak: Hanya Super Admin yang berwenang mengunggah foto slideshow.' };
    }

    const slot = parseInt(slotIndex, 10);
    if (isNaN(slot) || slot < 1 || slot > 9) {
      return { success: false, message: 'Nomor slot tidak valid (wajib 1 - 9).' };
    }

    const cleanMime = (mimeType || 'image/jpeg').toLowerCase().trim();
    const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowedMimes.includes(cleanMime)) {
      return { success: false, message: 'Format gambar tidak didukung (hanya JPG, PNG, atau WEBP).' };
    }
    
    const folder = DriveApp.getFolderById(SLIDESHOW_FOLDER_ID);
    
    // Hapus/trash file foto lama pada slot ini jika ada
    const files = folder.getFiles();
    while (files.hasNext()) {
      const f = files.next();
      if (f.isTrashed()) continue;
      const fname = f.getName().toLowerCase();
      if (fname.startsWith('slideshow_' + slot + '.') || fname === 'slideshow_' + slot) {
        f.setTrashed(true);
      }
    }
    
    // Bersihkan format data URL jika ada
    let cleanBase64 = base64Data || '';
    if (cleanBase64.indexOf(',') > -1) {
      cleanBase64 = cleanBase64.split(',')[1];
    }
    
    const contentType = cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime;
    const decodedBytes = Utilities.base64Decode(cleanBase64);
    const ext = cleanMime.indexOf('png') >= 0 ? '.png' : (cleanMime.indexOf('webp') >= 0 ? '.webp' : '.jpg');
    const fileName = 'slideshow_' + slot + ext;
    const blob = Utilities.newBlob(decodedBytes, contentType, fileName);
    
    const newFile = folder.createFile(blob);
    try {
      newFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (errSharing) {}
    
    return {
      success: true,
      message: 'Foto ' + slot + ' berhasil disimpan!',
      slots: getSlideshowImages()
    };
  } catch (err) {
    return { success: false, message: 'Gagal mengunggah foto: ' + err.toString() };
  }
}

function deleteSlideshowPhoto(slotIndex, token) {
  try {
    const session = verifySessionToken_(token);
    const roleLower = (session && session.role ? session.role : '').toLowerCase().trim();
    if (roleLower !== 'super admin' && roleLower !== 'superadmin') {
      return { success: false, message: 'Akses Ditolak: Hanya Super Admin yang berwenang menghapus foto slideshow.' };
    }

    const slot = parseInt(slotIndex, 10);
    if (isNaN(slot) || slot < 1 || slot > 9) {
      return { success: false, message: 'Nomor slot tidak valid (wajib 1 - 9).' };
    }
    
    const folder = DriveApp.getFolderById(SLIDESHOW_FOLDER_ID);
    const files = folder.getFiles();
    let deleted = false;
    while (files.hasNext()) {
      const f = files.next();
      if (f.isTrashed()) continue;
      const fname = f.getName().toLowerCase();
      if (fname.startsWith('slideshow_' + slot + '.') || fname === 'slideshow_' + slot) {
        f.setTrashed(true);
        deleted = true;
      }
    }
    return {
      success: true,
      message: deleted ? 'Foto ' + slot + ' berhasil dihapus.' : 'Foto tidak ditemukan.',
      slots: getSlideshowImages()
    };
  } catch (err) {
    return { success: false, message: 'Gagal menghapus foto: ' + err.toString() };
  }
}

// ==========================================
// 4B. BACKUP DATABASE (SUPER ADMIN)
// ==========================================
function backupDatabase(token) {
  try {
    const session = verifySessionToken_(token);
    const roleLower = (session && session.role ? session.role : '').toLowerCase().trim();
    if (roleLower !== 'super admin' && roleLower !== 'superadmin') {
      return { success: false, message: 'Akses Ditolak: Hanya Super Admin yang berwenang melakukan backup database.' };
    }

    if (!BACKUP_FOLDER_ID || BACKUP_FOLDER_ID.trim() === '') {
      return { success: false, message: 'BACKUP_FOLDER_ID belum dikonfigurasi di server.' };
    }

    const backupFolder = DriveApp.getFolderById(BACKUP_FOLDER_ID);
    const dateStr = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
    const timeStr = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'HH.mm');
    const baseName = dateStr + '_Backup Database IGD';

    // Periksa apakah file dengan nama dasar sudah ada pada hari ini; jika ada, tambahkan penanda jam
    let targetName = baseName;
    const existing = backupFolder.getFilesByName(baseName);
    if (existing.hasNext()) {
      targetName = baseName + ' (' + timeStr + ')';
    }

    // Salin seluruh isi Spreadsheet Database (semua sheet)
    const sourceFile = DriveApp.getFileById(SHEET_ID);
    const backupFile = sourceFile.makeCopy(targetName, backupFolder);

    return {
      success: true,
      message: 'Backup database berhasil disimpan!',
      fileName: backupFile.getName(),
      fileUrl: backupFile.getUrl(),
      createdDate: Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss')
    };
  } catch (err) {
    return { success: false, message: 'Gagal melakukan backup: ' + err.toString() };
  }
}

function listDatabaseBackups(token) {
  try {
    const session = verifySessionToken_(token);
    const roleLower = (session && session.role ? session.role : '').toLowerCase().trim();
    if (roleLower !== 'super admin' && roleLower !== 'superadmin') {
      return { success: false, message: 'Akses Ditolak: Hanya Super Admin yang berwenang melihat riwayat backup.', backups: [] };
    }

    if (!BACKUP_FOLDER_ID || BACKUP_FOLDER_ID.trim() === '') {
      return { success: false, message: 'BACKUP_FOLDER_ID belum dikonfigurasi.', backups: [] };
    }

    const backupFolder = DriveApp.getFolderById(BACKUP_FOLDER_ID);
    const files = backupFolder.getFiles();
    const list = [];

    while (files.hasNext()) {
      const f = files.next();
      if (f.isTrashed()) continue;
      const name = f.getName();
      if (name.indexOf('_Backup Database IGD') !== -1) {
        list.push({
          id: f.getId(),
          name: name,
          url: f.getUrl(),
          createdDate: Utilities.formatDate(f.getDateCreated(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss'),
          size: f.getSize()
        });
      }
    }

    // Urutkan terbaru di atas (descending)
    list.sort(function(a, b) {
      return (b.createdDate || '').localeCompare(a.createdDate || '');
    });

    return { success: true, backups: list.slice(0, 30) };
  } catch (err) {
    return { success: false, message: 'Gagal mengambil riwayat backup: ' + err.toString(), backups: [] };
  }
}

// ==========================================
// 5. MANAJEMEN SUBFOLDER & CLEANUP EKSPOR SEMENTARA
// ==========================================
function getOrCreateTempExportsFolder(forceRefresh) {
  const cacheKey = 'IGD_TEMP_EXPORTS_FOLDER_ID';
  let cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) {}

  // Jalur cepat: gunakan folder ID yang sudah di-cache (hindari lookup Drive berulang)
  if (!forceRefresh && cache) {
    try {
      const cachedId = cache.get(cacheKey);
      if (cachedId) {
        const cachedFolder = DriveApp.getFolderById(cachedId);
        if (cachedFolder && cachedFolder.getName() === 'Temp_Exports' && !cachedFolder.isTrashed()) {
          return cachedFolder;
        }
      }
    } catch (cacheErr) {
      try { cache.remove(cacheKey); } catch (e) {}
    }
  }

  let parentFolder = null;
  if (FOLDER_ID && FOLDER_ID.trim() !== '') {
    try {
      parentFolder = DriveApp.getFolderById(FOLDER_ID);
    } catch (e) {
      console.warn('Peringatan: FOLDER_ID tidak dapat diakses (' + FOLDER_ID + '), fallback ke root drive: ' + e.toString());
    }
  }

  // Jika parentFolder belum diperoleh, fallback ke root folder Drive
  if (!parentFolder) {
    try {
      parentFolder = DriveApp.getRootFolder();
    } catch (eRoot) {
      console.warn('Gagal mengakses root folder: ' + eRoot.toString());
    }
  }

  let resolved = null;
  if (parentFolder) {
    try {
      const subfolders = parentFolder.getFoldersByName('Temp_Exports');
      if (subfolders.hasNext()) {
        resolved = subfolders.next();
      } else {
        resolved = parentFolder.createFolder('Temp_Exports');
      }
    } catch (subErr) {
      console.warn('Gagal mengelola subfolder Temp_Exports, gunakan parent folder: ' + subErr.toString());
      resolved = parentFolder;
    }
  }

  if (!resolved) resolved = DriveApp.getRootFolder();

  // Simpan ID folder Temp_Exports agar ekspor berikutnya tidak perlu lookup berulang
  if (cache && resolved) {
    try {
      if (resolved.getName() === 'Temp_Exports') {
        cache.put(cacheKey, resolved.getId(), 21600); // 6 jam
      }
    } catch (e) {}
  }

  return resolved;
}

function cleanupOldTempExports(tempFolderOpt) {
  try {
    // Throttle: pembersihan file lama (>24 jam) cukup berkala agar tidak memperlambat ekspor
    let cache = null;
    try { cache = CacheService.getScriptCache(); } catch (e) {}
    const throttleKey = 'IGD_TEMP_EXPORTS_LAST_CLEANUP';
    if (cache) {
      try {
        if (cache.get(throttleKey)) return; // sudah dibersihkan baru-baru ini
      } catch (e) {}
    }

    const tempFolder = tempFolderOpt || getOrCreateTempExportsFolder();
    // Pengamanan ketat: jangan pernah menyapu folder Root Drive
    if (tempFolder.getId() === DriveApp.getRootFolder().getId() || tempFolder.getName() !== 'Temp_Exports') {
      console.warn('Pembersihan dibatalkan: folder tujuan bukan Temp_Exports.');
      if (cache) { try { cache.put(throttleKey, '1', 21600); } catch (e) {} }
      return;
    }
    const files = tempFolder.getFiles();
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000; // Sesuai PRD: berkas lebih tua dari 24 jam
    while (files.hasNext()) {
      const file = files.next();
      const fName = file.getName();
      // Hanya bersihkan file sementara retensi yang sudah usang (> 24 jam)
      if ((fName.indexOf('Laporan_Retensi_') === 0 || fName.indexOf('Data_Retensi_') === 0 || fName.indexOf('temp_') === 0) &&
          file.getLastUpdated().getTime() < oneDayAgo) {
        file.setTrashed(true);
      }
    }

    // Tandai sudah dibersihkan (6 jam) agar permintaan ekspor berikutnya tidak terhambat
    if (cache) { try { cache.put(throttleKey, String(Date.now()), 21600); } catch (e) {} }
  } catch (err) {
    console.warn('Peringatan cleanup berkas sementara: ' + err.toString());
  }
}

// ==========================================
// 6. EXPORT WORD (KHUSUS RETENSI)
// ==========================================
/**
 * Helper penggantian placeholder multiline pada kontainer dokumen (Body/Header/Footer).
 * Mengatasi batasan DocumentApp.replaceText yang tidak mengizinkan karakter newline (\n).
 */
function replacePlaceholderInContainer_(container, pattern, rawVal) {
  if (!container) return;
  const rawStr = String(rawVal !== undefined && rawVal !== null ? rawVal : '');

  // Jika teks baris tunggal (tanpa newline), gunakan replaceText bawaan GAS yang sangat cepat
  if (rawStr.indexOf('\n') === -1) {
    const safeVal = rawStr.replace(/\\/g, '\\\\').replace(/\$/g, '\\$');
    try {
      container.replaceText(pattern, safeVal);
    } catch (e) {
      console.warn('replaceText gagal: ' + e.toString());
    }
    return;
  }

  // Jika teks mengandung multi baris (\n):
  const lines = rawStr.split(/\r?\n/);
  let found = container.findText(pattern);
  let maxLoop = 50; // Guard terhadap perulangan tak terbatas
  while (found && maxLoop-- > 0) {
    const textElement = found.getElement().asText();
    const elemText = textElement.getText();
    const isPartial = (typeof found.isPartial === 'function') ? found.isPartial() : (found.getStartOffset() >= 0);
    const startOffset = isPartial ? found.getStartOffset() : 0;
    const endOffset = isPartial ? found.getEndOffsetInclusive() : Math.max(0, elemText.length - 1);
    const parent = textElement.getParent();

    if (parent && parent.getType() === DocumentApp.ElementType.PARAGRAPH) {
      const para = parent.asParagraph();
      const parentContainer = para.getParent();
      const childIdx = parentContainer.getChildIndex(para);

      // Hitung offset absolut terhadap para.getText() jika paragraf memiliki beberapa child Text run
      let absStart = startOffset;
      let absEnd = endOffset;
      try {
        const textChildIdx = para.getChildIndex(textElement);
        let precedingLen = 0;
        for (let c = 0; c < textChildIdx; c++) {
          const ch = para.getChild(c);
          if (ch.getType() === DocumentApp.ElementType.TEXT) {
            precedingLen += ch.asText().getText().length;
          }
        }
        absStart = precedingLen + startOffset;
        absEnd = precedingLen + endOffset;
      } catch (offsetErr) {}

      const fullText = para.getText();
      const prefix = fullText.substring(0, absStart);
      const suffix = fullText.substring(absEnd + 1);

      let firstLine = lines[0];
      // Jika prefix diakhiri kata 'KASUS' dan firstLine diawali 'KASUS', hapus dari firstLine agar tidak ganda
      if (/kasus\s*$/i.test(prefix.trim()) && /^kasus\s+/i.test(firstLine.trim())) {
        firstLine = firstLine.trim().replace(/^kasus\s+/i, '');
      }

      para.setText(prefix + firstLine);

      // Sisipkan baris-baris rincian berikutnya di bawahnya
      for (let i = 1; i < lines.length; i++) {
        let lineText = lines[i];
        if (i === lines.length - 1 && suffix) {
          lineText += suffix;
        }

        let newPara = null;
        if (parentContainer.getType() === DocumentApp.ElementType.BODY_SECTION) {
          newPara = parentContainer.asBody().insertParagraph(childIdx + i, lineText);
        } else if (parentContainer.getType() === DocumentApp.ElementType.TABLE_CELL) {
          newPara = parentContainer.asTableCell().insertParagraph(childIdx + i, lineText);
        } else if (parentContainer.getType() === DocumentApp.ElementType.HEADER_SECTION) {
          newPara = parentContainer.asHeaderSection().insertParagraph(childIdx + i, lineText);
        } else if (parentContainer.getType() === DocumentApp.ElementType.FOOTER_SECTION) {
          newPara = parentContainer.asFooterSection().insertParagraph(childIdx + i, lineText);
        } else {
          newPara = container.insertParagraph(childIdx + i, lineText);
        }

        if (newPara) {
          try {
            newPara.setAttributes(para.getAttributes());
          } catch (attrErr) {}
        }
      }
    } else {
      try {
        if (elemText.length > 0 && endOffset >= startOffset) {
          textElement.deleteText(startOffset, endOffset);
        }
        textElement.insertText(startOffset, lines.join(', '));
      } catch (err) {}
    }

    // Cari ulang dari awal karena para.setText/deleteText dapat membatalkan RangeElement lama
    found = container.findText(pattern);
  }
}

/**
 * Multi-strategy export docx binary dari Google Doc.
 * Menangani redirect 307 secara otomatis tanpa mengirim Authorization header ke googleusercontent.
 */
function exportDocToDocxBase64_(docId) {
  let base64Data = null;
  const oauthToken = ScriptApp.getOAuthToken();

  // Strategi 1: Drive API v3 export endpoint (Paling stabil, streaming binary langsung)
  try {
    const driveV3Url = "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(docId) + "/export?mimeType=application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const res1 = UrlFetchApp.fetch(driveV3Url, {
      headers: { Authorization: 'Bearer ' + oauthToken },
      muteHttpExceptions: true
    });
    if (res1.getResponseCode() === 200) {
      const bytes = res1.getBlob().getBytes();
      if (bytes && bytes.length > 50) {
        return Utilities.base64Encode(bytes);
      }
    } else {
      console.warn("Strategi 1 (Drive v3) mengembalikan status: " + res1.getResponseCode());
    }
  } catch (err1) {
    console.warn("Strategi 1 (Drive v3) error: " + err1.toString());
  }

  // Strategi 2: Google Docs export endpoint (/export?format=docx) dengan penanganan redirect 307
  try {
    const docsExportUrl = "https://docs.google.com/document/d/" + encodeURIComponent(docId) + "/export?format=docx";
    const res2 = UrlFetchApp.fetch(docsExportUrl, {
      headers: { Authorization: 'Bearer ' + oauthToken },
      followRedirects: false,
      muteHttpExceptions: true
    });
    const code2 = res2.getResponseCode();
    if (code2 === 200) {
      const bytes = res2.getBlob().getBytes();
      if (bytes && bytes.length > 50) {
        return Utilities.base64Encode(bytes);
      }
    } else if (code2 === 307 || code2 === 302 || code2 === 301) {
      const headers = res2.getAllHeaders();
      const redirectLoc = headers['Location'] || headers['location'];
      if (redirectLoc) {
        // PENTING: Jangan sertakan Authorization header pada URL googleusercontent pre-signed
        const resRedirect = UrlFetchApp.fetch(redirectLoc, {
          muteHttpExceptions: true
        });
        if (resRedirect.getResponseCode() === 200) {
          const bytes = resRedirect.getBlob().getBytes();
          if (bytes && bytes.length > 50) {
            return Utilities.base64Encode(bytes);
          }
        }
      }
    }
  } catch (err2) {
    console.warn("Strategi 2 (Docs Export) error: " + err2.toString());
  }

  // Strategi 3: Feeds download endpoint dengan penanganan redirect 307
  try {
    const feedsUrl = "https://docs.google.com/feeds/download/documents/export/Export?id=" + encodeURIComponent(docId) + "&exportFormat=docx";
    const res3 = UrlFetchApp.fetch(feedsUrl, {
      headers: { Authorization: 'Bearer ' + oauthToken },
      followRedirects: false,
      muteHttpExceptions: true
    });
    const code3 = res3.getResponseCode();
    if (code3 === 200) {
      const bytes = res3.getBlob().getBytes();
      if (bytes && bytes.length > 50) {
        return Utilities.base64Encode(bytes);
      }
    } else if (code3 === 307 || code3 === 302 || code3 === 301) {
      const headers = res3.getAllHeaders();
      const redirectLoc = headers['Location'] || headers['location'];
      if (redirectLoc) {
        const resRedirect = UrlFetchApp.fetch(redirectLoc, {
          muteHttpExceptions: true
        });
        if (resRedirect.getResponseCode() === 200) {
          const bytes = resRedirect.getBlob().getBytes();
          if (bytes && bytes.length > 50) {
            return Utilities.base64Encode(bytes);
          }
        }
      }
    }
  } catch (err3) {
    console.warn("Strategi 3 (Feeds) error: " + err3.toString());
  }

  // Strategi 4: Menggunakan getAs jika didukung lingkungan runtime
  try {
    const file = DriveApp.getFileById(docId);
    const blob = file.getAs('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    if (blob) {
      const bytes = blob.getBytes();
      if (bytes && bytes.length > 50) {
        return Utilities.base64Encode(bytes);
      }
    }
  } catch (err4) {}

  return null;
}

function generateRetensiDoc(docData, token) {
  let newFile = null;
  try {
    const session = verifySessionToken_(token);
    assertUserCanAccess_(session, 'RETENSI', 'export');

    // Validasi parameter aman
    if (!docData) throw new Error("Data permintaan kosong.");
    if (typeof docData === 'string') docData = JSON.parse(docData);
    
    // K3 FIX: Hardcode templateId untuk mencegah eksfiltrasi file Google Docs lain
    const templateId = '1DN_-I9XkF_dTzExMVyGwYRs4cqGw5eAsoEtRCX8s4bM';
    const placeholders = docData.placeholders || {};
    const tgl = placeholders['TANGGAL'] || 'Baru';
    const jam = placeholders['JAM'] ? '_' + String(placeholders['JAM']).replace(/[^a-zA-Z0-9]/g, '') : '';
    const newFileName = 'Data_Retensi_' + tgl + jam;
    
    // Ambil template dokumen dengan penanganan error yang jelas
    let templateFile = null;
    try {
      templateFile = DriveApp.getFileById(templateId);
    } catch (tplErr) {
      throw new Error("Template Dokumen Retensi (" + templateId + ") tidak dapat diakses atau belum dibagikan izinnya: " + tplErr.message);
    }

    // Resolve folder sementara sekali (di-cache) lalu bersihkan file lama secara berkala (throttled)
    // agar permintaan ekspor tidak menanggung biaya scan Drive setiap kali.
    let targetFolder = null;
    try {
      targetFolder = getOrCreateTempExportsFolder();
    } catch (fErr) {
      console.warn("Gagal memperoleh folder ekspor sementara: " + fErr.toString());
    }
    try {
      cleanupOldTempExports(targetFolder);
    } catch (cleanupErr) {
      console.warn('Pembersihan berkas sementara dilewati: ' + cleanupErr.toString());
    }

    if (targetFolder) {
      try {
        newFile = templateFile.makeCopy(newFileName, targetFolder);
      } catch (cpErr) {
        console.warn("makeCopy ke targetFolder gagal, fallback ke root: " + cpErr.toString());
        newFile = templateFile.makeCopy(newFileName);
      }
    } else {
      newFile = templateFile.makeCopy(newFileName);
    }
    const docId = newFile.getId();
    
    // Buka dokumen duplikat untuk memanipulasi teks
    const doc = DocumentApp.openById(docId);
    const body = doc.getBody();
    const header = doc.getHeader();
    const footer = doc.getFooter();

    // Optimasi Cerdas: Ambil teks seluruh bagian sekali saja untuk verifikasi keberadaan placeholder
    // Ini memangkas lebih dari 100 pemanggilan RPC yang tidak perlu pada server Google Docs
    const bodyText = body ? body.getText() : '';
    const headerText = header ? header.getText() : '';
    const footerText = footer ? footer.getText() : '';
    
    // Bangun lookup nilai dari placeholder client (normalisasi kunci agar alias/spasi/case cocok)
    const placeholderLookup = {};
    const normPHKey = function(k) {
      return String(k || '').toLowerCase().replace(/\s+/g, ' ').trim();
    };
    for (const key in placeholders) {
      if (!Object.prototype.hasOwnProperty.call(placeholders, key)) continue;
      const nk = normPHKey(key);
      if (!nk) continue;
      // Simpan nilai pertama yang valid; alias lain dengan nilai sama tidak masalah
      if (placeholderLookup[nk] === undefined) {
        placeholderLookup[nk] = placeholders[key] !== undefined && placeholders[key] !== null ? String(placeholders[key]) : '';
      }
    }

    // Kumpulkan token placeholder yang BENAR-BENAR ada di dokumen, lalu ganti sekali per token unik
    // (menghindari iterasi puluhan alias key client yang tidak dipakai template)
    const collectTokens = function(text) {
      const map = {};
      if (!text) return map;
      const re = /(?:<<|{{)\s*([\s\S]*?)\s*(?:>>|}})/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        const inner = m[1];
        const nk = normPHKey(inner);
        if (nk && map[nk] === undefined) map[nk] = inner; // simpan bentuk asli untuk pola replace
      }
      return map;
    };

    const tokens = {};
    const mergeTokens = function(src) {
      for (const nk in src) {
        if (Object.prototype.hasOwnProperty.call(src, nk) && tokens[nk] === undefined) tokens[nk] = src[nk];
      }
    };
    mergeTokens(collectTokens(bodyText));
    mergeTokens(collectTokens(headerText));
    mergeTokens(collectTokens(footerText));

    const bodyTextNorm = bodyText ? normPHKey(bodyText) : '';
    const headerTextNorm = headerText ? normPHKey(headerText) : '';
    const footerTextNorm = footerText ? normPHKey(footerText) : '';

    for (const nk in tokens) {
      if (!Object.prototype.hasOwnProperty.call(tokens, nk)) continue;
      if (placeholderLookup[nk] === undefined) continue; // tidak ada nilai dari client
      const inner = tokens[nk];
      const rawVal = placeholderLookup[nk];
      const escapedKey = inner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const combinedPattern = '(?i)(<<|\\{\\{)\\s*' + escapedKey + '\\s*(>>|\\}\\})';

      if (body && bodyTextNorm.indexOf(nk) !== -1) {
        replacePlaceholderInContainer_(body, combinedPattern, rawVal);
      }
      if (header && headerTextNorm.indexOf(nk) !== -1) {
        replacePlaceholderInContainer_(header, combinedPattern, rawVal);
      }
      if (footer && footerTextNorm.indexOf(nk) !== -1) {
        replacePlaceholderInContainer_(footer, combinedPattern, rawVal);
      }
    }
    
    // Wajib simpan dan tutup agar perubahan teks tersinkronisasi
    doc.saveAndClose();
    
    // Ambil binary DOCX menggunakan multi-strategy export yang handal
    const base64Data = exportDocToDocxBase64_(docId);
    
    // CEGAH SIMPAN DI GDRIVE: Segera hapus berkas salinan sementara dari Google Drive
    // Berkas Word HANYA disimpan ke perangkat pengguna via stream base64/Blob di browser
    if (newFile) {
      try {
        newFile.setTrashed(true);
      } catch (delErr) {
        console.warn("Peringatan penghapusan berkas sementara: " + delErr.toString());
      }
    }

    if (!base64Data) {
      throw new Error("Gagal mengonversi dokumen Word ke binary.");
    }
    
    return {
      success: true,
      filename: newFileName + '.docx',
      base64: base64Data
    };
  } catch (e) {
    if (newFile) {
      try {
        newFile.setTrashed(true);
      } catch (delErr) {}
    }
    throw new Error(e.toString());
  }
}