/**
 * event-tokko.js — イベント特効設定（バトルシミュレーション用）
 *
 * イベントごとに特効の設定（ルール）の一覧を持つ。1行のルールは
 *   対象の種類（カード / キャラクター / 作品 / 原作）・対象・レア度・
 *   種類（特効 / 新特効）・特効%・効果範囲（デッキ全体 / 自身のみ）
 * からなる。カードのマスターデータは変更しない。
 *
 * 1枚のカードが複数のルールに当てはまるときは、特効%が大きいルールを1つだけ使う
 * （%が同じなら カード ＞ キャラクター ＞ 作品 ＞ 原作 の細かい方）。
 *
 * 保存先: localStorage キー `hisaku_event_tokko`
 * 保存形式: {
 *   mode: 'event' | 'deck',      … バトルシミュレーションでの特効の計算方法
 *   currentId: string | null,    … 選択中のイベント
 *   events: [{ id, name, rules: [{ id, targetType, value, rarity, type, pct, scope }] }]
 * }
 *   targetType: 'card'（value = カードID）| 'character' | 'work' | 'gensaku'（value = 名前）
 *   rarity: '' = すべて（targetType が card のときは使わない）
 *   ※ 旧形式（events[].cards: [{ cardId, type, pct, scope }]）は読み込み時に card ルールへ変換する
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
  const TYPES   = { tokko: '特効', new: '新特効' };
  const SCOPES  = { all: 'デッキ全体', self: '自身のみ' };
  /** 対象の種類（並び = 優先順。%が同じときは前のものを使う） */
  const TARGETS = { card: 'カード', character: 'キャラクター', work: '作品', gensaku: '原作' };
  /** 名前で指定する対象の種類 → カードの項目 */
  const TARGET_FIELD = { character: 'charName', work: 'workName', gensaku: 'gensaku' };
  const RARITIES = ['SSR', 'SR', 'R', 'N'];
  const SPECIFICITY = Object.fromEntries(Object.keys(TARGETS).map((k, i) => [k, i]));

  let _seq = 0;
  function _newId(prefix) { return prefix + Date.now().toString(36) + (_seq++).toString(36) + Math.random().toString(36).slice(2, 5); }

  function _normalizeRule(r) {
    const targetType = TARGETS[r.targetType] ? r.targetType : 'card';
    return {
      id:         r.id || _newId('r_'),
      targetType,
      value:      String(r.value ?? '').trim(),
      rarity:     targetType !== 'card' && RARITIES.includes(r.rarity) ? r.rarity : '',
      type:       r.type  === 'new'  ? 'new'  : 'tokko',
      pct:        Math.max(0, num(r.pct)),
      scope:      r.scope === 'self' ? 'self' : 'all',
    };
  }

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
            rules: Array.isArray(e.rules)
              ? e.rules.map(_normalizeRule)
              /* 旧形式（カード単位）からの変換 */
              : (e.cards || []).filter(c => c.cardId)
                  .map(c => _normalizeRule({ ...c, targetType: 'card', value: c.cardId })),
          })),
        };
      }
    } catch (e) {
      console.error('[EventTokko] load failed:', e);
    }
    return { mode: 'deck', currentId: null, events: [] };
  }

  let _state = _load();

  function _persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(_state)); }
    catch (e) { console.error('[EventTokko] persist failed:', e); }
  }

  function current() {
    return _state.events.find(e => e.id === _state.currentId) || _state.events[0] || null;
  }

  /** ルールがカードに当てはまるか */
  function matches(rule, card) {
    if (!rule.value) return false;
    if (rule.targetType === 'card') return card.id === rule.value;
    if (rule.rarity && card.rarity !== rule.rarity) return false;
    return card[TARGET_FIELD[rule.targetType]] === rule.value;
  }

  /** 当てはまるルールのうち使うもの（%が大きい → 細かい → 先に登録） */
  function _better(a, b) {
    if (!a) return b;
    if (b.pct !== a.pct) return b.pct > a.pct ? b : a;
    return SPECIFICITY[b.targetType] < SPECIFICITY[a.targetType] ? b : a;
  }

  return {
    TYPES, SCOPES, TARGETS, TARGET_FIELD, RARITIES,
    matches,

    getMode() { return _state.mode; },
    setMode(mode) { _state.mode = mode === 'event' ? 'event' : 'deck'; _persist(); },

    getEvents() { return _state.events; },
    current,
    select(id) { _state.currentId = id; _persist(); },

    create(name) {
      const ev = { id: _newId('ev_'), name, rules: [] };
      _state.events.push(ev);
      _state.currentId = ev.id;
      if (_state.events.length === 1) _state.mode = 'event';  /* 初めて作ったらイベント設定を使う */
      _persist();
      return ev;
    },
    copy(name) {
      const src = current();
      if (!src) return null;
      const ev = { id: _newId('ev_'), name, rules: src.rules.map(r => ({ ...r, id: _newId('r_') })) };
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

    /** 選択中のイベントにルールを追加。カードの重複は追加しない（null を返す） */
    addRule(rule) {
      const ev = current();
      if (!ev) return null;
      const r = _normalizeRule(rule);
      if (r.targetType === 'card' && ev.rules.some(x => x.targetType === 'card' && x.value === r.value)) return null;
      ev.rules.push(r);
      _persist();
      return r;
    },
    updateRule(id, patch) {
      const ev = current();
      const i  = ev ? ev.rules.findIndex(r => r.id === id) : -1;
      if (i < 0) return null;
      ev.rules[i] = _normalizeRule({ ...ev.rules[i], ...patch, id });
      _persist();
      return ev.rules[i];
    },
    removeRule(id) {
      const ev = current();
      if (!ev) return;
      ev.rules = ev.rules.filter(r => r.id !== id);
      _persist();
    },

    /** ルールに当てはまるカード一覧 */
    matchedCards(rule, cards = Storage.cards.getAll()) {
      return cards.filter(c => matches(rule, c));
    },

    /**
     * 計算用: 選択中イベントを全カードに当てはめた Map<cardId, { type, pct, scope, ruleId }>。
     * 複数のルールに当てはまるカードは、使うルール1つだけを持つ。
     */
    toMap(cards = Storage.cards.getAll()) {
      const ev  = current();
      const map = new Map();
      const rules = ev ? ev.rules.filter(r => r.value) : [];
      if (!rules.length) return map;
      cards.forEach(card => {
        let best = null;
        rules.forEach(r => { if (matches(r, card)) best = _better(best, r); });
        if (best) map.set(card.id, { type: best.type, pct: best.pct, scope: best.scope, ruleId: best.id });
      });
      return map;
    },
  };
})();

