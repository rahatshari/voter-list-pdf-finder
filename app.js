import * as pdfjsLib from './vendor/pdf.min.mjs';
import { parseVoterListPdf } from './parser.js';
import { normalizeForSearch, toBengaliDigits, toEnglishDigits } from './decoder.js';
import { buildApkJsonBundle, groupFilesIntoVillages } from './exporter.js';
import { createZipBlob } from './zip.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.mjs';

const ITEMS_PER_PAGE = 24;

// Application state
const state = {
  files: [], // { fileId, fileName, numPages, pdfDoc, meta, voters, genderOverride, voterCount, activeCount }
  villages: [], // editable APK village configs
  includeMigrated: true,
  jsonPreview: {
    fileName: '',
    content: ''
  },
  allVoters: [],
  filteredVoters: [],
  currentPage: 1,
  quickFilter: 'all', // all | active | female | male | migrated
  viewer: {
    fileId: null,
    pageNum: 1,
    scale: 1.35
  }
};

// DOM elements
const els = {
  pdfInput: document.getElementById('vlfPdfInput'),
  dropZone: document.getElementById('vlfDropZone'),
  sampleBar: document.getElementById('vlfSampleBar'),
  loadSamplesBtn: document.getElementById('vlfLoadSamplesBtn'),
  progressWrap: document.getElementById('vlfProgressWrap'),
  progressText: document.getElementById('vlfProgressText'),
  progressPct: document.getElementById('vlfProgressPct'),
  progressFill: document.getElementById('vlfProgressFill'),
  workspace: document.getElementById('vlfWorkspace'),
  loadedFilesText: document.getElementById('vlfLoadedFilesText'),
  addMoreBtn: document.getElementById('vlfAddMoreBtn'),
  exportCsvBtn: document.getElementById('vlfExportCsvBtn'),
  exportJsonBtn: document.getElementById('vlfExportJsonBtn'),
  clearAllBtn: document.getElementById('vlfClearAllBtn'),
  metaDist: document.getElementById('vlfMetaDist'),
  metaWard: document.getElementById('vlfMetaWard'),
  metaArea: document.getElementById('vlfMetaArea'),
  metaTotal: document.getElementById('vlfMetaTotal'),
  mainSearch: document.getElementById('vlfMainSearch'),
  subSearch: document.getElementById('vlfSubSearch'),
  clearMainBtn: document.getElementById('vlfClearMainBtn'),
  clearSubBtn: document.getElementById('vlfClearSubBtn'),
  fieldFilter: document.getElementById('vlfFieldFilter'),
  quickFilters: document.getElementById('vlfQuickFilters'),
  resultSummary: document.getElementById('vlfResultSummary'),
  resultsGrid: document.getElementById('vlfResultsGrid'),
  pagination: document.getElementById('vlfPagination'),
  pageViewer: document.getElementById('vlfPageViewer'),
  pvTitle: document.getElementById('vlfPvTitle'),
  pvZoomOut: document.getElementById('vlfPvZoomOut'),
  pvZoomIn: document.getElementById('vlfPvZoomIn'),
  pvZoomLabel: document.getElementById('vlfPvZoomLabel'),
  pvClose: document.getElementById('vlfPvClose'),
  pdfCanvas: document.getElementById('vlfPdfCanvas'),
  jsonModal: document.getElementById('vlfJsonModal'),
  jsonModalClose: document.getElementById('vlfJsonModalClose'),
  includeMigratedChk: document.getElementById('vlfIncludeMigratedChk'),
  downloadZipBtn: document.getElementById('vlfDownloadZipBtn'),
  downloadVillagesIndexBtn: document.getElementById('vlfDownloadVillagesIndexBtn'),
  previewVillagesIndexBtn: document.getElementById('vlfPreviewVillagesIndexBtn'),
  jsonVillageList: document.getElementById('vlfJsonVillageList'),
  jsonPreviewModal: document.getElementById('vlfJsonPreviewModal'),
  jsonPreviewTitle: document.getElementById('vlfJsonPreviewTitle'),
  jsonPreviewCode: document.getElementById('vlfJsonPreviewCode'),
  jsonPreviewCopyBtn: document.getElementById('vlfJsonPreviewCopyBtn'),
  jsonPreviewDlBtn: document.getElementById('vlfJsonPreviewDlBtn'),
  jsonPreviewCloseBtn: document.getElementById('vlfJsonPreviewCloseBtn'),
  toast: document.getElementById('vlfToast')
};

let toastTimer = null;
function showToast(msg, isError = false) {
  els.toast.textContent = msg;
  els.toast.style.background = isError ? '#ef4444' : '#10b981';
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove('show');
  }, 2600);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Highlight matched query terms (supports both English and Bengali digits).
 */
function highlightText(text, terms) {
  const safe = escapeHtml(text);
  if (!safe || !terms.length) return safe;

  const variants = new Set();
  for (const term of terms) {
    const t = term.trim();
    if (!t) continue;
    variants.add(t);
    variants.add(toBengaliDigits(t));
    variants.add(toEnglishDigits(t));
  }

  const pattern = [...variants]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join('|');

  if (!pattern) return safe;
  try {
    const re = new RegExp(`(${pattern})`, 'gi');
    return safe.replace(re, '<mark class="vlf-hl">$1</mark>');
  } catch {
    return safe;
  }
}

