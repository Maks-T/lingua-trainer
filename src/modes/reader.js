import { audio } from '../core/audio.js';
import { escapeHtml, tokenize, normalizeWord, emptyState, ICONS, getUnitVideo } from '../core/utils.js';
import { openVideoModal } from '../core/video.js';

let container = null;
let unit = null;
let isPlayingAll = false;
let popover = null;
let popoverTimer = null;
let activeTab = 'text';

function findWord(raw) {
  const clean = normalizeWord(raw);
  const words = unit?.words || [];
  return (
    words.find((w) => normalizeWord(w.target) === clean) ||
    // «heiße» → «heißen», «kommst» → «kommen»: совпадение по основе
    words.find((w) => {
      const base = normalizeWord(w.target);
      const stem = base.length > 5 ? base.slice(0, base.length - 2) : base;
      return stem.length >= 4 && clean.startsWith(stem);
    }) ||
    null
  );
}

function setActiveRow(index) {
  container?.querySelectorAll('.reader-row').forEach((r, i) => r.classList.toggle('active', i === index));
}

function setPlayAllLabel() {
  const btn = container?.querySelector('#reader-play-all');
  if (btn) btn.innerHTML = isPlayingAll ? `${ICONS.stop} Остановить` : `${ICONS.play} Слушать весь текст`;
}

function stopPlayback() {
  isPlayingAll = false;
  audio.stopSpeech();
  setActiveRow(-1);
  setPlayAllLabel();
}

function playParagraph(index, onComplete = null) {
  const item = unit?.text?.[index];
  if (!item) return;
  setActiveRow(index);
  container?.querySelectorAll('.reader-row')[index]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  audio.playSpeech(
    item.audio,
    null,
    (err) => {
      if (!isPlayingAll && err?.message !== 'stopped') setActiveRow(-1);
      onComplete?.(err);
    },
    item.target,
    unit.lang
  );
}

function playAll(startIndex = 0) {
  isPlayingAll = true;
  setPlayAllLabel();
  const step = (idx) => {
    if (!isPlayingAll || !container) return;
    if (idx >= (unit?.text?.length || 0)) {
      stopPlayback();
      return;
    }
    playParagraph(idx, (err) => {
      if (err?.message === 'stopped') return;
      setTimeout(() => step(idx + 1), 350);
    });
  };
  step(startIndex);
}

function hidePopover() {
  clearTimeout(popoverTimer);
  popover?.remove();
  popover = null;
}

function showPopover(span, word, match) {
  hidePopover();
  popover = document.createElement('div');
  popover.className = 'word-popover';
  popover.innerHTML = match
    ? `<strong>${escapeHtml(match.target)}</strong>${match.transcript ? `${escapeHtml(match.transcript)}<br>` : ''}${escapeHtml(match.ru)}${
        match.definition ? `<br><em style="opacity:.75">${escapeHtml(match.definition)}</em>` : ''
      }`
    : `<strong>${escapeHtml(word)}</strong>нет в словаре урока`;
  document.body.appendChild(popover);
  const rect = span.getBoundingClientRect();
  const pw = popover.offsetWidth;
  const left = Math.min(window.innerWidth - pw - 8, Math.max(8, rect.left + rect.width / 2 - pw / 2));
  const top = rect.top - popover.offsetHeight - 8;
  popover.style.left = `${left}px`;
  popover.style.top = `${top < 8 ? rect.bottom + 8 : top}px`;
  popoverTimer = setTimeout(hidePopover, 2800);
}

function wrapWords(text) {
  return tokenize(text || '')
    .map((tok) => {
      if (tok.type !== 'word') return escapeHtml(tok.text);
      const known = findWord(tok.text) ? ' known' : '';
      return `<span class="clickable-word${known}" data-word="${escapeHtml(tok.text)}">${escapeHtml(tok.text)}</span>`;
    })
    .join('');
}

