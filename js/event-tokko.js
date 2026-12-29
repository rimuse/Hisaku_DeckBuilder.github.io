/**
 * event-tokko.js — イベント特効設定（バトルシミュレーション用）
 *
 * イベントごとに「特効カードの一覧」を持ち、カードごとに
 *   種類（特効 / 新特効）・特効%・効果範囲（デッキ全体 / 自身のみ）
 * を設定する。カードのマスターデータは変更しない。
 *
 * 保存先: localStorage キー `hisaku_event_tokko`
 * 保存形式: {
 *   mode: 'event' | 'deck',      … バトルシミュレーションでの特効の計算方法
 *   currentId: string | null,    … 選択中のイベント
 *   events: [{ id, name, cards: [{ cardId, type: 'tokko' | 'new', pct, scope: 'all' | 'self' }] }]
 * }
 *
 * 依存: utils.js / storage.js / modal.js（openConfirm）
 *       deck.js   （deck, getDeckCalcContext, openCardPickerFor）
 *       battle.js （initBattlePage）
 */

/* ----------------------------------------------------------------
   データ（画面に依存しない部分）
---------------------------------------------------------------- */
const EventTokko = (() => {
  const STORAGE_KEY = 'hisaku_event_tokko';
  const TYPES  = { tokko: '特効', new: '新特効' };
  const SCOPES = { all: 'デッキ全体', self: '自身のみ' };

  let _state = _load();

  function _load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (raw && Array.isArray(raw.events)) {
        return {
          mode:      raw.mode === 'event' ? 'event' : 'deck',
          currentId: raw.currentId || null,
          events:    raw.events.map(e => ({
            id:    String(e.id),
            name:  String(e.name || ''),
            cards: (e.cards || []).map(_normalizeCard).filter(c => c.cardId),
          })),
        };
      }
    } catch (e) {
      console.error('[EventTokko] load failed:', e);
    }
    return { mode: 'deck', currentId: null, events: [] };
  }

  function _normalizeCard(c) {
    return {
      cardId: c.cardId,
      type:   c.type  === 'new'  ? 'new'  : 'tokko',
      pct:    Math.max(0, num(c.pct)),
      scope:  c.scope === 'self' ? 'self' : 'all',
    };
  }

  function _persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(_state)); }
    catch (e) { console.error('[EventTokko] persist failed:', e); }
  }

  function _newId() { return 'ev_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  function current() {
    return _state.events.find(e => e.id === _state.currentId) || _state.events[0] || null;
  }

  return {
    TYPES, SCOPES,

    getMode() { return _state.mode; },
    setMode(mode) { _state.mode = mode === 'event' ? 'event' : 'deck'; _persist(); },

    getEvents() { return _state.events; },
    current,
    select(id) { _state.currentId = id; _persist(); },

    create(name) {
      const ev = { id: _newId(), name, cards: [] };
      _state.events.push(ev);
      _state.currentId = ev.id;
      if (_state.events.length === 1) _state.mode = 'event';  /* 初めて作ったらイベント設定を使う */
      _persist();
      return ev;
    },
    copy(name) {
      const src = current();
      if (!src) return null;
      const ev = { id: _newId(), name, cards: src.cards.map(c => ({ ...c })) };
      _state.events.push(ev);
      _state.currentId = ev.id;
      _persist();
      return ev;
    },
    rename(name) { const ev = current(); if (ev) { ev.name = name; _persist(); } },
    remove() {
      const ev = current();
      if (!ev) return;
      _state.events = _state.events.filter(e => e !== ev);
      _state.currentId = _state.events[0]?.id || null;
      _persist();
    },

    /** 選択中のイベントにカードを追加（既にあれば false） */
    addCard(cardId) {
      const ev = current();
      if (!ev || ev.cards.some(c => c.cardId === cardId)) return false;
      ev.cards.push({ cardId, type: 'tokko', pct: 0, scope: 'all' });
      _persist();
      return true;
    },
    updateCard(cardId, patch) {
      const ev = current();
      const i  = ev ? ev.cards.findIndex(c => c.cardId === cardId) : -1;
      if (i < 0) return;
      ev.cards[i] = _normalizeCard({ ...ev.cards[i], ...patch });
      _persist();
    },
    removeCard(cardId) {
      const ev = current();
      if (!ev) return;
      ev.cards = ev.cards.filter(c => c.cardId !== cardId);
      _persist();
    },

    /** 計算用: 選択中イベントの Map<cardId, { type, pct, scope }> */
    toMap() {
      const ev = current();
      return new Map((ev ? ev.cards : []).map(c => [c.cardId, c]));
    },
  };
})();