/**
 * Load and parse one or more PDF files.
 */
async function handleFiles(fileList) {
  const pdfFiles = [...fileList].filter(
    f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
  );

  if (!pdfFiles.length) {
    showToast('দয়া করে সঠিক PDF ফাইল নির্বাচন করুন!', true);
    return;
  }

  els.dropZone.classList.add('hidden');
  els.sampleBar?.classList.add('hidden');
  els.progressWrap.classList.remove('hidden');

  let newlyLoadedVoters = 0;

  try {
    for (let i = 0; i < pdfFiles.length; i++) {
      const file = pdfFiles[i];
      const fileId = `pdf_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`;

      els.progressText.textContent = `ফাইল পড়া হচ্ছে (${toBengaliDigits(i + 1)}/${toBengaliDigits(pdfFiles.length)}): ${file.name}`;
      els.progressPct.textContent = '০%';
      els.progressFill.style.width = '2%';

      const arrayBuffer = await file.arrayBuffer();
      const uint8 = new Uint8Array(arrayBuffer);

      const loadingTask = pdfjsLib.getDocument({
        data: uint8,
        useSystemFonts: true
      });
      const pdfDoc = await loadingTask.promise;

      const parsed = await parseVoterListPdf(pdfDoc, file.name, fileId, (curr, total) => {
        const pct = Math.round((curr / total) * 100);
        els.progressText.textContent = `${file.name} — পৃষ্ঠা ${toBengaliDigits(curr)}/${toBengaliDigits(total)} প্রসেস হচ্ছে...`;
        els.progressPct.textContent = `${toBengaliDigits(pct)}%`;
        els.progressFill.style.width = `${pct}%`;
      });

      const activeCount = parsed.voters.filter(v => !v.isMigrated).length;

      // Pre-compute search index fields for instant filtering
      for (const v of parsed.voters) {
        v._search = {
          name: normalizeForSearch(v.name),
          voterNo: normalizeForSearch(v.voterNo),
          serial: normalizeForSearch(v.serial),
          father: normalizeForSearch(v.father),
          mother: normalizeForSearch(v.mother),
          dob: normalizeForSearch(v.dob),
          address: normalizeForSearch(v.address),
          profession: normalizeForSearch(v.profession),
          all: normalizeForSearch(
            `${v.serial} ${v.name} ${v.voterNo} ${v.father} ${v.mother} ${v.dob} ${v.profession} ${v.address} ${v.gender} ${v.status}`
          )
        };
      }

      state.files.push({
        fileId,
        fileName: file.name,
        numPages: parsed.numPages,
        pdfDoc,
        meta: parsed.meta,
        voters: parsed.voters,
        genderOverride: parsed.meta.gender || 'পুরুষ',
        voterCount: parsed.voters.length,
        activeCount
      });

      state.allVoters.push(...parsed.voters);
      newlyLoadedVoters += activeCount;
    }

    rebuildVillageGroups();
    els.progressWrap.classList.add('hidden');
    els.workspace.classList.remove('hidden');

    updateLoadedSummary();
    applyFilters();

    if (newlyLoadedVoters > 0) {
      showToast(`সফলভাবে ${toBengaliDigits(newlyLoadedVoters)} জন ভোটার লোড হয়েছে!`);
    } else {
      showToast('PDF লোড হয়েছে, তবে কোনো টেক্সট ভোটার ডাটা পাওয়া যায়নি।', true);
    }
  } catch (err) {
    console.error('PDF parse error:', err);
    els.progressWrap.classList.add('hidden');
    if (state.files.length === 0) {
      els.dropZone.classList.remove('hidden');
    } else {
      els.workspace.classList.remove('hidden');
    }
    showToast('PDF প্রসেস করতে সমস্যা হয়েছে! ফাইলটি পাসওয়ার্ড-প্রটেক্টেড বা ক্ষতিগ্রস্ত হতে পারে।', true);
  } finally {
    els.pdfInput.value = '';
  }
}

function updateLoadedSummary() {
  const fileSummary = state.files
    .map(f => `${f.fileName} (${toBengaliDigits(f.numPages)} পৃষ্ঠা)`)
    .join(' • ');
  els.loadedFilesText.textContent = fileSummary || 'কোনো ফাইল লোড হয়নি';

  // Merge metadata from loaded files
  const firstMeta = state.files.find(f => f.meta.district || f.meta.voterArea)?.meta || state.files[0]?.meta;

  if (firstMeta) {
    const distParts = [firstMeta.district, firstMeta.upazila].filter(Boolean);
    els.metaDist.textContent = distParts.length ? distParts.join(' • ') : 'সনাক্ত হয়নি';

    const unionParts = [];
    if (firstMeta.union) unionParts.push(firstMeta.union);
    if (firstMeta.ward) unionParts.push(`ওয়ার্ড ${firstMeta.ward}`);
    els.metaWard.textContent = unionParts.length ? unionParts.join(' • ') : '-';

    if (firstMeta.voterArea) {
      els.metaArea.textContent = firstMeta.voterAreaCode
        ? `${firstMeta.voterArea} (${firstMeta.voterAreaCode})`
        : firstMeta.voterArea;
    } else {
      els.metaArea.textContent = '-';
    }
  }

  const activeTotal = state.allVoters.filter(v => !v.isMigrated).length;
  const migratedTotal = state.allVoters.length - activeTotal;
  els.metaTotal.textContent =
    migratedTotal > 0
      ? `${toBengaliDigits(activeTotal)} জন (+${toBengaliDigits(migratedTotal)} মাইগ্রেট/কর্তন)`
      : `${toBengaliDigits(activeTotal)} জন`;
}