/** Словарь фраз урока: устойчивые выражения с объяснением, где и как их использовать. */
function renderPhrases(phrases) {
  return phrases
    .map(
      (p, index) => `
    <article class="phrase-card" data-index="${index}" data-search="${escapeHtml(
        [p.target, p.ru, p.definition, p.usage, ...(p.examples || []).map((e) => `${e.target} ${e.ru}`)].join(' ').toLowerCase()
      )}">
      <div class="phrase-head">
        <button type="button" class="reader-play phrase-play" aria-label="Слушать фразу">${ICONS.play}</button>
        <div>
          <div class="phrase-target" lang="${escapeHtml(unit.lang)}">${escapeHtml(p.target)}</div>
          ${p.ru ? `<div class="reader-ru phrase-ru">${escapeHtml(p.ru)}</div>` : ''}
        </div>
      </div>
      ${p.definition ? `<p class="phrase-def" lang="${escapeHtml(unit.lang)}">${escapeHtml(p.definition)}</p>` : ''}
      ${p.usage ? `<div class="phrase-usage"><span class="phrase-label">Когда и как использовать</span>${escapeHtml(p.usage)}</div>` : ''}
      ${
        p.examples?.length
          ? `<ul class="phrase-examples">${p.examples
              .map(
                (ex, i) => `
            <li class="phrase-example" data-example="${i}">
              <button type="button" class="phrase-mini-play" aria-label="Слушать пример">${ICONS.play}</button>
              <div>
                <div lang="${escapeHtml(unit.lang)}">${escapeHtml(ex.target)}</div>
                ${ex.ru ? `<div class="reader-ru">${escapeHtml(ex.ru)}</div>` : ''}
              </div>
            </li>`
              )
              .join('')}</ul>`
          : ''
      }
      ${
        p.quote
          ? `<div class="phrase-quote">
              <span class="phrase-label">В выступлении</span>
              <q lang="${escapeHtml(unit.lang)}">${escapeHtml(p.quote)}</q>
              ${p.ref ? `<button type="button" class="phrase-ref" data-ref="${escapeHtml(p.ref)}">к тексту →</button>` : ''}
            </div>`
          : ''
      }
    </article>`
    )
    .join('');
}

function switchTab(tab) {
  activeTab = tab;
  if (!container) return;
  container.querySelectorAll('[data-reader-tab]').forEach((b) => b.classList.toggle('active', b.dataset.readerTab === tab));
  container.querySelector('#reader-text-pane')?.toggleAttribute('hidden', tab !== 'text');
  container.querySelector('#reader-phrases-pane')?.toggleAttribute('hidden', tab !== 'phrases');
  container.querySelector('#reader-play-all')?.toggleAttribute('hidden', tab !== 'text');
}

function jumpToParagraph(ref) {
  const index = (unit?.text || []).findIndex((t) => t.id === ref);
  if (index === -1) return;
  switchTab('text');
  const row = container?.querySelectorAll('.reader-row')[index];
  if (!row) return;
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  row.classList.remove('flash');
  void row.offsetWidth;
  row.classList.add('flash');
}

