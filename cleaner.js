'use strict';

const $ = (id) => document.getElementById(id);

const DIGIT = '[0-9\\u0660-\\u0669\\u06F0-\\u06F9]';
const DASHES = '\\-\\u2013\\u2014';
const SENTENCE_END = '.?!:\\u061B\\u060C\\u061F\\u2026/)\\]\\u00BB"\\u201D' + DASHES;
const DIACRITICS = /[\u064B-\u065F\u0670]/g;
const TATWEEL = /\u0640/g;
const HISTORY_LIMIT = 50;

const els = {
  fileDrop: $('fileDrop'),
  fileInput: $('fileInput'),
  fileSummary: $('fileSummary'),
  encoding: $('encoding'),
  fileList: $('fileList'),
  separatorToggle: $('separatorToggle'),
  mergeBtn: $('mergeBtn'),
  editor: $('editor'),
  statChars: $('statChars'),
  statWords: $('statWords'),
  statLines: $('statLines'),
  undoBtn: $('undoBtn'),
  copyBtn: $('copyBtn'),
  clearBtn: $('clearBtn'),
  downloadBtn: $('downloadBtn'),
};

const state = {
  files: [],
  history: [],
  snapshot: '',
  typingTimer: 0,
  nextId: 1,
};

const fmt = (n) => n.toLocaleString('en-US');

/* ---------- Editor state, statistics and history ---------- */

let statsFrame = 0;

function computeStats() {
  const text = els.editor.value;
  const len = text.length;
  let words = 0;
  let lines = len ? 1 : 0;
  let inWord = false;
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) lines++;
    const space = c === 32 || (c >= 9 && c <= 13) || c === 160 || c === 0xfeff || c === 0x2028 || c === 0x2029;
    if (space) inWord = false;
    else if (!inWord) {
      inWord = true;
      words++;
    }
  }
  els.statChars.textContent = fmt(len);
  els.statWords.textContent = fmt(words);
  els.statLines.textContent = fmt(lines);
}

function updateStats() {
  if (statsFrame) return;
  statsFrame = setTimeout(() => {
    statsFrame = 0;
    computeStats();
  }, 120);
}

function updateUndo() {
  els.undoBtn.disabled = !(state.history.length || els.editor.value !== state.snapshot);
}

function pushHistory(value) {
  state.history.push(value);
  if (state.history.length > HISTORY_LIMIT) state.history.shift();
}

function commitTyping() {
  clearTimeout(state.typingTimer);
  if (els.editor.value !== state.snapshot) {
    pushHistory(state.snapshot);
    state.snapshot = els.editor.value;
  }
}

function setEditorText(text) {
  commitTyping();
  if (els.editor.value !== text) pushHistory(els.editor.value);
  els.editor.value = text;
  state.snapshot = text;
  updateStats();
  updateUndo();
}

function undo() {
  commitTyping();
  if (!state.history.length) return;
  const previous = state.history.pop();
  els.editor.value = previous;
  state.snapshot = previous;
  updateStats();
  updateUndo();
  UI.toast(STR.cleaner.undone);
}

function runAction(transform) {
  const text = els.editor.value;
  if (!text.trim()) {
    UI.toast(STR.cleaner.empty, 'error');
    return;
  }
  const result = transform(text);
  if (!result) return;
  setEditorText(result.text);
  UI.toast(result.message);
}

/* ---------- File loading and merging ---------- */

function decode(buffer, encoding) {
  if (encoding === 'auto') {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      return new TextDecoder('windows-1256').decode(buffer);
    }
  }
  return new TextDecoder(encoding).decode(buffer);
}

function stripTxtExt(name) {
  return name.replace(/\.txt$/i, '');
}

function mergeFiles({ silent = false } = {}) {
  if (!state.files.length) {
    if (!silent) UI.toast(STR.cleaner.noFiles, 'error');
    return;
  }

  const encoding = els.encoding.value;
  const withSeparator = els.separatorToggle.checked && state.files.length > 1;

  const parts = state.files.map((file, index) => {
    const text = decode(file.buffer, encoding).replace(/\r\n?/g, '\n');
    return withSeparator ? `=== START OF FILE: ${file.name} (Order: ${index + 1}) ===\n\n${text}` : text;
  });

  setEditorText(parts.join('\n\n').trim());
  if (!silent) UI.toast(STR.cleaner.merged);
}

async function loadFiles(fileList) {
  const files = Array.from(fileList).filter((file) => /\.txt$/i.test(file.name));
  if (!files.length) {
    UI.toast(STR.cleaner.noTxt, 'error');
    return;
  }

  state.files = await Promise.all(
    files.map(async (file) => ({
      id: state.nextId++,
      name: file.name,
      size: file.size,
      buffer: await file.arrayBuffer(),
    }))
  );

  els.fileDrop.classList.add('has-file');
  renderFiles();
  mergeFiles({ silent: true });
  UI.toast(STR.cleaner.loaded(files.length));
}

