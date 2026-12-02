'use strict';
/* ========== Constants ========== */
const ENUMS = {
  type: ['feature', 'bug', 'improvement'],
  priority: ['low', 'medium', 'high', 'critical'],
  status: ['backlog', 'todo', 'in_progress', 'review', 'testing', 'done', 'blocked'],
  area: ['frontend', 'backend', 'mobile']
};
const TASK_KEYS = ['title', 'description', 'type', 'priority', 'status', 'assignments', 'dueDate'];
const label = v => v.replace('_', ' ').replace(/^./, c => c.toUpperCase());
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ========== Theme (Light / Dark) ========== */
const Theme = {
  KEY: 'task-manager.theme',
  apply(mode) {
    document.documentElement.dataset.theme = mode;
    const btn = $('theme-toggle');
    if (btn) btn.textContent = mode === 'dark' ? '☀️ Light' : '🌙 Dark';
  },
  init() {
    let saved = null;
    try { saved = localStorage.getItem(this.KEY); } catch {}
    const preferred = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    this.apply(saved === 'dark' || saved === 'light' ? saved : preferred);
  },
  toggle() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    this.apply(next);
    try { localStorage.setItem(this.KEY, next); } catch {}
  }
};

/* ========== Scalicx API ========== */
const SCALICX_CONFIG = {
  baseUrl: 'https://jwk03dvxzdxchaerad8co5i6.72.61.80.46.sslip.io',
  userTypeId: 1,
  userId: 1,
  pageSize: 100
};
const TaskIds = new WeakMap();

const ScalicxAPI = {
  async request(path, { method = 'GET', query = {}, body } = {}) {
    const url = new URL(SCALICX_CONFIG.baseUrl + path);
    Object.entries(query).forEach(([k, v]) => {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    });
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try { res = await fetch(url.toString(), opts); }
    catch { throw new Error('Could not reach Scalicx API.'); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const msg = data && typeof data === 'object' && data.detail
        ? (typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail))
        : `Scalicx API returned ${res.status}.`;
      throw new Error(msg);
    }
    return data;
  },
  async listAll() {
    const out = [];
    let page = 1;
    while (true) {
      const res = await this.request('/scalicx', {
        method: 'POST',
        query: { user_type_id: SCALICX_CONFIG.userTypeId, page_no: page, limit: SCALICX_CONFIG.pageSize },
        body: {}
      });
      const rows = Array.isArray(res && res.data) ? res.data : [];
      for (const item of rows) {
        try {
          const parsed = typeof item.name === 'string' ? JSON.parse(item.name) : item.name;
          if (Validator.task(parsed).length === 0) {
            TaskIds.set(parsed, item.id);
            out.push(parsed);
          }
        } catch { /* ignore non-task entries */ }
      }
      const total = typeof (res && res.len) === 'number' ? res.len : out.length;
      if (rows.length < SCALICX_CONFIG.pageSize || page * SCALICX_CONFIG.pageSize >= total) break;
      page++;
    }
    return out;
  },
  async create(task) {
    const res = await this.request('/scalicx/create_scalicx', {
      method: 'POST',
      query: { user_type_id: SCALICX_CONFIG.userTypeId, user_id: SCALICX_CONFIG.userId },
      body: { name: JSON.stringify(task) }
    });
    if (res && res.scalicx_id != null) TaskIds.set(task, res.scalicx_id);
    return res;
  },
  async update(task, data) {
    const id = TaskIds.get(task);
    if (id == null) throw new Error('Missing Scalicx ID for task.');
    return this.request('/scalicx/update_scalicx', {
      method: 'PUT',
      query: { user_type_id: SCALICX_CONFIG.userTypeId, user_id: SCALICX_CONFIG.userId, scalicx_id: id },
      body: { name: JSON.stringify(data) }
    });
  },
  async remove(task) {
    const id = TaskIds.get(task);
    if (id == null) throw new Error('Missing Scalicx ID for task.');
    return this.request('/scalicx/delete_scalicx', {
      method: 'DELETE',
      query: { user_type_id: SCALICX_CONFIG.userTypeId, user_id: SCALICX_CONFIG.userId },
      body: [id]
    });
  }
};

