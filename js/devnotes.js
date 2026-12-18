// Development notes panel: a place to jot bugs and ideas while testing.
// Self-contained so it can be removed later by deleting this file and its <script> tag in index.html.
(() => {
  'use strict';
  const KEY = 'mixlab_devnotes';
  let notes = [];
  try { notes = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { notes = []; }
  const saveN = () => { try { localStorage.setItem(KEY, JSON.stringify(notes)); } catch (e) {} };
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const css = document.createElement('style');
  css.textContent = `
#dnBtn{position:fixed;right:14px;bottom:14px;z-index:30;border-radius:22px;box-shadow:0 4px 18px rgba(0,0,0,.5)}
#dnPanel{position:fixed;right:14px;top:84px;bottom:70px;width:340px;z-index:29;background:#151922;border:1px solid #303850;border-radius:14px;display:flex;flex-direction:column;box-shadow:0 8px 30px rgba(0,0,0,.55)}
#dnPanel[hidden]{display:none}
#dnPanel header{position:static;display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #262c39;background:none;backdrop-filter:none}
#dnPanel h2{margin:0;flex:1;font-size:16px}
#dnForm{display:grid;gap:8px;padding:10px 12px;border-bottom:1px solid #262c39}
#dnText{width:100%;max-width:none;min-height:70px;resize:vertical;font:15px Inter,sans-serif;color:#e9edf4;background:#0f1219;border:1px solid #303850;border-radius:10px;padding:8px 10px}
#dnForm .row{margin:0}
#dnList{flex:1;overflow:auto;padding:8px 12px;display:grid;gap:8px;align-content:start}
.dn{background:#0f1219;border-radius:10px;padding:8px 10px;display:grid;gap:4px;border-left:4px solid var(--dc)}
.dn.done{opacity:.5}.dn.done .dt{text-decoration:line-through}
.dn .dm{display:flex;gap:6px;align-items:center;font-size:12px;color:#8c95a8}
.dn .dm span{flex:1}
.dn .dt{white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px}
.dn .dnEdit{width:100%;max-width:none;min-height:70px;resize:vertical;font:14px Inter,sans-serif;color:#e9edf4;background:#151a24;border:1px solid #303850;border-radius:8px;padding:6px 8px}
.dn button{min-height:34px;padding:0 8px;font-size:12px}
@media(max-width:700px){#dnPanel{left:8px;right:8px;width:auto;top:auto;bottom:66px;height:62vh}}`;
  document.head.append(css);

  const btn = document.createElement('button');
  btn.id = 'dnBtn'; btn.className = 'sm'; btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'dnPanel');
  const panel = document.createElement('div');
  panel.id = 'dnPanel'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Development notes');
  panel.innerHTML = `<header><h2>Notes</h2><button class="sm" id="dnCopy">Copy all</button><button class="sm" id="dnClose" aria-label="Close notes">✕</button></header>
<div id="dnForm"><label for="dnText" class="hint" style="margin:0">Write a bug or idea. Ctrl+Enter adds it.</label><textarea id="dnText" placeholder="e.g. Top song jumps when I drag fast"></textarea>
<div class="row"><select id="dnType" aria-label="Kind of note" style="width:auto"><option>Bug</option><option>Idea</option><option>Question</option><option>Feedback</option></select><button class="pri sm" id="dnAdd">Add note</button><label class="hint" style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="dnHide" style="width:auto;min-height:0"> Hide done</label></div></div>
<div id="dnList" aria-live="polite"></div>`;
  document.body.append(panel, btn);
  const $ = (s) => panel.querySelector(s);
  const COL = { Bug: '#ff5d5d', Idea: '#38c6ff', Question: '#ffd166', Feedback: '#b388ff' };
  let hideDone = localStorage.getItem(KEY + '_hide') === '1';
  $('#dnHide').checked = hideDone;

  function label() { const open = notes.filter((n) => !n.done).length; btn.textContent = (panel.hidden ? 'Notes' : 'Close notes') + (open ? ` (${open})` : ''); btn.setAttribute('aria-expanded', String(!panel.hidden)); }
  let editing = null;
  function render() {
    const list = notes.filter((n) => !(hideDone && n.done) || n.id === editing);
    $('#dnList').innerHTML = list.length ? list.map((n) => n.id === editing ? `<div class="dn" style="--dc:${COL[n.type] || '#8c95a8'}">
<textarea class="dnEdit" aria-label="Edit note">${esc(n.text)}</textarea>
<div class="dm"><select class="dnEType" aria-label="Kind of note" style="width:auto">${['Bug', 'Idea', 'Question', 'Feedback'].map((t) => `<option ${t === n.type ? 'selected' : ''}>${t}</option>`).join('')}</select><span></span>
<button data-save="${n.id}" class="pri">Save</button><button data-cancel="1">Cancel</button></div></div>` : `<div class="dn ${n.done ? 'done' : ''}" style="--dc:${COL[n.type] || '#8c95a8'}">
<div class="dm"><span>${esc(n.type)} · ${new Date(n.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}${n.edited ? ' · edited' : ''}</span>
<button data-edit="${n.id}">Edit</button><button data-done="${n.id}">${n.done ? 'Undo' : 'Done'}</button><button data-del="${n.id}" aria-label="Delete note">Delete</button></div>
<div class="dt">${esc(n.text)}</div></div>`).join('') : '<p class="hint">No notes yet.</p>';
    const ed = $('#dnList .dnEdit'); if (ed) { ed.focus(); ed.setSelectionRange(ed.value.length, ed.value.length); }
    label();
  }
  function add() {
    const text = $('#dnText').value.trim(); if (!text) return;
    notes.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), t: Date.now(), type: $('#dnType').value, text, done: false });
    saveN(); $('#dnText').value = ''; render(); $('#dnText').focus();
  }
  function toggle(open) { panel.hidden = !(open ?? panel.hidden); label(); if (!panel.hidden) $('#dnText').focus(); }

  btn.onclick = () => toggle();
  $('#dnClose').onclick = () => toggle(false);
  $('#dnAdd').onclick = add;
  $('#dnText').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); } if (e.key === 'Escape') toggle(false); });
  $('#dnHide').onchange = (e) => { hideDone = e.target.checked; localStorage.setItem(KEY + '_hide', hideDone ? '1' : '0'); render(); };
  $('#dnList').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.edit) { editing = b.dataset.edit; render(); return; }
    if (b.dataset.cancel) { editing = null; render(); return; }
    if (b.dataset.save) { saveEdit(); return; }
    if (b.dataset.done) { const n = notes.find((x) => x.id === b.dataset.done); if (n) n.done = !n.done; }
    if (b.dataset.del) { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Sure?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Delete'; }, 2500); return; } notes = notes.filter((x) => x.id !== b.dataset.del); }
    saveN(); render();
  };
  function saveEdit() {
    const n = notes.find((x) => x.id === editing), box = $('#dnList .dnEdit'); if (!n || !box) return;
    const text = box.value.trim(); if (text) { n.text = text; n.type = $('#dnList .dnEType').value; n.edited = Date.now(); }
    editing = null; saveN(); render();
  }
  $('#dnList').addEventListener('keydown', (e) => { if (!e.target.classList.contains('dnEdit')) return; e.stopPropagation();
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveEdit(); } if (e.key === 'Escape') { editing = null; render(); } });
  $('#dnCopy').onclick = async () => {
    const txt = notes.filter((n) => !n.done).reverse().map((n, i) => `${i + 1}. [${n.type}] ${n.text}`).join('\n');
    try { await navigator.clipboard.writeText(txt || 'No open notes.'); $('#dnCopy').textContent = 'Copied'; }
    catch (e) { $('#dnText').value = txt; $('#dnText').select(); $('#dnCopy').textContent = 'Select and copy'; }
    setTimeout(() => { $('#dnCopy').textContent = 'Copy all'; }, 2000);
  };
  render();
})();