/* ---------- File list rendering and sorting ---------- */

function renumber() {
  els.fileList.querySelectorAll('.file-item').forEach((item, index) => {
    item.querySelector('.file-no').textContent = String(index + 1);
  });
}

function syncOrderFromDom() {
  const order = Array.from(els.fileList.querySelectorAll('.file-item')).map((item) => Number(item.dataset.id));
  state.files.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  renumber();
}

function moveFile(id, delta) {
  const index = state.files.findIndex((file) => file.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= state.files.length) return;
  const [file] = state.files.splice(index, 1);
  state.files.splice(target, 0, file);
  renderFiles();
  const handle = els.fileList.querySelector(`[data-id="${id}"] .drag-handle`);
  if (handle) handle.focus();
}

function removeFile(id) {
  const file = state.files.find((f) => f.id === id);
  state.files = state.files.filter((f) => f.id !== id);
  if (!state.files.length) {
    els.fileInput.value = '';
    els.fileDrop.classList.remove('has-file');
  }
  renderFiles();
  if (file) UI.toast(STR.cleaner.removed(file.name));
}

function createFileItem(file, index) {
  const li = document.createElement('li');
  li.className = 'file-item';
  li.dataset.id = String(file.id);

  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'drag-handle';
  handle.setAttribute('aria-label', STR.cleaner.handleLabel);
  handle.appendChild(UI.icon('grip'));
  handle.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveFile(file.id, -1);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveFile(file.id, 1);
    }
  });

  const no = document.createElement('span');
  no.className = 'file-no';
  no.textContent = String(index + 1);

  const info = document.createElement('span');
  info.className = 'file-info';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = file.name;
  const size = document.createElement('span');
  size.className = 'size';
  size.textContent = UI.formatBytes(file.size);
  info.append(name, size);

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'file-remove';
  remove.setAttribute('aria-label', STR.cleaner.removeLabel);
  remove.appendChild(UI.icon('x'));
  remove.addEventListener('click', () => removeFile(file.id));

  li.append(handle, no, info, remove);
  return li;
}

function renderFiles() {
  els.fileList.replaceChildren();

  if (!state.files.length) {
    const empty = document.createElement('li');
    empty.className = 'file-empty';
    empty.textContent = STR.cleaner.emptyList;
    els.fileList.appendChild(empty);
    els.fileSummary.textContent = '';
    return;
  }

  state.files.forEach((file, index) => els.fileList.appendChild(createFileItem(file, index)));
  els.fileSummary.textContent = state.files.length > 1 ? String(state.files.length) + ' TXT' : state.files[0].name;
}

function enableSorting() {
  let dragged = null;

  const onMove = (event) => {
    if (!dragged) return;
    const siblings = Array.from(els.fileList.querySelectorAll('.file-item')).filter((item) => item !== dragged);
    const next = siblings.find((item) => {
      const rect = item.getBoundingClientRect();
      return event.clientY < rect.top + rect.height / 2;
    });
    if ((next || null) !== dragged.nextElementSibling) els.fileList.insertBefore(dragged, next || null);
  };

  const finish = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', finish);
    document.removeEventListener('pointercancel', finish);
    if (!dragged) return;
    dragged.classList.remove('is-dragging');
    dragged = null;
    syncOrderFromDom();
  };

  els.fileList.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('.drag-handle');
    if (!handle) return;
    event.preventDefault();
    dragged = handle.closest('.file-item');
    dragged.classList.add('is-dragging');
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', finish);
  });
}

/* ---------- Text actions ---------- */

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildRegex(pattern, { useRegex, ignoreCase, global }) {
  const source = useRegex ? pattern : escapeRegex(pattern);
  const flags = (global ? 'g' : '') + (ignoreCase ? 'i' : '') + 'm';
  try {
    return new RegExp(source, flags);
  } catch {
    UI.toast(STR.cleaner.badRegex, 'error');
    return null;
  }
}

function removePageNumbers() {
  const standalone = $('pnStandalone').checked;
  const trailing = $('pnTrailing').checked;
  const leading = $('pnLeading').checked;

  runAction((text) => {
    let removedLines = 0;
    let edges = 0;
    let lines = text.split('\n');

    if (standalone) {
      const pattern = new RegExp(`^[\\s\\[\\(.${DASHES}]*${DIGIT}+[\\s\\)\\].${DASHES}]*$`);
      lines = lines.filter((line) => {
        if (pattern.test(line)) {
          removedLines += 1;
          return false;
        }
        return true;
      });
    }

    let result = lines.join('\n');

    if (trailing) {
      result = result.replace(new RegExp(`[ \\t]+${DIGIT}+[ \\t]*$`, 'gm'), () => {
        edges += 1;
        return '';
      });
    }

    if (leading) {
      result = result.replace(new RegExp(`^[ \\t]*${DIGIT}+[ \\t]+`, 'gm'), () => {
        edges += 1;
        return '';
      });
    }

    return { text: result, message: STR.cleaner.pageNumbers(removedLines, edges) };
  });
}