export function mountReader(target, unitData) {
  container = target;
  unit = unitData;
  isPlayingAll = false;
  activeTab = 'text';

  const paragraphs = unit?.text || [];
  const phrases = unit?.phrases || [];
  if (!paragraphs.length) {
    container.innerHTML = emptyState('📖', 'В этом уроке нет текста для чтения');
    return;
  }

  container.innerHTML = `
    <div class="exercise">
      <div class="reader-toolbar">
        <h2 class="reader-title">${escapeHtml(unit.title || 'Текст урока')}</h2>
        <div style="display:flex; gap:8px; flex-wrap:wrap">
          ${getUnitVideo(unit) ? '<button type="button" class="btn btn-secondary btn-small" id="reader-video">🎬 Смотреть видео</button>' : ''}
          <button type="button" class="btn btn-secondary btn-small" id="reader-toggle-ru">Скрыть перевод</button>
          <button type="button" class="btn btn-primary btn-small" id="reader-play-all" style="min-width:0"></button>
        </div>
      </div>
      ${
        phrases.length
          ? `<div class="segmented" role="tablist" aria-label="Раздел">
              <button type="button" class="active" data-reader-tab="text">📝 ${escapeHtml(unit.textLabel || 'Текст')}</button>
              <button type="button" data-reader-tab="phrases">📚 Словарь фраз · ${phrases.length}</button>
            </div>`
          : ''
      }
      <div id="reader-body">
      <div id="reader-text-pane">
      <p class="muted">Нажмите на строку, чтобы прослушать её. Нажмите на слово — услышите произношение и увидите перевод (подчёркнуты слова из словаря урока).</p>
      <div class="reader-list" id="reader-list">
        ${paragraphs
          .map(
            (item, index) => `
          <div class="reader-row" data-index="${index}">
            <button type="button" class="reader-play" aria-label="Слушать предложение">${ICONS.play}</button>
            <div class="reader-content">
              <div class="reader-target" lang="${escapeHtml(unit.lang)}">${wrapWords(item.target)}</div>
              ${item.ru ? `<div class="reader-ru">${escapeHtml(item.ru)}</div>` : ''}
            </div>
          </div>`
          )
          .join('')}
      </div>
      </div>
      ${
        phrases.length
          ? `<div id="reader-phrases-pane" hidden>
              <p class="muted">Сложные фразы и выражения из выступления: перевод, значение по-английски, когда и как их использовать, примеры. Нажмите ▶, чтобы прослушать.</p>
              <input type="search" class="input-control phrase-search" id="phrase-search" placeholder="Поиск по фразам…" autocomplete="off">
              <div class="phrase-list">${renderPhrases(phrases)}</div>
              <p class="muted" id="phrase-empty" hidden>Ничего не найдено</p>
            </div>`
          : ''
      }
      </div>
    </div>
  `;
  setPlayAllLabel();

  container.querySelectorAll('.reader-row').forEach((row, index) => {
    row.addEventListener('click', () => {
      if (isPlayingAll) stopPlayback();
      playParagraph(index);
    });
  });

  container.querySelector('#reader-play-all').addEventListener('click', () => {
    if (isPlayingAll) stopPlayback();
    else playAll(0);
  });

  container.querySelector('#reader-video')?.addEventListener('click', () => {
    if (isPlayingAll) stopPlayback();
    openVideoModal(getUnitVideo(unit));
  });

  container.querySelector('#reader-toggle-ru').addEventListener('click', (e) => {
    const hidden = container.querySelector('#reader-body').classList.toggle('hide-ru');
    e.currentTarget.textContent = hidden ? 'Показать перевод' : 'Скрыть перевод';
  });

  container.querySelectorAll('.clickable-word').forEach((span) => {
    span.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isPlayingAll) stopPlayback();
      const word = span.dataset.word;
      const match = findWord(word);
      const exact = match && normalizeWord(match.target) === normalizeWord(word);
      // Озвучиваем именно то слово, на которое нажали (mp3 — только при точном совпадении)
      audio.playSpeech(exact ? match.audio : '', null, null, word, unit.lang);
      showPopover(span, word, match);
    });
  });

  container.querySelectorAll('[data-reader-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (isPlayingAll) stopPlayback();
      switchTab(btn.dataset.readerTab);
    });
  });

  container.querySelectorAll('.phrase-card').forEach((card) => {
    const phrase = phrases[Number(card.dataset.index)];
    const play = (src, text, btn) => {
      if (isPlayingAll) stopPlayback();
      container.querySelectorAll('.phrase-card .playing').forEach((el) => el.classList.remove('playing'));
      btn.classList.add('playing');
      audio.playSpeech(src || '', null, () => btn.classList.remove('playing'), text, unit.lang);
    };
    const headBtn = card.querySelector('.phrase-play');
    headBtn.addEventListener('click', () => play(phrase.audio, phrase.target.replace(/…/g, ''), headBtn));
    card.querySelectorAll('.phrase-example').forEach((li) => {
      const btn = li.querySelector('.phrase-mini-play');
      btn.addEventListener('click', () => play(phrase.examples[Number(li.dataset.example)].audio, phrase.examples[Number(li.dataset.example)].target, btn));
    });
    card.querySelector('.phrase-ref')?.addEventListener('click', (e) => jumpToParagraph(e.currentTarget.dataset.ref));
  });

  container.querySelector('#phrase-search')?.addEventListener('input', (e) => {
    const q = e.currentTarget.value.trim().toLowerCase();
    let shown = 0;
    container.querySelectorAll('.phrase-card').forEach((card) => {
      const ok = !q || card.dataset.search.includes(q);
      card.hidden = !ok;
      if (ok) shown += 1;
    });
    container.querySelector('#phrase-empty').hidden = shown > 0;
  });

  window.addEventListener('scroll', hidePopover, { passive: true });
}

export function destroyReader() {
  stopPlayback();
  hidePopover();
  window.removeEventListener('scroll', hidePopover);
  container = null;
  unit = null;
}