function applyFilters() {
  const mainRaw = els.mainSearch.value.trim();
  const subRaw = els.subSearch.value.trim();
  const field = els.fieldFilter.value;

  els.clearMainBtn.classList.toggle('visible', mainRaw.length > 0);
  els.clearSubBtn.classList.toggle('visible', subRaw.length > 0);

  const mainTokens = normalizeForSearch(mainRaw).split(' ').filter(Boolean);
  const subTokens = normalizeForSearch(subRaw).split(' ').filter(Boolean);

  state.filteredVoters = state.allVoters.filter(v => {
    // Quick filter pill
    if (state.quickFilter === 'active' && v.isMigrated) return false;
    if (state.quickFilter === 'migrated' && !v.isMigrated) return false;
    if (state.quickFilter === 'female' && v.gender !== 'মহিলা') return false;
    if (state.quickFilter === 'male' && v.gender !== 'পুরুষ') return false;

    const targetField = v._search[field] ?? v._search.all;

    if (mainTokens.length) {
      for (const tok of mainTokens) {
        if (!targetField.includes(tok)) return false;
      }
    }

    if (subTokens.length) {
      for (const tok of subTokens) {
        if (!v._search.all.includes(tok)) return false;
      }
    }

    return true;
  });

  state.currentPage = 1;
  renderResults();
}

function renderResults() {
  const total = state.filteredVoters.length;
  els.resultSummary.textContent = `মোট ফলাফল: ${toBengaliDigits(total)} জন`;

  if (state.allVoters.length === 0) {
    els.resultsGrid.innerHTML = `
      <div class="vlf-empty-box">
        এই PDF ফাইল থেকে কোনো টেক্সট ভোটার ডাটা পাওয়া যায়নি। এটি স্ক্যান করা ইমেজ-ভিত্তিক PDF হতে পারে।
      </div>`;
    els.pagination.innerHTML = '';
    return;
  }

  if (total === 0) {
    els.resultsGrid.innerHTML = `
      <div class="vlf-empty-box">
        দুঃখিত! আপনার দেওয়া তথ্যের সাথে মিলে এমন কোনো ভোটার পাওয়া যায়নি। নামের একটি অংশ, পিতার নাম বা জন্মসাল দিয়ে চেষ্টা করুন।
      </div>`;
    els.pagination.innerHTML = '';
    return;
  }

  const totalPages = Math.ceil(total / ITEMS_PER_PAGE);
  if (state.currentPage > totalPages) state.currentPage = totalPages;

  const startIdx = (state.currentPage - 1) * ITEMS_PER_PAGE;
  const pageItems = state.filteredVoters.slice(startIdx, startIdx + ITEMS_PER_PAGE);

  const highlightTerms = [
    ...els.mainSearch.value.trim().split(/\s+/),
    ...els.subSearch.value.trim().split(/\s+/)
  ].filter(Boolean);

  const html = pageItems
    .map(v => {
      const genderBadge = v.gender
        ? `<span class="vlf-gender-badge ${v.gender === 'পুরুষ' ? 'male' : ''}">${escapeHtml(v.gender)}</span>`
        : '';

      if (v.isMigrated) {
        return `
          <article class="vlf-voter-card migrated" data-id="${escapeHtml(v.id)}">
            <div>
              <div class="vlf-card-top">
                <span class="vlf-serial-badge">ক্রমিক: ${highlightText(v.serial, highlightTerms)}</span>
                <span class="vlf-page-badge">পৃষ্ঠা: ${toBengaliDigits(v.pageNum)}</span>
                ${genderBadge}
              </div>
              <div class="vlf-voter-name">⚠️ ${highlightText(v.status || v.name, highlightTerms)}</div>
              <div class="vlf-info-list">
                <div class="vlf-info-line">এই ক্রমিক নম্বরের ভোটারটি তালিকা থেকে ${escapeHtml(v.status)}।</div>
              </div>
            </div>
            <div class="vlf-card-actions">
              <button type="button" class="vlf-act-btn copy" data-action="copy" data-id="${escapeHtml(v.id)}">📋 কপি</button>
              <button type="button" class="vlf-act-btn view" data-action="view" data-id="${escapeHtml(v.id)}">📄 মূল পৃষ্ঠা</button>
              <button type="button" class="vlf-act-btn print" data-action="print" data-id="${escapeHtml(v.id)}">🖨 প্রিন্ট</button>
            </div>
          </article>`;
      }

      return `
        <article class="vlf-voter-card" data-id="${escapeHtml(v.id)}">
          <div>
            <div class="vlf-card-top">
              <span class="vlf-serial-badge">ক্রমিক: ${highlightText(v.serial, highlightTerms)}</span>
              <span class="vlf-page-badge">পৃষ্ঠা: ${toBengaliDigits(v.pageNum)}</span>
              ${genderBadge}
              <button type="button" class="vlf-vno-pill" data-action="copy-vno" data-vno="${escapeHtml(v.voterNo)}" title="ভোটার নং কপি করতে ক্লিক করুন">
                ভোটার নং: ${highlightText(v.voterNo, highlightTerms)}
              </button>
            </div>

            <div class="vlf-voter-name">${highlightText(v.name, highlightTerms)}</div>

            <div class="vlf-info-list">
              <div class="vlf-info-line"><strong>পিতা:</strong> ${highlightText(v.father || '-', highlightTerms)}</div>
              <div class="vlf-info-line"><strong>মাতা:</strong> ${highlightText(v.mother || '-', highlightTerms)}</div>
              <div class="vlf-info-line">
                <strong>জন্ম তারিখ:</strong> ${highlightText(v.dob || '-', highlightTerms)}
                &nbsp;|&nbsp;
                <strong>পেশা:</strong> ${highlightText(v.profession || '-', highlightTerms)}
              </div>
              <div class="vlf-info-line"><strong>ঠিকানা:</strong> ${highlightText(v.address || '-', highlightTerms)}</div>
            </div>
          </div>

          <div class="vlf-card-actions">
            <button type="button" class="vlf-act-btn copy" data-action="copy" data-id="${escapeHtml(v.id)}">📋 কপি</button>
            <button type="button" class="vlf-act-btn view" data-action="view" data-id="${escapeHtml(v.id)}">📄 মূল পৃষ্ঠা</button>
            <button type="button" class="vlf-act-btn print" data-action="print" data-id="${escapeHtml(v.id)}">🖨 প্রিন্ট</button>
          </div>
        </article>`;
    })
    .join('');

  els.resultsGrid.innerHTML = html;
  renderPagination(totalPages);
}