/**
 * バトルシミュレーション用の計算 context。
 * 「イベント特効設定を使う」ときは、デッキシミュレーションの特効%・チェックの代わりに
 * 選択中イベントの特効設定で計算する。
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
/** 該当カード一覧を開いているルールID */
const _tokkoOpenRules = new Set();
/** 該当カード一覧に表示する上限 */
const TOKKO_MATCH_LIST_LIMIT = 100;

function _eventTokkoChanged() {
  if (typeof initBattlePage === 'function') initBattlePage();
}

function _tokkoOptions(map, val) {
  return Object.entries(map)
    .map(([k, label]) => `<option value="${k}"${k === val ? ' selected' : ''}>${esc(label)}</option>`).join('');
}

function _refreshTokkoSuggestions() {
  Object.entries(EventTokko.TARGET_FIELD).forEach(([type, field]) => {
    const el = document.getElementById('tokkoValues-' + type);
    if (el) el.innerHTML = distinctInGameOrder(field).map(v => `<option value="${esc(v)}">`).join('');
  });
}

function _tokkoTargetCell(rule, deckIds) {
  if (rule.targetType === 'card') {
    const card = Storage.cards.get(rule.value);
    if (!card) return '<span class="tokko-target-type">カード</span><div class="alt-card-name muted">（削除されたカード）</div>';
    return `<span class="tokko-target-type">カード</span>
      <div class="alt-card-name">${esc(card.cardName)}${deckIds.has(card.id) ? '<span class="in-deck">● デッキ内</span>' : ''}</div>
      <div class="alt-card-sub">${esc(card.charName || '')} / ${esc(card.rarity || '')}</div>`;
  }
  const groupTypes = Object.fromEntries(Object.entries(EventTokko.TARGETS).filter(([k]) => k !== 'card'));
  return `<div class="tokko-target-edit">
      <select class="tokko-target-type-sel" aria-label="対象の種類">${_tokkoOptions(groupTypes, rule.targetType)}</select>
      <input type="text" class="tokko-value" value="${esc(rule.value)}" list="tokkoValues-${rule.targetType}"
        placeholder="${esc(EventTokko.TARGETS[rule.targetType])}名" aria-label="対象">
    </div>`;
}