/* ========== JSON validation ========== */
const Validator = {
  task(t) {
    const e = [];
    if (!t || typeof t !== 'object' || Array.isArray(t)) return ['not an object'];
    const keys = Object.keys(t);
    if (keys.length !== TASK_KEYS.length || !TASK_KEYS.every(k => keys.includes(k))) e.push('fields must be exactly: ' + TASK_KEYS.join(', '));
    if (typeof t.title !== 'string' || !t.title.trim()) e.push('title must be a non-empty string');
    if (typeof t.description !== 'string') e.push('description must be a string');
    for (const k of ['type', 'priority', 'status']) if (!ENUMS[k].includes(t[k])) e.push(`${k} has invalid value "${t[k]}"`);
    if (!Array.isArray(t.assignments)) e.push('assignments must be an array');
    else t.assignments.forEach(a => {
      if (!a || Object.keys(a).sort().join() !== 'area,assignee' || !ENUMS.area.includes(a.area) || typeof a.assignee !== 'string' || !a.assignee.trim()) e.push('invalid assignment');
    });
    if (t.dueDate !== null && !(typeof t.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate) && !isNaN(Date.parse(t.dueDate)))) e.push('dueDate must be YYYY-MM-DD or null');
    return e;
  },
  generated(arr, titles) {
    if (!Array.isArray(arr)) return ['Response is not a JSON array.'];
    if (arr.length !== titles.length) return [`Expected ${titles.length} tasks but received ${arr.length}.`];
    const e = [];
    arr.forEach((t, i) => {
      const errs = Validator.task(t);
      if (!errs.length) {
        if (t.title !== titles[i]) errs.push('title does not match the original title/order');
        if (t.assignments.length) errs.push('assignments must be empty');
        if (t.status !== 'backlog') errs.push('status must be backlog');
        if (t.dueDate !== null) errs.push('dueDate must be null');
      }
      errs.forEach(m => e.push(`Task ${i + 1} ("${titles[i]}"): ${m}`));
    });
    return e;
  }
};

/* ========== Task CRUD ========== */
const Tasks = {
  list: [],
  async load() { this.list = await ScalicxAPI.listAll(); },
  async add(t) { await ScalicxAPI.create(t); this.list.push(t); },
  async addMany(ts) {
    const results = await Promise.allSettled(ts.map(async t => { await ScalicxAPI.create(t); return t; }));
    const created = results.filter(r => r.status === 'fulfilled').map(r => r.value);
    if (created.length) this.list.push(...created);
    const failed = results.filter(r => r.status === 'rejected');
    if (failed.length) throw new Error(`Imported ${created.length} of ${ts.length} tasks; ${failed.length} failed.`);
  },
  async update(t, data) { await ScalicxAPI.update(t, data); Object.assign(t, data); },
  async remove(t) { await ScalicxAPI.remove(t); this.list.splice(this.list.indexOf(t), 1); },
  stats() {
    const c = s => this.list.filter(t => t.status === s).length;
    return { total: this.list.length, backlog: c('backlog'), in_progress: c('in_progress'), done: c('done'), blocked: c('blocked') };
  }
};

/* ========== Filtering & search ========== */
const Filters = {
  state: { q: '', status: '', priority: '', type: '', area: '', dev: '', from: '', to: '' },
  reset() { Object.keys(this.state).forEach(k => this.state[k] = ''); },
  apply(list) {
    const f = this.state, q = f.q.trim().toLowerCase();
    return list.filter(t =>
      (!q || t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)) &&
      (!f.status || t.status === f.status) &&
      (!f.priority || t.priority === f.priority) &&
      (!f.type || t.type === f.type) &&
      (!f.area || t.assignments.some(a => a.area === f.area)) &&
      (!f.dev || t.assignments.some(a => a.assignee === f.dev)) &&
      (!f.from || (t.dueDate && t.dueDate >= f.from)) &&
      (!f.to || (t.dueDate && t.dueDate <= f.to))
    );
  },
  developers() { return [...new Set(Tasks.list.flatMap(t => t.assignments.map(a => a.assignee)))].sort((a, b) => a.localeCompare(b)); }
};

