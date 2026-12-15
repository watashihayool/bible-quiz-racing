/**
 * game/quizStudio.js — 운영자 전용 퀴즈 세트 편집기 + 세트 선택 UI
 *
 * · 운영자 계정(`src/config/operators.js` — 2026h320@ya.or.kr, 2026h117@ya.or.kr) 로그인 시에만 "퀴즈 만들기" 버튼이 보인다(서버 규칙도 같은 이메일들만 쓰기 허용).
 * · 세트는 Firebase Realtime Database `/quizSets/{setId}` 에 저장되어 다른 기기·재접속에서도 유지된다.
 * · 시작 화면(싱글)과 대기실(방장)에서 같은 세트 목록을 골라 출제 문제 풀을 만든다.
 */
import { room } from '../net/index.js';
import { QUESTIONS } from '../data/quizzes.js';
import {
  normalizeSets,
  normalizeQuestion,
  validateSetForSave,
  parseBulkQuestions,
  BASE_SET_ID,
  BASE_SET_NAME,
  MAX_QUESTIONS_PER_SET,
} from './quizSets.js';

const $ = (id) => document.getElementById(id);

/** 퀴즈 세트 목록을 불러와 게임에 반영한다. 규칙 미게시/오프라인이면 기본 문제만 쓴다. */
export async function loadQuizSets(game) {
  try {
    const raw = await room.loadQuizSets();
    const sets = normalizeSets(raw);
    game.setQuizSets(sets);
    return { ok: true, sets };
  } catch (err) {
    game.setQuizSets([]);
    return { ok: false, sets: [], error: String(err?.message || err) };
  }
}

/**
 * 퀴즈 세트 선택 칩을 그린다.
 * @param {HTMLElement} container
 * @param {{sets:Array, selection:{includeBase:boolean,setIds:string[]}, emptyText?:string}} opts
 * @param {(sel:{includeBase:boolean,setIds:string[]}) => void} onChange
 */
export function renderQuizPicker(container, { sets = [], selection = { includeBase: true, setIds: [] }, emptyText = '저장된 세트가 없습니다' }, onChange) {
  if (!container) return;
  const sel = {
    includeBase: selection.includeBase !== false,
    setIds: Array.isArray(selection.setIds) ? selection.setIds.slice() : [],
  };
  const chip = (id, label, active, disabled = false) =>
    `<button type="button" class="quiz-chip${active ? ' is-active' : ''}" data-set="${id}"${disabled ? ' disabled' : ''}>${active ? '✓ ' : ''}${label}</button>`;

  const parts = [chip(BASE_SET_ID, BASE_SET_NAME, sel.includeBase)];
  for (const set of sets) {
    parts.push(chip(set.id, `${set.name} (${set.questions.length})`, sel.setIds.includes(set.id)));
  }
  if (!sets.length) parts.push(`<span class="quiz-picker-empty">${emptyText}</span>`);
  container.innerHTML = parts.join('');

  container.querySelectorAll('[data-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.set;
      if (id === BASE_SET_ID) {
        sel.includeBase = !sel.includeBase;
        // 기본까지 끄고 세트도 없으면 출제할 문제가 없으니 최소 하나는 남긴다
        if (!sel.includeBase && !sel.setIds.length) sel.includeBase = true;
      } else if (sel.setIds.includes(id)) {
        sel.setIds = sel.setIds.filter((x) => x !== id);
      } else {
        sel.setIds.push(id);
      }
      renderQuizPicker(container, { sets, selection: sel, emptyText }, onChange);
      onChange?.({ ...sel, setIds: sel.setIds.slice() });
    });
  });
}

export class QuizStudio {
  constructor(game, { onChange = () => {} } = {}) {
    this.game = game;
    this.onChange = onChange;
    this.sets = [];
    this.draft = { id: '', name: '', questions: [] };
    this.open = false;
    this._bind();
  }

  get root() { return $('quiz-studio'); }