function _tokkoRarityCell(rule) {
  if (rule.targetType === 'card') return '<span class="muted">—</span>';
  const opts = { '': 'すべて', ...Object.fromEntries(EventTokko.RARITIES.map(r => [r, r])) };
  return `<select class="tokko-rarity" aria-label="レア度">${_tokkoOptions(opts, rule.rarity)}</select>`;
}

function _tokkoMatchCell(rule, matched, deckIds) {
  if (rule.targetType === 'card') return '';
  if (!rule.value) return '<span class="muted">—</span>';
  const inDeck = matched.filter(c => deckIds.has(c.id)).length;
  return `<button type="button" class="tokko-match-btn" aria-expanded="${_tokkoOpenRules.has(rule.id)}">${fmt(matched.length)}枚</button>
    ${inDeck ? `<span class="in-deck">● デッキ内 ${inDeck}枚</span>` : ''}`;
}

function _tokkoMatchListRow(rule, matched, map) {
  if (!_tokkoOpenRules.has(rule.id) || rule.targetType === 'card' || !rule.value) return '';
  const shown = matched.slice(0, TOKKO_MATCH_LIST_LIMIT);
  const items = shown.map(c => {
    const used = map.get(c.id);
    /* 他のルールの方が%が大きく、そちらが使われるカード */
    const other = used && used.ruleId !== rule.id
      ? ` <span class="muted">（${EventTokko.TYPES[used.type]} ${fmt(used.pct)}% の設定を使用）</span>` : '';
    return `<li>${esc(c.cardName)} <span class="muted">${esc(c.charName || '')} / ${esc(c.rarity || '')}</span>${other}</li>`;
  }).join('');
  return `<tr class="tokko-match-row"><td colspan="7">
      ${matched.length ? `<ul class="tokko-match-list">${items}</ul>` : '<span class="muted">当てはまるカードがありません</span>'}
      ${matched.length > shown.length ? `<div class="muted">ほか ${fmt(matched.length - shown.length)}枚</div>` : ''}
    </td></tr>`;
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
  ['eventTokkoCopy', 'eventTokkoRename', 'eventTokkoDelete', 'eventTokkoAddCard', 'eventTokkoAddGroup']
    .forEach(id => { document.getElementById(id).disabled = !cur; });

  const listEl = document.getElementById('eventTokkoCards');
  if (!cur) {
    listEl.innerHTML = '<div class="empty-state">「新規」からイベントを作成してください</div>';
    return;
  }
  if (!cur.rules.length) {
    listEl.innerHTML = '<div class="empty-state">特効の設定がありません</div>';
    return;
  }

  _refreshTokkoSuggestions();
  const cards   = Storage.cards.getAll();
  const map     = EventTokko.toMap(cards);
  const deckIds = new Set(deck.filter(Boolean).map(s => s.card.id));

  listEl.innerHTML = `
    <div class="csv-table-wrap">
      <table class="csv-table tokko-table">
        <thead><tr><th>対象</th><th>レア度</th><th>種類</th><th>特効%</th><th>効果範囲</th><th>該当</th><th></th></tr></thead>
        <tbody>${cur.rules.map(rule => {
          const matched = rule.targetType === 'card' ? [] : EventTokko.matchedCards(rule, cards);
          return `<tr data-rule="${esc(rule.id)}">
            <td>${_tokkoTargetCell(rule, deckIds)}</td>
            <td>${_tokkoRarityCell(rule)}</td>
            <td><select class="tokko-type" aria-label="種類">${_tokkoOptions(EventTokko.TYPES, rule.type)}</select></td>
            <td class="tokko-pct-cell"><input type="number" class="tokko-pct" min="0" step="any" value="${rule.pct}" aria-label="特効%"> %</td>
            <td><select class="tokko-scope" aria-label="効果範囲">${_tokkoOptions(EventTokko.SCOPES, rule.scope)}</select></td>
            <td>${_tokkoMatchCell(rule, matched, deckIds)}</td>
            <td><button type="button" class="tokko-del" aria-label="削除">&times;</button></td>
          </tr>${_tokkoMatchListRow(rule, matched, map)}`;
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
  _tokkoOpenRules.clear();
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
  _eventTokkoChanged();
});
document.getElementById('eventTokkoCopy').addEventListener('click', () => {
  const cur = EventTokko.current();
  const name = cur && _askEventName(cur.name + ' のコピー');
  if (!name) return;
  EventTokko.copy(name);
  _eventTokkoChanged();
});
document.getElementById('eventTokkoRename').addEventListener('click', () => {
  const cur = EventTokko.current();
  const name = cur && _askEventName(cur.name);
  if (!name) return;
  EventTokko.rename(name);
  _eventTokkoChanged();
});
document.getElementById('eventTokkoDelete').addEventListener('click', () => {
  const cur = EventTokko.current();
  if (!cur) return;
  openConfirm(`イベント「${cur.name}」の特効設定を削除しますか？`, () => {
    EventTokko.remove();
    _eventTokkoChanged();
  });
});

function _focusTokkoRow(ruleId, selector) {
  const el = document.querySelector(`#eventTokkoCards tr[data-rule="${CSS.escape(ruleId)}"] ${selector}`);
  if (el) { el.focus(); if (el.select) el.select(); }
}