/**
 * バトルシミュレーション用の計算 context。
 * 「イベント特効設定を使う」ときは、デッキシミュレーションの特効%・チェックの代わりに
 * 選択中イベントの特効カード設定で計算する。
 */
function getBattleCalcContext() {
  const ctx = getDeckCalcContext();
  if (EventTokko.getMode() === 'event') {
    const ev = EventTokko.current();
    ctx.eventTokko     = EventTokko.toMap();
    ctx.eventTokkoName = ev ? ev.name : '';
  }
  return ctx;
}

/** 特効カードの表示用ラベル（例: 「特効 170%・全体」）。特効カードでなければ '' */
function eventTokkoBadge(cardId, eventTokko) {
  const t = eventTokko && eventTokko.get(cardId);
  if (!t) return '';
  const cls = t.type === 'new' ? 'new' : 'tokko';
  return `<span class="tokko-badge ${cls}">${EventTokko.TYPES[t.type]} ${fmt(t.pct)}%・${t.scope === 'all' ? '全体' : '自身'}</span>`;
}

/* ----------------------------------------------------------------
   画面
---------------------------------------------------------------- */
function _eventTokkoChanged() {
  if (typeof initBattlePage === 'function') initBattlePage();
}

function renderEventTokko() {
  const mode = EventTokko.getMode();
  document.querySelectorAll('input[name="tokkoMode"]').forEach(r => { r.checked = r.value === mode; });

  const events = EventTokko.getEvents();
  const cur    = EventTokko.current();
  const sel    = document.getElementById('eventTokkoSelect');
  sel.innerHTML = events.length
    ? events.map(e => `<option value="${esc(e.id)}"${cur && e.id === cur.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('')
    : '<option value="">（イベントがありません）</option>';
  sel.disabled = !events.length;
  ['eventTokkoCopy', 'eventTokkoRename', 'eventTokkoDelete', 'eventTokkoAddCard']
    .forEach(id => { document.getElementById(id).disabled = !cur; });

  const listEl = document.getElementById('eventTokkoCards');
  if (!cur) {
    listEl.innerHTML = '<div class="empty-state">「新規」からイベントを作成してください</div>';
    return;
  }
  if (!cur.cards.length) {
    listEl.innerHTML = '<div class="empty-state">特効カードが登録されていません</div>';
    return;
  }

  const deckIds = new Set(deck.filter(Boolean).map(s => s.card.id));
  const opts = (map, val) => Object.entries(map)
    .map(([k, label]) => `<option value="${k}"${k === val ? ' selected' : ''}>${label}</option>`).join('');

  listEl.innerHTML = `
    <div class="csv-table-wrap">
      <table class="csv-table tokko-table">
        <thead><tr><th>カード名</th><th>種類</th><th>特効%</th><th>効果範囲</th><th></th></tr></thead>
        <tbody>${cur.cards.map(c => {
          const card = Storage.cards.get(c.cardId);
          const name = card
            ? `<div class="alt-card-name">${esc(card.cardName)}${deckIds.has(c.cardId) ? '<span class="in-deck">● デッキ内</span>' : ''}</div>
               <div class="alt-card-sub">${esc(card.charName || '')} / ${esc(card.rarity || '')}</div>`
            : '<div class="alt-card-name muted">（削除されたカード）</div>';
          return `<tr data-card="${esc(c.cardId)}">
            <td>${name}</td>
            <td><select class="tokko-type" aria-label="種類">${opts(EventTokko.TYPES, c.type)}</select></td>
            <td><input type="number" class="tokko-pct" min="0" step="any" value="${c.pct}" aria-label="特効%"> %</td>
            <td><select class="tokko-scope" aria-label="効果範囲">${opts(EventTokko.SCOPES, c.scope)}</select></td>
            <td><button type="button" class="tokko-del" aria-label="削除">&times;</button></td>
          </tr>`;
        }).join('')}
        </tbody>
      </table>
    </div>`;
}

function initEventTokko() {
  renderEventTokko();
}

/* 計算方法の切り替え */
document.querySelectorAll('input[name="tokkoMode"]').forEach(r =>
  r.addEventListener('change', () => { EventTokko.setMode(r.value); _eventTokkoChanged(); }));

/* イベントの選択・作成・複製・名前変更・削除 */
document.getElementById('eventTokkoSelect').addEventListener('change', e => {
  EventTokko.select(e.target.value);
  renderEventTokko();
  _eventTokkoChanged();
});

function _askEventName(defaultName) {
  const name = (prompt('イベント名を入力してください', defaultName) || '').trim();
  return name || null;
}

document.getElementById('eventTokkoNew').addEventListener('click', () => {
  const name = _askEventName('');
  if (!name) return;
  EventTokko.create(name);
  renderEventTokko();
  _eventTokkoChanged();
});
document.getElementById('eventTokkoCopy').addEventListener('click', () => {
  const cur = EventTokko.current();
  const name = cur && _askEventName(cur.name + ' のコピー');
  if (!name) return;
  EventTokko.copy(name);
  renderEventTokko();
  _eventTokkoChanged();
});
document.getElementById('eventTokkoRename').addEventListener('click', () => {
  const cur = EventTokko.current();
  const name = cur && _askEventName(cur.name);
  if (!name) return;
  EventTokko.rename(name);
  renderEventTokko();
});
document.getElementById('eventTokkoDelete').addEventListener('click', () => {
  const cur = EventTokko.current();
  if (!cur) return;
  openConfirm(`イベント「${cur.name}」の特効設定を削除しますか？`, () => {
    EventTokko.remove();
    renderEventTokko();
    _eventTokkoChanged();
  });
});

/* カードの追加（デッキシミュレーションのカード選択画面を使う） */
document.getElementById('eventTokkoAddCard').addEventListener('click', () => {
  openCardPickerFor('特効カードを追加', card => {
    if (!EventTokko.addCard(card.id)) {
      alert(`「${card.cardName}」は既に登録されています`);
      return;
    }
    renderEventTokko();
    _eventTokkoChanged();
    /* 追加したカードの%欄へ移動 */
    const input = document.querySelector(`#eventTokkoCards tr[data-card="${CSS.escape(card.id)}"] .tokko-pct`);
    if (input) { input.focus(); input.select(); }
  });
});

/* 表の中の変更・削除 */
const _tokkoListEl = document.getElementById('eventTokkoCards');
_tokkoListEl.addEventListener('change', e => {
  const tr = e.target.closest('tr[data-card]');
  if (!tr) return;
  const cardId = tr.dataset.card;
  if (e.target.classList.contains('tokko-type'))  EventTokko.updateCard(cardId, { type:  e.target.value });
  if (e.target.classList.contains('tokko-scope')) EventTokko.updateCard(cardId, { scope: e.target.value });
  if (e.target.classList.contains('tokko-pct'))  {
    EventTokko.updateCard(cardId, { pct: e.target.value });
    e.target.value = EventTokko.toMap().get(cardId).pct;
  }
  _eventTokkoChanged();
});
_tokkoListEl.addEventListener('click', e => {
  const btn = e.target.closest('.tokko-del');
  if (!btn) return;
  EventTokko.removeCard(btn.closest('tr[data-card]').dataset.card);
  renderEventTokko();
  _eventTokkoChanged();
});