  _bind() {
    $('btn-studio-close')?.addEventListener('click', () => this.close());
    $('btn-studio-new')?.addEventListener('click', () => this.newSet());
    $('btn-studio-save')?.addEventListener('click', () => this.save());
    $('btn-studio-duplicate')?.addEventListener('click', () => this.duplicate());
    $('btn-studio-delete')?.addEventListener('click', () => this.remove());
    $('btn-studio-add')?.addEventListener('click', () => this.addQuestion());
    $('btn-studio-import-base')?.addEventListener('click', () => this.importBase());
    $('btn-studio-bulk-add')?.addEventListener('click', () => this.bulkAdd());

    const list = $('studio-questions');
    // 입력은 이벤트 위임으로 초안에 반영(타이핑 중 재렌더 없음)
    list?.addEventListener('input', (e) => this._readInputs(e.target));
    list?.addEventListener('change', (e) => this._readInputs(e.target));
    list?.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('[data-act]');
      if (!btn) return;
      const item = btn.closest('[data-idx]');
      const idx = Number(item?.dataset.idx);
      if (!Number.isFinite(idx)) return;
      const act = btn.dataset.act;
      if (act === 'del') this.draft.questions.splice(idx, 1);
      else if (act === 'up' && idx > 0) [this.draft.questions[idx - 1], this.draft.questions[idx]] = [this.draft.questions[idx], this.draft.questions[idx - 1]];
      else if (act === 'down' && idx < this.draft.questions.length - 1) [this.draft.questions[idx + 1], this.draft.questions[idx]] = [this.draft.questions[idx], this.draft.questions[idx + 1]];
      this.renderQuestions();
    });

    $('studio-set-list')?.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('[data-pick]');
      if (!btn) return;
      this.loadSet(btn.dataset.pick);
    });
  }

  async refresh() {
    const res = await loadQuizSets(this.game);
    this.sets = res.sets || [];
    this.renderSetList();
    if (!res.ok) {
      this.setStatus('퀴즈 세트를 불러오지 못했습니다. Firebase 보안 규칙 게시가 필요할 수 있습니다.', true);
    }
    this.onChange(this.sets);
    return res;
  }

  async show() {
    if (!room.isAdmin()) {
      this.game.hud.showToast('퀴즈 세트 편집은 운영자 계정만 가능합니다', 'warn', 2200);
      return;
    }
    this.open = true;
    this.root.hidden = false;
    this.setStatus('불러오는 중…');
    await this.refresh();
    if (!this.draft.questions.length && !this.draft.id) {
      if (this.sets.length) this.loadSet(this.sets[0].id);
      else this.newSet();
    } else {
      this.renderAll();
    }
    this.setStatus('');
  }

  close() {
    this.open = false;
    if (this.root) this.root.hidden = true;
  }

  setStatus(text, isError = false) {
    const el = $('studio-status');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('is-error', !!isError);
  }

  newSet() {
    const nameInput = $('studio-set-name');
    this.draft = { id: '', name: String(nameInput?.value || '').trim(), questions: [] };
    this.addQuestion();
    this.renderAll();
    this.setStatus('새 세트 — 이름을 입력하고 문항을 추가한 뒤 저장하세요.');
  }

  duplicate() {
    this._readAll();
    const base = this.draft.questions.map((q) => ({ ...q, choices: q.choices.slice() }));
    this.draft = {
      id: '',
      name: `${this.draft.name || '퀴즈 세트'} 복사본`,
      questions: base,
    };
    const nameInput = $('studio-set-name');
    if (nameInput) nameInput.value = this.draft.name;
    this.renderAll();
    this.setStatus('복제본입니다. 저장하면 새 세트로 추가됩니다.');
  }

  loadSet(id) {
    const set = this.sets.find((s) => s.id === id);
    if (!set) return;
    this.draft = {
      id: set.id,
      name: set.name,
      questions: set.questions.map((q) => ({ ...q, choices: q.choices.slice() })),
    };
    const nameInput = $('studio-set-name');
    if (nameInput) nameInput.value = set.name;
    this.renderAll();
    this.setStatus(`불러옴 · ${set.name}`);
  }

  addQuestion() {
    this._readAll();
    if (this.draft.questions.length >= MAX_QUESTIONS_PER_SET) {
      this.setStatus(`문항은 ${MAX_QUESTIONS_PER_SET}개까지입니다.`, true);
      return;
    }
    this.draft.questions.push({ q: '', choices: ['', '', '', ''], answer: 0, explanation: '' });
    this.renderQuestions();
  }

  importBase() {
    this._readAll();
    let added = 0;
    for (const q of QUESTIONS) {
      if (this.draft.questions.length >= MAX_QUESTIONS_PER_SET) break;
      const n = normalizeQuestion(q);
      if (!n) continue;
      this.draft.questions.push({ ...n, choices: n.choices.slice() });
      added++;
    }
    this.renderQuestions();
    this.setStatus(`기본 성경 퀴즈 ${added}문항을 가져왔습니다.`);
  }

  bulkAdd() {
    this._readAll();
    const text = $('studio-bulk-text')?.value || '';
    const items = parseBulkQuestions(text);
    if (!items.length) {
      this.setStatus('추가할 문항을 찾지 못했습니다. 형식을 확인해 주세요.', true);
      return;
    }
    for (const item of items) {
      if (this.draft.questions.length >= MAX_QUESTIONS_PER_SET) break;
      this.draft.questions.push(item);
    }
    const ta = $('studio-bulk-text');
    if (ta) ta.value = '';
    this.renderQuestions();
    this.setStatus(`${items.length}문항을 추가했습니다.`);
  }

  _readInputs(target) {
    const item = target?.closest?.('[data-idx]');
    if (!item) return;
    const idx = Number(item.dataset.idx);
    const q = this.draft.questions[idx];
    if (!q) return;
    if (target.classList.contains('q-text')) q.q = target.value;
    else if (target.classList.contains('q-exp')) q.explanation = target.value;
    else if (target.classList.contains('c-text')) {
      const ci = Number(target.dataset.ci);
      if (Number.isFinite(ci)) q.choices[ci] = target.value;
    } else if (target.classList.contains('q-answer')) {
      // 라디오는 "체크된 것"만 정답이다 — 체크되지 않은 라디오까지 읽으면
      // 마지막 보기(4번)가 항상 정답으로 덮어써진다.
      if (target.type === 'radio' && target.checked === false) return;
      const ai = Number(target.value);
      if (Number.isFinite(ai)) q.answer = ai;
    }
  }

  _readAll() {
    const list = $('studio-questions');
    if (list) {
      list.querySelectorAll('[data-idx]').forEach((item) => {
        item.querySelectorAll('input').forEach((inp) => this._readInputs(inp));
      });
    }
    const nameInput = $('studio-set-name');
    if (nameInput) this.draft.name = nameInput.value;
  }

  renderAll() {
    this.renderSetList();
    this.renderQuestions();
    const nameInput = $('studio-set-name');
    if (nameInput && nameInput.value !== this.draft.name) nameInput.value = this.draft.name;
  }

  renderSetList() {
    const list = $('studio-set-list');
    if (!list) return;
    if (!this.sets.length) {
      list.innerHTML = '<p class="studio-empty">저장된 세트가 없습니다.<br>새 세트를 만들어 보세요.</p>';
      return;
    }
    list.innerHTML = this.sets.map((s) => {
      const active = s.id === this.draft.id ? ' is-active' : '';
      return `<button type="button" class="studio-set${active}" data-pick="${s.id}">
        <b>${s.name}</b><span>${s.questions.length}문항</span>
      </button>`;
    }).join('');
  }

  renderQuestions() {
    const list = $('studio-questions');
    if (!list) return;
    const count = $('studio-count');
    if (count) count.textContent = `${this.draft.questions.length}문항`;

    if (!this.draft.questions.length) {
      list.innerHTML = '<p class="studio-empty">문항이 없습니다. “+ 문항 추가”를 눌러 주세요.</p>';
      return;
    }
    list.innerHTML = this.draft.questions.map((q, i) => `
      <div class="studio-q" data-idx="${i}">
        <div class="studio-q-head">
          <b>${i + 1}</b>
          <span class="studio-q-tools">
            <button type="button" data-act="up" title="위로">↑</button>
            <button type="button" data-act="down" title="아래로">↓</button>
            <button type="button" data-act="del" title="삭제">✕</button>
          </span>
        </div>
        <input class="q-text" type="text" placeholder="질문" maxlength="180" value="${escapeAttr(q.q)}" />
        <div class="studio-choices">
          ${q.choices.map((c, ci) => `
            <label class="studio-choice">
              <input class="q-answer" type="radio" name="ans-${i}" value="${ci}" ${q.answer === ci ? 'checked' : ''} />
              <input class="c-text" type="text" data-ci="${ci}" placeholder="보기 ${ci + 1}" maxlength="90" value="${escapeAttr(c)}" />
            </label>`).join('')}
        </div>
        <input class="q-exp" type="text" placeholder="해설·성경구절(선택)" maxlength="240" value="${escapeAttr(q.explanation || '')}" />
      </div>
    `).join('');
  }

  async save() {
    this._readAll();
    const check = validateSetForSave({ name: this.draft.name, questions: this.draft.questions });
    if (!check.ok) {
      this.setStatus(check.message, true);
      return;
    }
    this.setStatus('저장 중…');
    try {
      const id = await room.saveQuizSet({ id: this.draft.id, name: check.name, questions: check.questions });
      this.draft.id = id;
      this.draft.name = check.name;
      this.draft.questions = check.questions.map((q) => ({ ...q, choices: q.choices.slice() }));
      await this.refresh();
      this.loadSet(id);
      this.setStatus(`저장 완료 · ${check.name} (${check.questions.length}문항)`);
      this.game.hud.showToast('퀴즈 세트를 저장했습니다', 'good', 1800);
      this.onChange(this.sets);
    } catch (err) {
      const msg = String(err?.message || err);
      this.setStatus(
        msg.toLowerCase().includes('permission')
          ? '저장 권한이 없습니다. Firebase 보안 규칙에 quizSets 쓰기 규칙을 게시했는지 확인해 주세요.'
          : `저장 실패: ${msg}`,
        true
      );
    }
  }

  async remove() {
    if (!this.draft.id) {
      this.setStatus('저장된 세트를 먼저 선택해 주세요.', true);
      return;
    }
    if (!window.confirm(`"${this.draft.name}" 세트를 삭제할까요?`)) return;
    try {
      await room.deleteQuizSet(this.draft.id);
      this.draft = { id: '', name: '', questions: [] };
      const nameInput = $('studio-set-name');
      if (nameInput) nameInput.value = '';
      await this.refresh();
      if (this.sets.length) this.loadSet(this.sets[0].id);
      else this.renderAll();
      this.setStatus('세트를 삭제했습니다.');
      this.onChange(this.sets);
    } catch (err) {
      this.setStatus(`삭제 실패: ${String(err?.message || err)}`, true);
    }
  }
}

function escapeAttr(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