/* カードを追加（デッキシミュレーションのカード選択画面を使う） */
document.getElementById('eventTokkoAddCard').addEventListener('click', () => {
  openCardPickerFor('特効カードを追加', card => {
    const rule = EventTokko.addRule({ targetType: 'card', value: card.id, pct: 0 });
    if (!rule) { alert(`「${card.cardName}」は既に登録されています`); return; }
    _eventTokkoChanged();
    _focusTokkoRow(rule.id, '.tokko-pct');
  });
});

/* キャラクター・作品・原作で追加 */
document.getElementById('eventTokkoAddGroup').addEventListener('click', () => {
  const rule = EventTokko.addRule({ targetType: 'character', value: '', pct: 0 });
  if (!rule) return;
  _eventTokkoChanged();
  _focusTokkoRow(rule.id, '.tokko-value');
});

/* 表の中の変更 */
const _tokkoListEl = document.getElementById('eventTokkoCards');
_tokkoListEl.addEventListener('change', e => {
  const tr = e.target.closest('tr[data-rule]');
  if (!tr) return;
  const id = tr.dataset.rule;
  const t  = e.target;
  let patch = null;
  if (t.classList.contains('tokko-type'))            patch = { type: t.value };
  if (t.classList.contains('tokko-scope'))           patch = { scope: t.value };
  if (t.classList.contains('tokko-pct'))             patch = { pct: t.value };
  if (t.classList.contains('tokko-value'))           patch = { value: t.value };
  if (t.classList.contains('tokko-rarity'))          patch = { rarity: t.value };
  if (t.classList.contains('tokko-target-type-sel')) patch = { targetType: t.value, value: '' };
  if (!patch) return;
  EventTokko.updateRule(id, patch);
  _eventTokkoChanged();
  if (patch.targetType) _focusTokkoRow(id, '.tokko-value');
});

/* 削除・該当カード一覧の開閉 */
_tokkoListEl.addEventListener('click', e => {
  const tr = e.target.closest('tr[data-rule]');
  if (!tr) return;
  const id = tr.dataset.rule;
  if (e.target.closest('.tokko-del')) {
    EventTokko.removeRule(id);
    _tokkoOpenRules.delete(id);
    _eventTokkoChanged();
  } else if (e.target.closest('.tokko-match-btn')) {
    if (_tokkoOpenRules.has(id)) _tokkoOpenRules.delete(id); else _tokkoOpenRules.add(id);
    renderEventTokko();
  }
});