function renderPagination(totalPages) {
  if (totalPages <= 1) {
    els.pagination.innerHTML = '';
    return;
  }

  const curr = state.currentPage;
  const btns = [];

  btns.push(
    `<button type="button" class="vlf-page-btn" data-page="${curr - 1}" ${curr === 1 ? 'disabled' : ''}>« পূর্ববর্তী</button>`
  );

  const windowSize = 2;
  const pages = new Set([1, totalPages]);
  for (let p = Math.max(1, curr - windowSize); p <= Math.min(totalPages, curr + windowSize); p++) {
    pages.add(p);
  }
  const sorted = [...pages].sort((a, b) => a - b);

  let prev = 0;
  for (const p of sorted) {
    if (prev && p - prev > 1) {
      btns.push(`<span style="padding:0 4px;color:#64748b;">…</span>`);
    }
    btns.push(
      `<button type="button" class="vlf-page-btn ${p === curr ? 'active' : ''}" data-page="${p}">${toBengaliDigits(p)}</button>`
    );
    prev = p;
  }

  btns.push(
    `<button type="button" class="vlf-page-btn" data-page="${curr + 1}" ${curr === totalPages ? 'disabled' : ''}>পরবর্তী »</button>`
  );

  els.pagination.innerHTML = btns.join('');
}

function formatVoterText(v) {
  const lines = [
    `ক্রমিক নং: ${v.serial}`,
    `নাম: ${v.name}`,
    v.voterNo ? `ভোটার নং: ${v.voterNo}` : null,
    v.father ? `পিতা: ${v.father}` : null,
    v.mother ? `মাতা: ${v.mother}` : null,
    v.dob ? `জন্ম তারিখ: ${v.dob}` : null,
    v.profession ? `পেশা: ${v.profession}` : null,
    v.address ? `ঠিকানা: ${v.address}` : null,
    v.meta?.voterArea ? `ভোটার এলাকা: ${v.meta.voterArea} (${v.meta.voterAreaCode || ''})` : null,
    `পৃষ্ঠা নং: ${toBengaliDigits(v.pageNum)}`
  ].filter(Boolean);
  return lines.join('\n');
}

async function copyText(text, toastMsg) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(toastMsg);
  } catch {
    showToast('কপি করা যায়নি!', true);
  }
}

async function openOriginalPdfPage(voter) {
  const fileEntry = state.files.find(f => f.fileId === voter.fileId);
  if (!fileEntry || !fileEntry.pdfDoc) {
    showToast('মূল PDF পৃষ্ঠা পাওয়া যায়নি!', true);
    return;
  }

  state.viewer.fileId = voter.fileId;
  state.viewer.pageNum = voter.pageNum;
  state.viewer.scale = 1.35;

  els.pvTitle.textContent = `${fileEntry.fileName} — পৃষ্ঠা ${toBengaliDigits(voter.pageNum)} (ক্রমিক: ${voter.serial})`;
  els.pageViewer.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  await renderViewerPage();
}