function removeSoftLineBreaks() {
  runAction((text) => {
    const joiner = new RegExp(`([^${SENTENCE_END}\\n])[ \\t]*\\n(?=[^\\n])`, 'g');
    const result = text
      .replace(/\r\n?/g, '\n')
      .replace(joiner, '$1 ')
      .replace(/[ \t]{2,}/g, ' ');
    return { text: result, message: STR.cleaner.softBreaks };
  });
}

function normalizeBlankLines() {
  runAction((text) => {
    const result = text.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    return { text: result, message: STR.cleaner.blankLines(Math.abs(text.length - result.length)) };
  });
}

function removeDiacritics() {
  const tashkeel = $('dcTashkeel').checked;
  const tatweel = $('dcTatweel').checked;
  if (!tashkeel && !tatweel) return;

  runAction((text) => {
    let result = text;
    if (tashkeel) result = result.replace(DIACRITICS, '');
    if (tatweel) result = result.replace(TATWEEL, '');
    return { text: result, message: STR.cleaner.diacritics(text.length - result.length) };
  });
}

function deleteMatchingLines() {
  const word = $('deleteWord').value.trim();
  if (!word) {
    UI.toast(STR.cleaner.needWord, 'error');
    return;
  }
  const regex = buildRegex(word, {
    useRegex: $('deleteRegex').checked,
    ignoreCase: $('deleteIgnoreCase').checked,
    global: false,
  });
  if (!regex) return;

  runAction((text) => {
    const lines = text.split('\n');
    const kept = lines.filter((line) => !regex.test(line));
    return { text: kept.join('\n'), message: STR.cleaner.deletedLines(lines.length - kept.length, word) };
  });
}

function replaceAll() {
  const find = $('findText').value;
  if (!find) {
    UI.toast(STR.cleaner.needWord, 'error');
    return;
  }
  const useRegex = $('replaceRegex').checked;
  const regex = buildRegex(find, { useRegex, ignoreCase: $('replaceIgnoreCase').checked, global: true });
  if (!regex) return;
  const replacement = $('replaceText').value;

  runAction((text) => {
    const count = (text.match(regex) || []).length;
    const result = useRegex ? text.replace(regex, replacement) : text.replace(regex, () => replacement);
    return { text: result, message: STR.cleaner.replaced(count) };
  });
}

/* ---------- Clipboard and download ---------- */

async function copyText() {
  const text = els.editor.value;
  if (!text) {
    UI.toast(STR.cleaner.empty, 'error');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    UI.toast(STR.common.copied);
  } catch {
    els.editor.select();
    try {
      document.execCommand('copy');
      UI.toast(STR.common.copied);
    } catch {
      UI.toast(STR.common.copyFailed, 'error');
    }
  }
}

function downloadName() {
  if (!state.files.length) return 'text_CLEANED.txt';
  const base = stripTxtExt(state.files[0].name);
  return state.files.length > 1 ? `${base}_MERGED_CLEANED.txt` : `${base}_CLEANED.txt`;
}

function downloadText() {
  const text = els.editor.value;
  if (!text.trim()) {
    UI.toast(STR.cleaner.nothingToDownload, 'error');
    return;
  }
  const name = downloadName();
  UI.downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), name);
  UI.toast(STR.cleaner.downloaded(name));
}

function clearEditor() {
  if (!els.editor.value) return;
  setEditorText('');
  UI.toast(STR.cleaner.cleared);
}

/* ---------- Wiring ---------- */

UI.setupDropzone(els.fileDrop, els.fileInput, loadFiles);
enableSorting();
renderFiles();

els.mergeBtn.addEventListener('click', () => mergeFiles());
els.encoding.addEventListener('change', () => mergeFiles({ silent: true }));

$('pageNumbersBtn').addEventListener('click', removePageNumbers);
$('softBreaksBtn').addEventListener('click', removeSoftLineBreaks);
$('blankLinesBtn').addEventListener('click', normalizeBlankLines);
$('diacriticsBtn').addEventListener('click', removeDiacritics);
$('deleteBtn').addEventListener('click', deleteMatchingLines);
$('replaceBtn').addEventListener('click', replaceAll);

els.undoBtn.addEventListener('click', undo);
els.copyBtn.addEventListener('click', copyText);
els.clearBtn.addEventListener('click', clearEditor);
els.downloadBtn.addEventListener('click', downloadText);

els.editor.addEventListener('input', () => {
  updateStats();
  updateUndo();
  clearTimeout(state.typingTimer);
  state.typingTimer = setTimeout(() => {
    commitTyping();
    updateUndo();
  }, 700);
});

updateStats();