/* ========== Bulk JSON Parser (no AI endpoint required) ========== */
const BulkJSON = {
  parse(raw) {
    let parsed;
    try { parsed = JSON.parse(raw); }
    catch (err) { throw new Error('Invalid JSON: ' + err.message); }
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    if (!arr.length) throw new Error('JSON array is empty.');
    const errs = [];
    arr.forEach((t, i) => {
      Validator.task(t).forEach(m => errs.push(`Task ${i + 1}: ${m}`));
    });
    if (errs.length) {
      throw new Error('JSON failed validation:\n• ' + errs.slice(0, 8).join('\n• ') + (errs.length > 8 ? `\n…and ${errs.length - 8} more` : ''));
    }
    return arr;
  }
};

/* ========== Excel export (isolated: replace Exporter.run with your implementation) ========== */
const Exporter = {
  // PLACEHOLDER: replace the body of run() with the provided export method.
  // `tasks` is the array of task objects to export; `scope` is 'filtered' or 'all'.
  run(tasks, scope) {
    UI.toast(`Export (${scope}): ${tasks.length} tasks. Excel export implementation not yet provided.`, true);
  }
};

/* ========== UI ========== */
const UI = {
  editing: null, pending: [], titles: [], loading: true,
  toast(msg, err) {
    const t = $('toast'); t.textContent = msg; t.className = 'toast' + (err ? ' error' : ''); t.hidden = false;
    clearTimeout(this._t); this._t = setTimeout(() => t.hidden = true, 3500);
  },
  opts(vals, first) { return (first ? `<option value="">${first}</option>` : '') + vals.map(v => `<option value="${v}">${esc(label(String(v)))}</option>`).join(''); },
  badge(kind, v) { return `<span class="badge ${kind}-${v}">${label(v)}</span>`; },
  async init() {
    Theme.init();
    $('theme-toggle').onclick = () => Theme.toggle();

    $('f-status').innerHTML = this.opts(ENUMS.status, 'All statuses');
    $('f-priority').innerHTML = this.opts(ENUMS.priority, 'All priorities');
    $('f-type').innerHTML = this.opts(ENUMS.type, 'All types');
    $('f-area').innerHTML = this.opts(ENUMS.area, 'All areas');
    for (const k of ['type', 'priority', 'status']) document.querySelector(`#task-form [name=${k}]`).innerHTML = this.opts(ENUMS[k]);
    document.querySelector('#task-form [name=priority]').value = 'medium';

    const map = { 'f-search': 'q', 'f-status': 'status', 'f-priority': 'priority', 'f-type': 'type', 'f-area': 'area', 'f-dev': 'dev', 'f-from': 'from', 'f-to': 'to' };
    Object.entries(map).forEach(([id, k]) => $(id).addEventListener('input', e => { Filters.state[k] = e.target.value; this.render(); }));
    $('f-clear').onclick = () => { Filters.reset(); Object.keys(map).forEach(id => $(id).value = ''); this.render(); };

    document.querySelectorAll('.tab').forEach(b => b.onclick = () => {
      document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === b));
      $('view-tasks').hidden = b.dataset.view !== 'tasks'; $('view-ai').hidden = b.dataset.view !== 'ai';
    });

    $('new-task').onclick = () => this.openForm(null);
    $('dlg-cancel').onclick = () => $('task-dialog').close();
    $('add-assign').onclick = () => this.addAssignRow();
    $('task-form').onsubmit = e => this.submitForm(e);
    $('rows').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      const t = Tasks.list[+b.dataset.i];
      if (b.dataset.act === 'edit') this.openForm(t); else this.confirmDelete(t);
    };
    $('export-filtered').onclick = () => Exporter.run(Filters.apply(Tasks.list), 'filtered');
    $('export-all').onclick = () => Exporter.run(Tasks.list, 'all');

    $('ai-example').onclick = () => {
      $('ai-input').value = $('view-ai').querySelector('.example-code').textContent;
      $('ai-input').focus();
    };
    $('ai-generate').onclick = () => this.generate();
    $('ai-import').onclick = () => this.importAll();
    $('ai-discard').onclick = () => this.clearPreview();
    $('ai-rows').addEventListener('input', e => { const el = e.target; if (el.dataset.k) this.pending[+el.dataset.i][el.dataset.k] = el.value; });
    $('ai-rows').addEventListener('click', e => {
      const b = e.target.closest('button[data-rm]'); if (!b) return;
      this.pending.splice(+b.dataset.rm, 1); this.renderPreview();
    });

    this.render();
    try { await Tasks.load(); }
    catch (err) { this.toast(err.message, true); }
    finally { this.loading = false; this.render(); }
  },
  render() {
    const s = Tasks.stats();
    $('stats').innerHTML = [['Total Tasks', s.total], ['Backlog Tasks', s.backlog], ['In Progress Tasks', s.in_progress], ['Completed Tasks', s.done], ['Blocked Tasks', s.blocked]]
      .map(([l, n]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`).join('');
    const cur = Filters.state.dev;
    $('f-dev').innerHTML = '<option value="">All developers</option>' + Filters.developers().map(u => `<option value="${esc(u)}">${esc(u)}</option>`).join('');
    $('f-dev').value = cur;
    const rows = Filters.apply(Tasks.list);
    $('count').textContent = `${rows.length} of ${Tasks.list.length} tasks`;
    $('rows').innerHTML = rows.map(t => {
      const devs = [...new Set(t.assignments.map(a => a.assignee))].join(', ') || '—';
      const areas = [...new Set(t.assignments.map(a => a.area))].map(label).join(', ') || '—';
      return `<tr><td><strong>${esc(t.title)}</strong><div class="desc">${esc(t.description)}</div></td>
        <td>${label(t.type)}</td><td>${this.badge('p', t.priority)}</td><td>${this.badge('s', t.status)}</td>
        <td>${esc(devs)}</td><td>${areas}</td><td>${t.dueDate || '—'}</td>
        <td><button class="btn small" data-act="edit" data-i="${Tasks.list.indexOf(t)}">Edit</button>
        <button class="btn small danger" data-act="del" data-i="${Tasks.list.indexOf(t)}">Delete</button></td></tr>`;
    }).join('');
    const empty = $('empty');
    empty.hidden = rows.length > 0;
    empty.textContent = this.loading
      ? 'Loading tasks from Scalicx…'
      : (Tasks.list.length ? 'No tasks match the current filters.' : 'No tasks yet. Create one or use the AI Bulk Task Generator.');
  },
  addAssignRow(a = { area: 'frontend', assignee: '' }) {
    const d = document.createElement('div'); d.className = 'arow';
    d.innerHTML = `<select>${this.opts(ENUMS.area)}</select><input type="text" placeholder="Assigned to name" required><button type="button" class="btn small">✕</button>`;
    d.children[0].value = a.area; d.children[1].value = a.assignee;
    d.children[2].onclick = () => d.remove();
    $('assign-list').appendChild(d);
  },
  openForm(t) {
    this.editing = t;
    const f = $('task-form'); $('dlg-title').textContent = t ? 'Edit Task' : 'New Task';
    f.title.value = t ? t.title : ''; f.description.value = t ? t.description : '';
    f.type.value = t ? t.type : 'feature'; f.priority.value = t ? t.priority : 'medium'; f.status.value = t ? t.status : 'backlog';
    f.dueDate.value = t && t.dueDate ? t.dueDate : '';
    $('assign-list').innerHTML = ''; (t ? t.assignments : []).forEach(a => this.addAssignRow(a));
    $('task-dialog').showModal();
  },
  async submitForm(e) {
    e.preventDefault();
    const f = e.target;
    const data = {
      title: f.title.value.trim(), description: f.description.value.trim(), type: f.type.value, priority: f.priority.value, status: f.status.value,
      assignments: [...$('assign-list').children].map(r => ({ area: r.children[0].value, assignee: r.children[1].value.trim() })),
      dueDate: f.dueDate.value || null
    };
    const errs = Validator.task(data);
    if (errs.length) return this.toast(errs[0], true);
    const saveBtn = f.querySelector('button[type="submit"]');
    saveBtn.disabled = true;
    try {
      if (this.editing) await Tasks.update(this.editing, data);
      else await Tasks.add(data);
      $('task-dialog').close(); this.render();
      this.toast(this.editing ? 'Task updated' : 'Task created');
    } catch (err) { this.toast(err.message, true); }
    finally { saveBtn.disabled = false; }
  },
  confirmDelete(t) {
    $('confirm-text').textContent = `Delete "${t.title}"? This cannot be undone.`;
    const d = $('confirm-dialog'); d.showModal();
    const yes = $('confirm-yes');
    $('confirm-no').onclick = () => d.close();
    yes.onclick = async () => {
      yes.disabled = true;
      try {
        await Tasks.remove(t);
        d.close(); this.render(); this.toast('Task deleted');
      } catch (err) { this.toast(err.message, true); }
      finally { yes.disabled = false; }
    };
  },
  /* --- Bulk JSON Importer --- */
  generate() {
    const raw = $('ai-input').value.trim();
    $('ai-error').hidden = true;
    if (!raw) return this.showAiError('Paste a JSON array of tasks.');
    try {
      const result = BulkJSON.parse(raw);
      this.pending = result;
      this.renderPreview();
      this.toast(`Parsed ${result.length} task(s). Review before importing.`);
    } catch (err) {
      this.showAiError(err.message);
    }
  },
  showAiError(m) { const b = $('ai-error'); b.textContent = m; b.hidden = false; this.toast('Invalid JSON input', true); },
  renderPreview() {
    const has = this.pending.length > 0;
    $('ai-preview-wrap').hidden = !has; $('ai-import').hidden = !has; $('ai-discard').hidden = !has;
    $('ai-rows').innerHTML = this.pending.map((t, i) => `<tr><td>${i + 1}</td>
      <td><input data-i="${i}" data-k="title" value="${esc(t.title)}"></td>
      <td><textarea data-i="${i}" data-k="description" rows="2">${esc(t.description)}</textarea></td>
      <td><select data-i="${i}" data-k="type">${this.opts(ENUMS.type).replace(`value="${t.type}"`, `value="${t.type}" selected`)}</select></td>
      <td><select data-i="${i}" data-k="priority">${this.opts(ENUMS.priority).replace(`value="${t.priority}"`, `value="${t.priority}" selected`)}</select></td>
      <td><select data-i="${i}" data-k="status">${this.opts(ENUMS.status).replace(`value="${t.status}"`, `value="${t.status}" selected`)}</select></td>
      <td><button class="btn small danger" data-rm="${i}">Remove</button></td></tr>`).join('');
  },
  async importAll() {
    const bad = this.pending.map((t, i) => Validator.task(t).length ? i + 1 : 0).filter(Boolean);
    if (bad.length) return this.toast(`Fix task(s) ${bad.join(', ')} before importing (title cannot be empty).`, true);
    const btn = $('ai-import'); btn.disabled = true;
    const n = this.pending.length;
    try {
      await Tasks.addMany(this.pending.map(t => ({ ...t, title: t.title.trim(), description: t.description.trim() })));
      this.clearPreview(); $('ai-input').value = ''; this.render(); this.toast(`Imported ${n} tasks`);
    } catch (err) {
      this.render(); this.toast(err.message, true);
    } finally { btn.disabled = false; }
  },
  clearPreview() { this.pending = []; this.renderPreview(); }
};

UI.init();