async function renderViewerPage() {
  const fileEntry = state.files.find(f => f.fileId === state.viewer.fileId);
  if (!fileEntry) return;

  const page = await fileEntry.pdfDoc.getPage(state.viewer.pageNum);
  const viewport = page.getViewport({ scale: state.viewer.scale });

  const canvas = els.pdfCanvas;
  const ctx = canvas.getContext('2d');
  canvas.width = viewport.width;
  canvas.height = viewport.height;

  els.pvZoomLabel.textContent = `${toBengaliDigits(Math.round(state.viewer.scale * 100))}%`;

  await page.render({ canvasContext: ctx, viewport }).promise;
}

function closePageViewer() {
  els.pageViewer.classList.add('hidden');
  document.body.style.overflow = '';
}

function printVoterSlip(v) {
  const win = window.open('', '_blank', 'width=560,height=640');
  if (!win) {
    showToast('পপ-আপ ব্লক করা আছে! প্রিন্ট করতে পপ-আপ অ্যালাউ করুন।', true);
    return;
  }

  const html = `<!DOCTYPE html>
  <html lang="bn">
  <head>
    <meta charset="UTF-8" />
    <title>ভোটার স্লিপ - ${escapeHtml(v.serial)}</title>
    <style>
      body { font-family: 'Noto Sans Bengali', 'SolaimanLipi', 'Kalpurush', sans-serif; padding: 24px; color: #0f172a; }
      .slip { max-width: 440px; margin: 0 auto; border: 2px solid #0f172a; border-radius: 10px; padding: 18px 20px; }
      .slip-head { text-align: center; border-bottom: 1.5px dashed #475569; padding-bottom: 10px; margin-bottom: 12px; }
      .slip-head h2 { margin: 0 0 4px; font-size: 1.25rem; }
      .slip-head p { margin: 0; font-size: 0.88rem; color: #334155; }
      .row { display: flex; justify-content: space-between; gap: 10px; padding: 5px 0; border-bottom: 1px solid #e2e8f0; font-size: 0.96rem; }
      .row:last-child { border-bottom: none; }
      .label { font-weight: 700; min-width: 110px; }
      .val { text-align: right; flex: 1; }
      @media print { body { padding: 0; } }
    </style>
  </head>
  <body>
    <div class="slip">
      <div class="slip-head">
        <h2>ভোটার তথ্য স্লিপ</h2>
        <p>${escapeHtml(v.meta?.voterArea || '')} ${v.meta?.voterAreaCode ? `(${escapeHtml(v.meta.voterAreaCode)})` : ''} • ${escapeHtml(v.meta?.union || '')}, ${escapeHtml(v.meta?.upazila || '')}, ${escapeHtml(v.meta?.district || '')}</p>
      </div>
      <div class="row"><span class="label">ক্রমিক নং:</span><span class="val">${escapeHtml(v.serial)}</span></div>
      <div class="row"><span class="label">নাম:</span><span class="val"><strong>${escapeHtml(v.name)}</strong></span></div>
      <div class="row"><span class="label">ভোটার নং:</span><span class="val">${escapeHtml(v.voterNo || '-')}</span></div>
      <div class="row"><span class="label">পিতা:</span><span class="val">${escapeHtml(v.father || '-')}</span></div>
      <div class="row"><span class="label">মাতা:</span><span class="val">${escapeHtml(v.mother || '-')}</span></div>
      <div class="row"><span class="label">জন্ম তারিখ:</span><span class="val">${escapeHtml(v.dob || '-')}</span></div>
      <div class="row"><span class="label">পেশা:</span><span class="val">${escapeHtml(v.profession || '-')}</span></div>
      <div class="row"><span class="label">ঠিকানা:</span><span class="val">${escapeHtml(v.address || '-')}</span></div>
      <div class="row"><span class="label">PDF পৃষ্ঠা নং:</span><span class="val">${toBengaliDigits(v.pageNum)}</span></div>
    </div>
    <script>window.onload = () => { window.print(); };</script>
  </body>
  </html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}

function exportCsv() {
  const rows = state.filteredVoters;
  if (!rows.length) {
    showToast('ডাউনলোড করার মতো কোনো তথ্য নেই!', true);
    return;
  }

  const headers = [
    'ক্রমিক নং',
    'নাম',
    'ভোটার নং',
    'লিঙ্গ',
    'পিতা',
    'মাতা',
    'জন্ম তারিখ',
    'পেশা',
    'ঠিকানা',
    'ভোটার এলাকা',
    'পৃষ্ঠা নং',
    'স্ট্যাটাস',
    'ফাইল'
  ];

  const csvEscape = val => `"${String(val || '').replace(/"/g, '""')}"`;

  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map(v =>
      [
        v.serial,
        v.name,
        v.voterNo,
        v.gender,
        v.father,
        v.mother,
        v.dob,
        v.profession,
        v.address,
        v.meta?.voterArea || '',
        toBengaliDigits(v.pageNum),
        v.isMigrated ? v.status : 'সক্রিয়',
        v.fileName
      ]
        .map(csvEscape)
        .join(',')
    )
  ];

  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `voter-list-export-${Date.now()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);

  showToast(`${toBengaliDigits(rows.length)} জন ভোটারের CSV ডাউনলোড হয়েছে!`);
}

function clearAllData() {
  for (const f of state.files) {
    try {
      f.pdfDoc?.destroy();
    } catch {
      // ignore
    }
  }
  state.files = [];
  state.villages = [];
  state.allVoters = [];
  state.filteredVoters = [];
  state.currentPage = 1;
  state.quickFilter = 'all';

  els.mainSearch.value = '';
  els.subSearch.value = '';
  els.fieldFilter.value = 'all';
  els.clearMainBtn.classList.remove('visible');
  els.clearSubBtn.classList.remove('visible');

  els.quickFilters.querySelectorAll('.vlf-pill-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.filter === 'all');
  });

  els.workspace.classList.add('hidden');
  els.dropZone.classList.remove('hidden');
  showToast('সব তথ্য মুছে ফেলা হয়েছে!');
}

/* ===========================
   Ready-to-Use APK JSON Export
   =========================== */

function triggerBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function downloadJsonContent(content, fileName) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  triggerBlobDownload(blob, fileName);
}

function rebuildVillageGroups() {
  const prevById = new Map(state.villages.map(v => [v.id, v]));
  const groups = groupFilesIntoVillages(state.files);
  state.villages = groups.map(g => {
    const prev = prevById.get(g.id);
    if (!prev) return g;
    return {
      ...g,
      folder: prev.folder || g.folder,
      name: prev.name || g.name,
      wardNo: prev.wardNo || g.wardNo,
      pollingCenter: prev.pollingCenter || g.pollingCenter
    };
  });
}

function getApkJsonBundle() {
  return buildApkJsonBundle(state.villages, state.files, {
    includeMigrated: state.includeMigrated,
    pretty: true
  });
}

function renderJsonModal() {
  const bundle = getApkJsonBundle();
  const fileMap = new Map(state.files.map(f => [f.fileId, f]));

  if (!state.villages.length) {
    els.jsonVillageList.innerHTML = `<div class="vlf-empty-box">কোনো ভোটার ডাটা লোড করা হয়নি।</div>`;
    return;
  }

  els.jsonVillageList.innerHTML = state.villages
    .map((cfg, idx) => {
      const built = bundle.villages[idx];
      const filesHtml = (cfg.fileIds || [])
        .map(fid => {
          const f = fileMap.get(fid);
          if (!f) return '';
          const g = f.genderOverride || f.meta.gender || 'পুরুষ';
          return `
            <div class="vlf-jv-file-row">
              <span>📄 <strong>${escapeHtml(f.fileName)}</strong> (${toBengaliDigits(f.voters.length)} জন)</span>
              <select data-jv-gender="${escapeHtml(f.fileId)}">
                <option value="পুরুষ" ${g === 'পুরুষ' ? 'selected' : ''}>পুরুষ (male.json)</option>
                <option value="মহিলা" ${g === 'মহিলা' ? 'selected' : ''}>মহিলা (female.json)</option>
              </select>
            </div>`;
        })
        .join('');

      return `
        <div class="vlf-jv-card" data-jv-idx="${idx}">
          <div class="vlf-jv-head">
            <div class="vlf-jv-title-wrap">
              <div class="vlf-jv-title">🏘 ${escapeHtml(cfg.name)}</div>
              <span class="vlf-jv-slug">villages/${escapeHtml(built.folder)}/</span>
            </div>
            <div class="vlf-jv-counts">
              <span class="vlf-jv-pill male">পুরুষ: ${toBengaliDigits(built.stats.activeMaleCount)}</span>
              <span class="vlf-jv-pill female">মহিলা: ${toBengaliDigits(built.stats.activeFemaleCount)}</span>
              ${built.stats.migratedCount > 0 ? `<span class="vlf-jv-pill migrated">মাইগ্রেট/কর্তন: ${toBengaliDigits(built.stats.migratedCount)}</span>` : ''}
            </div>
          </div>

          <div class="vlf-jv-fields">
            <div class="vlf-jv-field">
              <label>ফোল্ডার নাম (folder)</label>
              <input type="text" data-jv-field="folder" data-idx="${idx}" value="${escapeHtml(cfg.folder)}" placeholder="e.g. hoglabunia" />
            </div>
            <div class="vlf-jv-field">
              <label>গ্রামের নাম (name)</label>
              <input type="text" data-jv-field="name" data-idx="${idx}" value="${escapeHtml(cfg.name)}" placeholder="যেমন: হোগলাবুনিয়া" />
            </div>
            <div class="vlf-jv-field">
              <label>ওয়ার্ড নং (wardNo)</label>
              <input type="text" data-jv-field="wardNo" data-idx="${idx}" value="${escapeHtml(cfg.wardNo)}" placeholder="যেমন: ০৪" />
            </div>
            <div class="vlf-jv-field">
              <label>ভোটকেন্দ্র (pollingCenter)</label>
              <input type="text" data-jv-field="pollingCenter" data-idx="${idx}" value="${escapeHtml(cfg.pollingCenter)}" placeholder="ভোটকেন্দ্রের নাম" />
            </div>
          </div>

          <div class="vlf-jv-files">${filesHtml}</div>

          <div class="vlf-jv-actions">
            <button type="button" class="vlf-mini-btn csv" data-jv-dl="info" data-idx="${idx}">⬇ info.json</button>
            <button type="button" class="vlf-mini-btn add" data-jv-dl="male" data-idx="${idx}">⬇ male.json (${toBengaliDigits(built.stats.maleCount)})</button>
            <button type="button" class="vlf-mini-btn add" data-jv-dl="female" data-idx="${idx}">⬇ female.json (${toBengaliDigits(built.stats.femaleCount)})</button>
            <button type="button" class="vlf-mini-btn preview" data-jv-pv="info" data-idx="${idx}">👁 info</button>
            <button type="button" class="vlf-mini-btn preview" data-jv-pv="male" data-idx="${idx}">👁 male</button>
            <button type="button" class="vlf-mini-btn preview" data-jv-pv="female" data-idx="${idx}">👁 female</button>
          </div>
        </div>`;
    })
    .join('');
}

function openJsonModal() {
  if (!state.files.length) {
    showToast('আগে কমপক্ষে একটি PDF ফাইল আপলোড করুন!', true);
    return;
  }
  rebuildVillageGroups();
  renderJsonModal();
  els.jsonModal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeJsonModal() {
  els.jsonModal.classList.add('hidden');
  if (els.pageViewer.classList.contains('hidden')) {
    document.body.style.overflow = '';
  }
}

function openJsonPreview(title, fileName, content) {
  state.jsonPreview = { fileName, content };
  els.jsonPreviewTitle.textContent = title;
  const maxChars = 120000;
  els.jsonPreviewCode.textContent =
    content.length > maxChars
      ? content.slice(0, maxChars) + '\n\n... (সম্পূর্ণ ফাইল পেতে "ডাউনলোড" বাটনে ক্লিক করুন)'
      : content;
  els.jsonPreviewModal.classList.remove('hidden');
}

function closeJsonPreview() {
  els.jsonPreviewModal.classList.add('hidden');
}

// Event Listeners
els.dropZone.addEventListener('click', () => els.pdfInput.click());
els.dropZone.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    els.pdfInput.click();
  }
});

els.dropZone.addEventListener('dragover', e => {
  e.preventDefault();
  els.dropZone.classList.add('dragover');
});
els.dropZone.addEventListener('dragleave', () => {
  els.dropZone.classList.remove('dragover');
});
els.dropZone.addEventListener('drop', e => {
  e.preventDefault();
  els.dropZone.classList.remove('dragover');
  if (e.dataTransfer?.files?.length) {
    handleFiles(e.dataTransfer.files);
  }
});

els.pdfInput.addEventListener('change', e => {
  if (e.target.files?.length) {
    handleFiles(e.target.files);
  }
});

els.addMoreBtn.addEventListener('click', () => els.pdfInput.click());
els.exportCsvBtn.addEventListener('click', exportCsv);
els.exportJsonBtn.addEventListener('click', openJsonModal);
els.clearAllBtn.addEventListener('click', clearAllData);

els.jsonModalClose.addEventListener('click', closeJsonModal);
els.includeMigratedChk.addEventListener('change', () => {
  state.includeMigrated = els.includeMigratedChk.checked;
  renderJsonModal();
});

els.downloadZipBtn.addEventListener('click', () => {
  const bundle = getApkJsonBundle();
  if (!bundle.villages.length) {
    showToast('ডাউনলোড করার মতো কোনো গ্রাম নেই!', true);
    return;
  }
  triggerBlobDownload(createZipBlob(bundle.files), 'villages-ready-json.zip');
  showToast(`সম্পূর্ণ villages-ready-json.zip ডাউনলোড হয়েছে (${toBengaliDigits(Object.keys(bundle.files).length)} টি JSON ফাইল)!`);
});

els.downloadVillagesIndexBtn.addEventListener('click', () => {
  const bundle = getApkJsonBundle();
  downloadJsonContent(bundle.files['villages/villages.json'], 'villages.json');
  showToast('villages.json ডাউনলোড হয়েছে!');
});

els.previewVillagesIndexBtn.addEventListener('click', () => {
  const bundle = getApkJsonBundle();
  openJsonPreview('villages/villages.json', 'villages.json', bundle.files['villages/villages.json']);
});

els.jsonVillageList.addEventListener('input', e => {
  const input = e.target.closest('[data-jv-field]');
  if (!input) return;
  const idx = Number(input.dataset.idx);
  const field = input.dataset.jvField;
  if (state.villages[idx]) {
    state.villages[idx][field] = input.value;
    if (field === 'folder' || field === 'name') {
      const card = input.closest('.vlf-jv-card');
      const bundle = getApkJsonBundle();
      const built = bundle.villages[idx];
      if (card && built) {
        const slugEl = card.querySelector('.vlf-jv-slug');
        if (slugEl) slugEl.textContent = `villages/${built.folder}/`;
        const titleEl = card.querySelector('.vlf-jv-title');
        if (titleEl) titleEl.textContent = `🏘 ${state.villages[idx].name || built.folder}`;
      }
    }
  }
});

els.jsonVillageList.addEventListener('change', e => {
  const select = e.target.closest('[data-jv-gender]');
  if (!select) return;
  const fileId = select.dataset.jvGender;
  const f = state.files.find(x => x.fileId === fileId);
  if (f) {
    f.genderOverride = select.value;
    for (const v of f.voters) {
      v.gender = select.value;
    }
    renderJsonModal();
    applyFilters();
    showToast(`${f.fileName} → ${select.value} হিসেবে আপডেট হয়েছে!`);
  }
});

els.jsonVillageList.addEventListener('click', e => {
  const dlBtn = e.target.closest('[data-jv-dl]');
  if (dlBtn) {
    const idx = Number(dlBtn.dataset.idx);
    const kind = dlBtn.dataset.jvDl;
    const bundle = getApkJsonBundle();
    const v = bundle.villages[idx];
    if (!v) return;
    const key = `villages/${v.folder}/${kind}.json`;
    downloadJsonContent(bundle.files[key], `${v.folder}-${kind}.json`);
    showToast(`${key} ডাউনলোড হয়েছে!`);
    return;
  }

  const pvBtn = e.target.closest('[data-jv-pv]');
  if (pvBtn) {
    const idx = Number(pvBtn.dataset.idx);
    const kind = pvBtn.dataset.jvPv;
    const bundle = getApkJsonBundle();
    const v = bundle.villages[idx];
    if (!v) return;
    const key = `villages/${v.folder}/${kind}.json`;
    openJsonPreview(key, `${v.folder}-${kind}.json`, bundle.files[key]);
  }
});

els.jsonPreviewCloseBtn.addEventListener('click', closeJsonPreview);
els.jsonPreviewCopyBtn.addEventListener('click', () => {
  copyText(state.jsonPreview.content, 'JSON কপি হয়েছে!');
});
els.jsonPreviewDlBtn.addEventListener('click', () => {
  downloadJsonContent(state.jsonPreview.content, state.jsonPreview.fileName || 'voters.json');
  showToast('JSON ফাইল ডাউনলোড হয়েছে!');
});

els.mainSearch.addEventListener('input', applyFilters);
els.subSearch.addEventListener('input', applyFilters);
els.fieldFilter.addEventListener('change', applyFilters);

els.clearMainBtn.addEventListener('click', () => {
  els.mainSearch.value = '';
  applyFilters();
  els.mainSearch.focus();
});

els.clearSubBtn.addEventListener('click', () => {
  els.subSearch.value = '';
  applyFilters();
  els.subSearch.focus();
});

els.quickFilters.addEventListener('click', e => {
  const btn = e.target.closest('.vlf-pill-btn');
  if (!btn) return;
  state.quickFilter = btn.dataset.filter || 'all';
  els.quickFilters.querySelectorAll('.vlf-pill-btn').forEach(b => {
    b.classList.toggle('active', b === btn);
  });
  applyFilters();
});

els.resultsGrid.addEventListener('click', e => {
  const target = e.target.closest('[data-action]');
  if (!target) return;

  const action = target.dataset.action;
  if (action === 'copy-vno') {
    copyText(target.dataset.vno, 'ভোটার নং কপি হয়েছে!');
    return;
  }

  const voter = state.allVoters.find(v => v.id === target.dataset.id);
  if (!voter) return;

  if (action === 'copy') {
    copyText(formatVoterText(voter), 'ভোটারের তথ্য কপি হয়েছে!');
  } else if (action === 'view') {
    openOriginalPdfPage(voter);
  } else if (action === 'print') {
    printVoterSlip(voter);
  }
});

els.pagination.addEventListener('click', e => {
  const btn = e.target.closest('[data-page]');
  if (!btn || btn.disabled) return;
  const page = Number(btn.dataset.page);
  if (Number.isFinite(page) && page >= 1) {
    state.currentPage = page;
    renderResults();
    els.resultsGrid.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
});

els.pvClose.addEventListener('click', closePageViewer);
els.pvZoomIn.addEventListener('click', () => {
  state.viewer.scale = Math.min(2.8, +(state.viewer.scale + 0.25).toFixed(2));
  renderViewerPage();
});
els.pvZoomOut.addEventListener('click', () => {
  state.viewer.scale = Math.max(0.6, +(state.viewer.scale - 0.25).toFixed(2));
  renderViewerPage();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!els.jsonPreviewModal.classList.contains('hidden')) {
      closeJsonPreview();
    } else if (!els.jsonModal.classList.contains('hidden')) {
      closeJsonModal();
    } else if (!els.pageViewer.classList.contains('hidden')) {
      closePageViewer();
    }
  }
});

// PWA Service Worker & Chrome Install Prompt
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(err => {
      console.warn('Service Worker registration failed:', err);
    });
  });
}

let deferredInstallPrompt = null;
const installWrap = document.getElementById('vlfInstallWrap');
const installBtn = document.getElementById('vlfInstallBtn');

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  installWrap?.classList.remove('hidden');
});

installBtn?.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  const { outcome } = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  installWrap?.classList.add('hidden');
  if (outcome === 'accepted') {
    showToast('অ্যাপটি ইনস্টল হচ্ছে...');
  }
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  installWrap?.classList.add('hidden');
  showToast('অ্যাপটি সফলভাবে ইনস্টল হয়েছে!');
});

