#!/usr/bin/env bun
import { existsSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, extname, isAbsolute, resolve } from 'node:path';

// 方案与设计文档的声明式渲染：输入写「讲什么」，版式、样式和标记由这里统一生成。字段说明见 references/plan-modules.md。
const USAGE = 'bun plan.ts render --input <方案.yaml|json> --out <方案.html>';
const TONES = { node: ['new', 'gone', 'end'], step: ['new', 'issue', 'end'], cell: ['pick', 'bad'], mark: ['issue', 'change'], note: ['issue', 'change', 'info'], alert: ['ok', 'no', 'info'], brief: ['info', 'plain', 'warn', 'change', 'issue'] };

type Obj = Record<string, any>;
type Ctx = { problems: string[]; outDir: string; shells: Obj; ids: Set<string>; anchors: { at: string; id: string }[]; seq: number; used: Set<string> };
type Mod = { check: (m: Obj, at: string, c: Ctx) => void; html: (m: Obj, c: Ctx) => string };

const text = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const scalar = (x: unknown): x is string | number => text(x) || typeof x === 'number';
const obj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const list = (x: unknown): any[] => Array.isArray(x) ? x : [];
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
// 行内写法：`等宽`、**加粗**、[[标签]]、[[ok:通过色]]、[[no:问题色]]、[[info:提示色]]；@ 转成实体，避开分享域名的邮箱改写
const inline = (s: unknown) => esc(String(s ?? '').trim()).replace(/@/g, '&#64;')
  .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/\[\[(?:(ok|no|info):)?([^\]]+)\]\]/g, (_, t, x) => `<span class="tag${t ? ` ${t}` : ''}">${x}</span>`).replace(/\n/g, '<br>');
const cls = (...xs: unknown[]) => { const v = xs.filter(text).join(' '); return v ? ` class="${v}"` : ''; };
const isFile = (p: string) => existsSync(p) && statSync(p).isFile();

function need(m: Obj, at: string, c: Ctx, keys: string[]) { for (const k of keys) if (!scalar(m[k])) c.problems.push(`${at}.${k} 必填`); }
function tone(m: Obj, at: string, c: Ctx, kind: keyof typeof TONES, key = 'tone') {
  if (m[key] !== undefined && !TONES[kind].includes(m[key])) c.problems.push(`${at}.${key} 须为 ${TONES[kind].join('/')}`);
}
function items(m: Obj, at: string, c: Ctx, key: string, min = 1, max = Infinity): any[] {
  const xs = m[key];
  if (!Array.isArray(xs) || xs.length < min) { c.problems.push(`${at}.${key} 至少 ${min} 项`); return []; }
  if (xs.length > max) c.problems.push(`${at}.${key} 最多 ${max} 项，更多时拆成几块`);
  return xs;
}
function claim(id: unknown, at: string, c: Ctx) {
  if (!text(id) || !/^[A-Za-z][\w-]*$/.test(id)) { c.problems.push(`${at}.id 须以字母开头，只含字母、数字、连字符和下划线`); return; }
  if (c.ids.has(id)) c.problems.push(`${at}.id 重复: ${id}`); else c.ids.add(id);
}
const jump = (id: unknown, at: string, c: Ctx) => { if (id !== undefined) c.anchors.push({ at, id: String(id) }); };

// —— 页面线框里的部件 ——
const part = (x: unknown) => obj(x) ? x : { text: x };
const go = (x: Obj) => text(x.go) ? ` data-go="${esc(x.go)}"` : '';
// 条目自己的标注：只圈这一个按钮、标签或页签
const mki = (x: Obj) => text(x.mark) ? `mki ${x.mark}` : '';
const pinOf = (x: Obj) => text(x.mark) && scalar(x.pin) ? `<span class="pin">${esc(x.pin)}</span>` : '';
const tab = (x: Obj) => `<span${cls(x.on && 'on', mki(x))}${go(x)}>${pinOf(x)}${inline(x.text)}</span>`;
const button = (x: unknown) => { const b = part(x); return `<span${cls('btn', b.primary && 'primary', b.danger && 'danger', mki(b))}${go(b)}>${pinOf(b)}${inline(b.text)}</span>`; };
const cell = (x: unknown) => { const v = part(x); return `<td${cls(v.tone)}><span${go(v)}>${inline(v.text)}</span></td>`; };
function checkParts(xs: any[], at: string, c: Ctx) {
  for (const [i, x] of xs.entries()) {
    if (obj(x)) { if (!scalar(x.text)) c.problems.push(`${at}[${i}].text 必填`); jump(x.go, `${at}[${i}].go`, c); tone(x, `${at}[${i}]`, c, 'mark', 'mark'); }
    else if (!scalar(x)) c.problems.push(`${at}[${i}] 须为文本或带 text 的对象`);
  }
}
export const WIDGETS: Record<string, Mod> = {
  text: { check: (w, at, c) => need(w, at, c, ['text']), html: w => `<div class="wtext">${inline(w.text)}</div>` },
  toolbar: {
    check: (w, at, c) => { for (const [i, x] of items(w, at, c, 'items').entries()) {
      if (x === 'spacer') continue;
      if (!obj(x) || !['input', 'select', 'button'].some(k => scalar(x[k]))) c.problems.push(`${at}.items[${i}] 须为 spacer，或带 input / select / button 的对象`);
      else jump(x.go, `${at}.items[${i}].go`, c);
    } },
    html: w => `<div class="toolbar">${list(w.items).map(x => x === 'spacer' ? '<span class="grow"></span>'
      : x.input !== undefined ? `<span class="input"${go(x)}>${inline(x.input)}</span>`
      : x.select !== undefined ? `<span class="btn"${go(x)}>${inline(x.select)} ▾</span>` : button({ ...x, text: x.button })).join('')}</div>`,
  },
  chips: {
    check: (w, at, c) => checkParts(items(w, at, c, 'items'), `${at}.items`, c),
    html: w => `<div class="chips">${list(w.items).map(part).map(x => `<span${cls('chip', x.on && 'on', mki(x))}${go(x)}>${pinOf(x)}${inline(x.text)}</span>`).join('')}</div>`,
  },
  tabs: {
    check: (w, at, c) => checkParts(items(w, at, c, 'items'), `${at}.items`, c),
    html: w => `<div class="shell-tabs wtabs">${list(w.items).map(part).map(tab).join('')}</div>`,
  },
  buttons: { check: (w, at, c) => checkParts(items(w, at, c, 'items'), `${at}.items`, c), html: w => `<div class="wbtns">${list(w.items).map(button).join('')}</div>` },
  table: {
    check: (w, at, c) => {
      const cols = items(w, at, c, 'columns');
      for (const [i, r] of items(w, at, c, 'rows').entries()) {
        if (!Array.isArray(r) || r.length !== cols.length) c.problems.push(`${at}.rows[${i}] 须为 ${cols.length} 格，与 columns 一致`);
        else checkParts(r, `${at}.rows[${i}]`, c);
      }
    },
    html: w => `<div class="tablewrap"><table class="wf"><thead><tr>${list(w.columns).map(x => `<th>${inline(x)}</th>`).join('')}</tr></thead><tbody>${list(w.rows).map(r => `<tr>${list(r).map(cell).join('')}</tr>`).join('')}</tbody></table></div>`,
  },
  form: {
    check: (w, at, c) => { for (const [i, f] of items(w, at, c, 'fields').entries()) {
      if (!obj(f) || !text(f.label)) { c.problems.push(`${at}.fields[${i}].label 必填`); continue; }
      if (f.type !== undefined && !['input', 'select', 'textarea', 'switch'].includes(f.type)) c.problems.push(`${at}.fields[${i}].type 须为 input/select/textarea/switch`);
    } },
    html: w => `<div class="wform">${list(w.fields).map(f => {
      const label = `<label>${inline(f.label)}${f.required ? '<i>*</i>' : ''}</label>`;
      const tail = (text(f.error) ? `<div class="hint err">${inline(f.error)}</div>` : '') + (text(f.hint) ? `<div class="hint">${inline(f.hint)}</div>` : '');
      if (f.type === 'switch') return `<div class="wfield"><span${cls('wswitch', f.on && 'on')}></span>${inline(f.label)}${tail}</div>`;
      const shown = scalar(f.value) ? inline(f.value) : inline(f.placeholder ?? '');
      return `<div class="wfield">${label}<span${cls('input', !scalar(f.value) && 'ph', f.type === 'textarea' && 'area', text(f.error) && 'err')}>${shown}${f.type === 'select' ? ' ▾' : ''}</span>${tail}</div>`;
    }).join('')}</div>`,
  },
  list: {
    check: (w, at, c) => { for (const [i, x] of items(w, at, c, 'items').entries()) { if (!obj(x) || !scalar(x.title)) c.problems.push(`${at}.items[${i}].title 必填`); else jump(x.go, `${at}.items[${i}].go`, c); } },
    html: w => `<div class="wlist">${list(w.items).map(x => `<div${go(x)}><div class="main"><b>${inline(x.title)}</b>${scalar(x.desc) ? `<span>${inline(x.desc)}</span>` : ''}</div>${scalar(x.tag) ? inline(x.tag) : ''}${scalar(x.meta) ? `<span class="meta">${inline(x.meta)}</span>` : ''}</div>`).join('')}</div>`,
  },
  kv: {
    check: (w, at, c) => { if (!obj(w.items) || !Object.keys(w.items).length) c.problems.push(`${at}.items 须为「名称: 值」对象`); },
    html: w => `<dl class="wkv">${Object.entries(w.items as Obj).map(([k, v]) => `<dt>${inline(k)}</dt><dd>${inline(v)}</dd>`).join('')}</dl>`,
  },
  alert: { check: (w, at, c) => { need(w, at, c, ['text']); tone(w, at, c, 'alert'); }, html: w => `<div${cls('walert', w.tone)}>${inline(w.text)}</div>` },
  empty: { check: (w, at, c) => need(w, at, c, ['text']), html: w => `<div class="wempty">${inline(w.text)}${scalar(w.action) ? `<div>${button(w.action)}</div>` : ''}</div>` },
  ghost: { check: (w, at, c) => need(w, at, c, ['text']), html: w => `<div class="shell-ghost"${typeof w.height === 'number' ? ` style="min-height:${w.height}px"` : ''}>${inline(w.text)}</div>` },
  cols: {
    check: (w, at, c) => { for (const [i, col] of items(w, at, c, 'cols', 2, 3).entries()) checkWidgets(col, `${at}.cols[${i}]`, c); },
    html: (w, c) => `<div class="wcols" style="grid-template-columns:${text(w.widths) ? esc(w.widths) : `repeat(${list(w.cols).length},minmax(0,1fr))`}">${list(w.cols).map(col => `<div>${widgets(col, c)}</div>`).join('')}</div>`,
  },
};
function checkWidgets(xs: unknown, at: string, c: Ctx) {
  if (!Array.isArray(xs)) { c.problems.push(`${at} 须为部件数组`); return; }
  for (const [i, w] of xs.entries()) {
    const wa = `${at}[${i}]`;
    if (!obj(w) || !(w.type in WIDGETS)) { c.problems.push(`${wa}.type 须为 ${Object.keys(WIDGETS).join('/')}`); continue; }
    tone(w, wa, c, 'mark', 'mark'); jump(w.go, `${wa}.go`, c);
    if (w.pin !== undefined && !scalar(w.pin)) c.problems.push(`${wa}.pin 须为编号`);
    WIDGETS[w.type].check(w, wa, c);
  }
}
function widgets(xs: unknown, c: Ctx) {
  return list(xs).map(w => {
    let html = WIDGETS[w.type].html(w, c);
    if (text(w.go) && w.type !== 'cols') html = html.replace(/^<(\w+)/, `<$1 data-go="${esc(w.go)}"`);
    return text(w.mark) ? `<div class="mk ${w.mark}">${scalar(w.pin) ? `<span class="pin">${esc(w.pin)}</span>` : ''}${html}</div>` : html;
  }).join('');
}

function shellOf(p: Obj, c: Ctx): Obj | undefined { return obj(p.shell) ? p.shell : text(p.shell) ? c.shells[p.shell] : undefined; }
function checkShell(s: unknown, at: string, c: Ctx) {
  if (!obj(s)) { c.problems.push(`${at} 须为外壳对象`); return; }
  need(s, at, c, ['brand']);
  for (const [i, g] of items(s, at, c, 'menu').entries())
    if (!obj(g) || !Array.isArray(g.items) || !g.items.every(scalar)) c.problems.push(`${at}.menu[${i}] 须有 items 文本数组，分组名写 group`);
}
function checkPage(p: unknown, at: string, c: Ctx) {
  if (!obj(p)) { c.problems.push(`${at} 须为页面对象`); return; }
  if (text(p.shell) && !c.shells[p.shell]) c.problems.push(`${at}.shell 未定义: ${p.shell}，在顶层 shells 里声明`);
  else if (obj(p.shell)) checkShell(p.shell, `${at}.shell`, c);
  const shell = shellOf(p, c);
  if (shell && text(p.active) && !list(shell.menu).some(g => list(g?.items).includes(p.active))) c.problems.push(`${at}.active 不在外壳菜单里: ${p.active}`);
  if (p.actions !== undefined) checkParts(list(p.actions), `${at}.actions`, c);
  if (p.tabs !== undefined) checkParts(list(p.tabs), `${at}.tabs`, c);
  if (p.body !== undefined || p.overlay === undefined) checkWidgets(p.body, `${at}.body`, c);
  if (p.overlay !== undefined) {
    const o = p.overlay, oa = `${at}.overlay`;
    if (!obj(o) || !['drawer', 'dialog'].includes(o.kind)) { c.problems.push(`${oa}.kind 须为 drawer/dialog`); return; }
    need(o, oa, c, ['title']); checkWidgets(o.body, `${oa}.body`, c);
    if (o.actions !== undefined) checkParts(list(o.actions), `${oa}.actions`, c);
  }
}
function page(p: Obj, c: Ctx) {
  const bar = `<div class="frame-bar">${scalar(p.app) ? `<span class="app">${inline(p.app)}</span>` : ''}<span class="url">${inline(p.url ?? '')}</span></div>`;
  const shell = shellOf(p, c);
  const side = !shell ? "" : `<aside class="shell-side"><div class="shell-brand">${inline(shell.brand)}${scalar(shell.sub) ? ` <small>${inline(shell.sub)}</small>` : ''}</div>${list(shell.menu).map(g =>
    (scalar(g.group) ? `<div class="shell-group">${inline(g.group)}</div>` : '') + list(g.items).map(x => `<div${cls('shell-item', x === p.active && 'on')}>${inline(x)}</div>`).join('')).join('')}${scalar(shell.user) ? `<div class="shell-foot">${inline(shell.user)}</div>` : ''}</aside>`;
  const head = scalar(p.title) ? `<div class="shell-head"><div class="title"><h4>${inline(p.title)}</h4>${scalar(p.desc) ? `<p>${inline(p.desc)}</p>` : ''}</div>${list(p.actions).map(button).join('')}</div>` : '';
  const tabs = list(p.tabs).length ? `<div class="shell-tabs">${list(p.tabs).map(part).map(tab).join('')}</div>` : '';
  const top = `${scalar(p.crumb) ? `<div class="shell-top">${inline(p.crumb)}</div>` : ''}${head}${tabs}`;
  const o = p.overlay;
  const pane = !o ? '' : `<div class="pane-head"><span>${inline(o.title)}</span><span class="muted">✕</span></div><div class="pane-body">${widgets(o.body, c)}</div>${list(o.actions).length ? `<div class="pane-foot">${list(o.actions).map(button).join('')}</div>` : ''}`;
  // 不带外壳：只画一块区域，弹层画成区域里的一个面板
  if (!shell) return `<div class="frame">${bar}${top}<div class="frame-body">${widgets(p.body, c)}${o ? `<div class="pane-box ${o.kind}">${pane}</div>` : ''}</div></div>`;
  const overlay = !o ? '' : `<div class="shell-mask"></div><div class="shell-${o.kind}">${pane}</div>`;
  return `<div class="frame">${bar}<div class="shell"${typeof p.height === 'number' ? ` style="min-height:${p.height}px"` : ''}>${side}<div class="shell-main">${top}<div class="shell-body">${widgets(p.body, c)}</div></div>${overlay}</div></div>`;
}

// —— 模块 ——
const diffLine = (l: string) => l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '';
export const MODULES: Record<string, Mod> = {
  text: { check: (m, at, c) => need(m, at, c, ['body']), html: m => `<p class="prose">${inline(m.body)}</p>` },
  note: { check: (m, at, c) => { need(m, at, c, ['body']); tone(m, at, c, 'note'); }, html: m => `<div${cls('scene-note', m.tone)}>${inline(m.body)}</div>` },
  facts: {
    check: (m, at, c) => { for (const [i, x] of items(m, at, c, 'items', 1, 6).entries()) if (!obj(x) || !scalar(x.label) || !scalar(x.value)) c.problems.push(`${at}.items[${i}] 须有 label 和 value`); },
    html: m => `<div class="facts">${list(m.items).map(x => `<div class="fact"><div class="l">${inline(x.label)}</div><div class="v">${inline(x.value)}</div>${scalar(x.note) ? `<div class="n">${inline(x.note)}</div>` : ''}</div>`).join('')}</div>`,
  },
  table: {
    check: (m, at, c) => {
      const cols = items(m, at, c, 'columns', 2);
      for (const [i, col] of cols.entries()) if (typeof col !== 'string' && typeof col !== 'number' && !(obj(col) && typeof col.name === 'string')) c.problems.push(`${at}.columns[${i}] 须为文本或带 name 的对象`);
      for (const [i, r] of items(m, at, c, 'rows').entries()) {
        if (!Array.isArray(r) || r.length !== cols.length) { c.problems.push(`${at}.rows[${i}] 须为 ${cols.length} 格，与 columns 一致`); continue; }
        for (const [j, v] of r.entries()) if (obj(v)) { if (!scalar(v.text)) c.problems.push(`${at}.rows[${i}][${j}].text 必填`); tone(v, `${at}.rows[${i}][${j}]`, c, 'cell'); }
      }
    },
    html: m => {
      const cols = list(m.columns).map(x => obj(x) ? x : { name: x });
      const head = cols.map(x => `<th${cls(x.pick && 'pick')}>${inline(x.name)}${scalar(x.sub) ? `<small>${inline(x.sub)}</small>` : ''}</th>`).join('');
      const rows = list(m.rows).map(r => `<tr>${list(r).map((v, j) => { const x = part(v), tag = j === 0 && m.rowHead !== false ? 'th' : 'td'; return `<${tag}${cls(x.tone ?? (cols[j].pick ? 'pick' : ''))}>${inline(x.text)}</${tag}>`; }).join('')}</tr>`).join('');
      return `<table class="sheet"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
    },
  },
  flow: {
    check: (m, at, c) => { for (const [i, s] of items(m, at, c, 'steps', 2, 6).entries()) { if (!obj(s)) { c.problems.push(`${at}.steps[${i}] 须为对象`); continue; } need(s, `${at}.steps[${i}]`, c, ['title']); tone(s, `${at}.steps[${i}]`, c, 'step'); } },
    html: m => `<div class="flow" style="grid-template-columns:repeat(${list(m.steps).length},1fr)">${list(m.steps).map(s => `<div${cls('step', s.tone)}>${scalar(s.who) ? `<div class="who">${inline(s.who)}</div>` : ''}<div class="t">${inline(s.title)}</div>${scalar(s.desc) ? `<div class="d">${inline(s.desc)}</div>` : ''}</div>`).join('')}</div>`,
  },
  sequence: {
    check: (m, at, c) => {
      const actors = items(m, at, c, 'actors', 2, 6);
      for (const [i, s] of items(m, at, c, 'steps').entries()) {
        const sa = `${at}.steps[${i}]`;
        if (!obj(s)) { c.problems.push(`${sa} 须为对象`); continue; }
        if (s.note !== undefined) { if (!actors.includes(s.at)) c.problems.push(`${sa}.at 须为 actors 之一`); continue; }
        need(s, sa, c, ['text']);
        if (!actors.includes(s.from) || !actors.includes(s.to) || s.from === s.to) c.problems.push(`${sa} 的 from、to 须为 actors 里两个不同的参与方`);
        if (s.tone !== undefined && s.tone !== 'new') c.problems.push(`${sa}.tone 只能是 new`);
      }
    },
    html: m => {
      const actors = list(m.actors), at = (x: unknown) => actors.indexOf(x) + 1;
      return `<div class="seq" style="--n:${actors.length}"><div class="seq-row seq-head">${actors.map(a => `<div><b>${inline(a)}</b></div>`).join('')}</div>${list(m.steps).map(s => s.note !== undefined
        ? `<div class="seq-row"><div class="seq-note" style="--a:${at(s.at)}"><span>${inline(s.note)}</span></div></div>`
        : `<div class="seq-row"><div${cls('msg', s.tone, at(s.to) < at(s.from) && 'back')} style="--a:${Math.min(at(s.from), at(s.to))};--b:${Math.max(at(s.from), at(s.to))}"><span>${inline(s.text)}</span><i></i></div></div>`).join('')}</div>`;
    },
  },
  layers: {
    check: (m, at, c) => { for (const [i, l] of items(m, at, c, 'layers').entries()) {
      const la = `${at}.layers[${i}]`;
      if (!obj(l)) { c.problems.push(`${la} 须为对象`); continue; }
      need(l, la, c, ['name']);
      for (const [j, n] of items(l, la, c, 'nodes').entries()) { if (!obj(n)) { c.problems.push(`${la}.nodes[${j}] 须为对象`); continue; } need(n, `${la}.nodes[${j}]`, c, ['title']); tone(n, `${la}.nodes[${j}]`, c, 'node'); jump(n.to, `${la}.nodes[${j}].to`, c); }
    } },
    html: m => `<div class="layers">${list(m.layers).map(l => `<div class="layer"><div class="name">${inline(l.name)}</div><div class="nodes">${list(l.nodes).map(n => {
      const inner = `<b>${inline(n.title)}</b>${scalar(n.desc) ? `<span>${inline(n.desc)}</span>` : ''}`;
      return text(n.to) ? `<a${cls('node', n.tone)} href="#${esc(n.to)}">${inner}</a>` : `<div${cls('node', n.tone)}>${inner}</div>`;
    }).join('')}</div></div>`).join('')}</div>`,
  },
  graph: {
    check: (m, at, c) => {
      const ids = new Set<string>();
      for (const [i, n] of items(m, at, c, 'nodes', 2).entries()) {
        const na = `${at}.nodes[${i}]`;
        if (!obj(n)) { c.problems.push(`${na} 须为对象`); continue; }
        need(n, na, c, ['id', 'title']); tone(n, na, c, 'node');
        if (!Number.isInteger(n.col) || n.col < 1 || n.col > 6) c.problems.push(`${na}.col 须为 1～6 的列号`);
        if (ids.has(String(n.id))) c.problems.push(`${na}.id 重复: ${n.id}`); ids.add(String(n.id));
      }
      for (const [i, e] of items(m, at, c, 'edges').entries()) {
        const ea = `${at}.edges[${i}]`;
        if (!obj(e) || !ids.has(String(e.from)) || !ids.has(String(e.to)) || e.from === e.to) c.problems.push(`${ea} 的 from、to 须为 nodes 里两个不同的 id`);
        else if (e.tone !== undefined && !['new', 'gone'].includes(e.tone)) c.problems.push(`${ea}.tone 须为 new/gone`);
        else if (scalar(e.label) && [...String(e.label)].reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 1 : 0.5), 0) > 8) c.problems.push(`${ea}.label 最多 8 个汉字宽，放不下的细节写进节点的 desc: ${e.label}`);
      }
    },
    html: (m, c) => {
      c.used.add('lines');
      const nodes = list(m.nodes), cols = Math.max(...nodes.map(n => n.col));
      const edges = list(m.edges).map(e => ({ from: String(e.from), to: String(e.to), label: scalar(e.label) ? String(e.label) : '', tone: e.tone ?? '' }));
      return `<div class="graph" data-graph data-edges="${esc(JSON.stringify(edges))}">${Array.from({ length: cols }, (_, k) => `<div class="graph-col">${nodes.filter(n => n.col === k + 1).map(n =>
        `<div${cls('gnode', n.tone)} data-node="${esc(n.id)}" data-col="${n.col}"><b>${inline(n.title)}</b>${scalar(n.desc) ? `<span>${inline(n.desc)}</span>` : ''}</div>`).join('')}</div>`).join('')}</div>`;
    },
  },
  code: {
    check: (m, at, c) => need(m, at, c, ['body']),
    html: m => `${scalar(m.title) ? `<p class="code-title">${inline(m.title)}</p>` : ''}<pre${cls('code', m.terminal && 'term')}>${String(m.body).replace(/\n+$/, '').split('\n').map(l => `<span${cls(m.diff && diffLine(l))}>${esc(l).replace(/@/g, '&#64;') || ' '}</span>`).join('\n')}</pre>`,
  },
  image: {
    check: (m, at, c) => {
      need(m, at, c, ['src', 'caption']);
      if (!text(m.src)) return;
      if (isAbsolute(m.src) || /^[a-z]+:/i.test(m.src)) c.problems.push(`${at}.src 须为相对输出文件的路径: ${m.src}`);
      else if (!isFile(resolve(c.outDir, m.src))) c.problems.push(`${at}.src 不存在: ${m.src}`);
    },
    html: m => { const src = String(m.src).split('/').map(encodeURIComponent).join('/'); return `<figure class="shot"><a href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="${esc(m.caption)}" loading="lazy"></a><figcaption>${inline(m.caption)}</figcaption></figure>`; },
  },
  page: { check: (m, at, c) => checkPage(m, at, c), html: (m, c) => page(m, c) },
  journey: {
    check: (m, at, c) => { for (const [i, s] of items(m, at, c, 'steps', 1, 6).entries()) {
      const sa = `${at}.steps[${i}]`;
      if (!obj(s)) { c.problems.push(`${sa} 须为对象`); continue; }
      claim(s.id, sa, c); need(s, sa, c, ['title', 'caption']); checkPage(s.page, `${sa}.page`, c);
      if (obj(s.page) && !shellOf(s.page, c)) c.problems.push(`${sa}.page 须带 shell：页面全景画整页，含菜单和页头`);
    } },
    html: (m, c) => { c.used.add('lines'); return `<div class="journey-scroll"><div class="journey" data-journey>${list(m.steps).map((s, i) => `<figure id="${esc(s.id)}"><figcaption><span class="step-pin">${i + 1}</span><b>${inline(s.title)}</b>${inline(s.caption)}</figcaption>${page(s.page, c)}</figure>`).join('')}</div></div>`; },
  },
  compare: {
    check: (m, at, c) => {
      for (const k of ['before', 'after']) {
        if (!obj(m[k])) { c.problems.push(`${at}.${k} 必填，写 modules`); continue; }
        if (list(m[k].modules).some(x => ['compare', 'journey'].includes(x?.type))) c.problems.push(`${at}.${k}.modules 里不能再放 compare 或 journey`);
        checkModules(m[k].modules, `${at}.${k}.modules`, c);
      }
      for (const [i, n] of list(m.notes).entries()) { if (!obj(n)) { c.problems.push(`${at}.notes[${i}] 须为对象`); continue; } need(n, `${at}.notes[${i}]`, c, ['text']); tone(n, `${at}.notes[${i}]`, c, 'mark'); }
    },
    html: (m, c) => {
      const side = (k: 'before' | 'after') => `<div><p class="col-label ${k}">${inline(m[k].label ?? (k === 'before' ? '现状' : '改后'))}${scalar(m[k].caption) ? ` <span>${inline(m[k].caption)}</span>` : ''}</p>${modules(m[k].modules, c)}</div>`;
      const notes = list(m.notes).length ? `<div class="notes">${list(m.notes).map(n => `<div${cls('note', n.tone)}><span class="pin">${scalar(n.pin) ? esc(n.pin) : '·'}</span><div>${inline(n.text)}</div></div>`).join('')}</div>` : '';
      return `<div class="compare">${side('before')}${side('after')}</div>${notes}${scalar(m.keep) ? `<div class="scene-note">${inline(m.keep)}</div>` : ''}`;
    },
  },
  phases: {
    check: (m, at, c) => { for (const [i, p] of items(m, at, c, 'phases', 2, 5).entries()) { if (!obj(p)) { c.problems.push(`${at}.phases[${i}] 须为对象`); continue; } need(p, `${at}.phases[${i}]`, c, ['title', 'action', 'verify', 'rollback']); } },
    html: m => `<div${list(m.phases).length > 3 ? ' class="phases rows"' : ` class="phases" style="grid-template-columns:repeat(${list(m.phases).length},minmax(0,1fr))"`}>${list(m.phases).map((p, i) => `<div${cls('phase', p.hard && 'hard')}>${p.hard ? '<span class="flag">难撤回</span>' : ''}${scalar(p.gate) ? `<span class="flag gate">${inline(p.gate)}</span>` : ''}<span class="no">阶段 ${i + 1}${scalar(p.when) ? ` · ${inline(p.when)}` : ''}</span><h3>${inline(p.title)}</h3><dl><dt>动作</dt><dd>${inline(p.action)}</dd><dt>验证</dt><dd>${inline(p.verify)}</dd><dt>回滚</dt><dd>${inline(p.rollback)}</dd></dl></div>`).join('')}</div>`,
  },
  fold: {
    check: (m, at, c) => { need(m, at, c, ['summary']); checkModules(m.modules, `${at}.modules`, c); },
    html: (m, c) => `<details class="fold"><summary>${inline(m.summary)}</summary><div class="fold-body">${modules(m.modules, c)}</div></details>`,
  },
  html: { check: (m, at, c) => need(m, at, c, ['html']), html: m => String(m.html) },
};
function checkModules(xs: unknown, at: string, c: Ctx) {
  if (!Array.isArray(xs) || !xs.length) { c.problems.push(`${at} 至少一个模块`); return; }
  for (const [i, m] of xs.entries()) {
    if (!obj(m) || !(m.type in MODULES)) c.problems.push(`${at}[${i}].type 须为 ${Object.keys(MODULES).join('/')}`);
    else MODULES[m.type].check(m, `${at}[${i}]`, c);
  }
}
const modules = (xs: unknown, c: Ctx) => list(xs).map(m => `<div class="mod">${MODULES[m.type].html(m, c)}</div>`).join('');

function loadShells(v: unknown, baseDir: string, problems: string[]): Obj {
  if (v === undefined) return {};
  let shells: unknown = v;
  if (text(v)) {
    const file = resolve(baseDir, v);
    if (!isFile(file)) { problems.push(`shells 文件不存在: ${v}`); return {}; }
    try { shells = parse(file); } catch (e) { problems.push(`shells 解析失败: ${(e as Error).message}`); return {}; }
  }
  if (!obj(shells)) { problems.push('shells 须为「名称: 外壳」对象，或指向这样一份 YAML/JSON 的路径'); return {}; }
  return shells;
}

const sectionNo = (i: number) => String(i + 1).padStart(2, '0');
const checkItems = (data: Obj) => list(data.checklist).flatMap(g => list(g?.items));

export function validate(data: any, outDir: string, baseDir = outDir): { problems: string[]; ctx: Ctx } {
  const c: Ctx = { problems: [], outDir, shells: {}, ids: new Set(['decisions', 'checklist']), anchors: [], seq: 0, used: new Set() };
  if (!obj(data)) { c.problems.push('输入不是对象'); return { problems: c.problems, ctx: c }; }
  need(data, '顶层', c, ['title', 'summary']);
  c.shells = loadShells(data.shells, baseDir, c.problems);
  for (const [k, s] of Object.entries(c.shells)) checkShell(s, `shells.${k}`, c);
  if (data.brief !== undefined && (!obj(data.brief) || !Object.keys(data.brief).length || Object.keys(data.brief).length > 3)) c.problems.push('brief 须为最多三项的「标签: 文本」对象');
  else for (const [k, v] of Object.entries(data.brief ?? {})) {
    if (obj(v)) { need(v, `brief.${k}`, c, ['text']); tone(v, `brief.${k}`, c, 'brief'); }
    else if (!scalar(v)) c.problems.push(`brief.${k} 须为文本，或带 text 和 tone 的对象`);
  }
  for (const [i, d] of list(data.decisions).entries()) {
    const da = `decisions[${i}]`;
    if (!obj(d)) { c.problems.push(`${da} 须为对象`); continue; }
    need(d, da, c, ['id', 'question']);
    if (!scalar(d.recommend) && !scalar(d.decided)) c.problems.push(`${da} 须有 recommend（推荐）或 decided（已定结果）`);
  }
  const sections = Array.isArray(data.sections) ? data.sections : [];
  if (!sections.length) c.problems.push('sections 至少一节');
  for (const [i, s] of sections.entries()) {
    const sa = `sections[${i}]`;
    if (!obj(s)) { c.problems.push(`${sa} 须为对象`); continue; }
    need(s, sa, c, ['title']);
    if (s.id !== undefined) claim(s.id, sa, c); else c.ids.add(`s${i + 1}`);
    checkModules(s.modules, `${sa}.modules`, c);
  }
  if (data.showcase !== true) {
    const seen = new Set<string>();
    if (!Array.isArray(data.checklist) || !checkItems(data).length) c.problems.push('checklist 必填：按场景或阶段分组列出验收项；对外展示页写 showcase: true 可免');
    for (const [i, g] of list(data.checklist).entries()) {
      if (!obj(g) || !Array.isArray(g.items)) { c.problems.push(`checklist[${i}] 须有 items，分组名写 group`); continue; }
      if (g.section !== undefined && !sections.some((s: any, k: number) => (s?.id ?? `s${k + 1}`) === g.section)) c.problems.push(`checklist[${i}].section 不是任何一节的 id: ${g.section}`);
      for (const [j, it] of g.items.entries()) {
        const ia = `checklist[${i}].items[${j}]`;
        if (!obj(it)) { c.problems.push(`${ia} 须为对象`); continue; }
        need(it, ia, c, ['id', 'action', 'expect', 'verify']);
        if (seen.has(String(it.id))) c.problems.push(`${ia}.id 重复: ${it.id}`); seen.add(String(it.id));
      }
    }
  }
  for (const a of c.anchors) if (!c.ids.has(a.id)) c.problems.push(`${a.at} 指向不存在的 id: ${a.id}`);
  return { problems: c.problems, ctx: c };
}

export function render(data: Obj, c: Ctx): string {
  const sections = list(data.sections), decisions = list(data.decisions), groups = data.showcase === true ? [] : list(data.checklist);
  const open = decisions.some(d => !scalar(d.decided));
  // 分组写 section 时取那一节的编号和标题，节的顺序变了也不会错位
  const groupLabel = (g: Obj) => { const k = sections.findIndex((s, i) => (s.id ?? `s${i + 1}`) === g.section); return scalar(g.group) ? inline(g.group) : k >= 0 ? `${sectionNo(k)} · ${inline(short(sections[k].title))}` : ''; };
  const short = (t: string) => String(t).split(/[：:]/)[0];
  const body = sections.map((s, i) => `<section class="block" id="${esc(s.id ?? `s${i + 1}`)}"><div class="sec-head"><span class="sec-no">${sectionNo(i)}</span><h2>${inline(s.title)}</h2></div>${scalar(s.desc) ? `<p class="sec-desc">${inline(s.desc)}</p>` : ''}${modules(s.modules, c)}</section>`).join('\n');
  const dec = !decisions.length ? '' : `<section class="block" id="decisions"><div class="sec-head"><span class="sec-no">D</span><h2>${open ? '待拍板' : '已定'}</h2></div><div class="decisions">${decisions.map(d => `<div class="decision"><span class="id">${esc(d.id)}</span><div><b>${inline(d.question)}</b><br>${scalar(d.decided) ? `<span class="rec done">已定：${inline(d.decided)}</span>` : `<span class="rec">推荐：${inline(d.recommend)}</span>`}${scalar(d.why) ? ` <span class="why">${inline(d.why)}</span>` : ''}${scalar(d.cost) ? `<span class="cost">${inline(d.cost)}</span>` : ''}${scalar(d.alt) ? `<span class="cost alt">${inline(d.alt)}</span>` : ''}</div></div>`).join('')}</div></section>`;
  const check = !groups.length ? '' : `<section class="block" id="checklist"><div class="sec-head"><span class="sec-no">✓</span><h2>验收清单</h2></div><table class="checklist"><thead><tr><th>编号</th><th>操作与前置条件</th><th>预期</th><th>验证</th></tr></thead><tbody>${groups.map(g =>
    (groupLabel(g) ? `<tr class="group"><td colspan="4">${groupLabel(g)} · ${list(g.items).length} 项</td></tr>` : '') + list(g.items).map(it => `<tr data-check-id="${esc(it.id)}"><td class="id">${esc(it.id)}${it.edge ? ' <span class="edge">异常场景</span>' : ''}</td><td>${inline(it.action)}</td><td>${inline(it.expect)}</td><td>${inline(it.verify)}</td></tr>`).join('')).join('')}</tbody></table></section>`;
  const toc = sections.length < 3 ? '' : `<nav class="toc"><div class="wrap">${dec ? `<a href="#decisions"><b>D</b>${open ? '待拍板' : '已定'}</a>` : ''}${sections.map((s, i) => `<a href="#${esc(s.id ?? `s${i + 1}`)}"><b>${sectionNo(i)}</b>${inline(short(s.title))}</a>`).join('')}${check ? '<a href="#checklist"><b>✓</b>验收清单</a>' : ''}</div></nav>`;
  // 首屏摘要画成三个提示块：默认依次为提示、中性、警示，可用 tone 改
  const brief = obj(data.brief) ? `<div class="brief">${Object.entries(data.brief).map(([k, v], i) => `<div class="callout ${part(v).tone ?? ['info', 'plain', 'warn'][i]}"><h3>${inline(k)}</h3><p>${inline(part(v).text)}</p></div>`).join('')}</div>` : '';
  const kicker = [data.showcase === true ? 'Showcase' : scalar(data.kind) ? data.kind : 'Plan', data.scope].filter(scalar).map(esc).join(' · ');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1280">
<title>${esc(data.title)}</title>
<style>${CSS}</style>
</head>
<body>
<header class="hero wrap">
  <div class="kicker">${kicker}</div>
  <h1>${inline(data.title)}</h1>
  <p class="lead">${inline(data.summary)}</p>
  ${brief}
  ${scalar(data.notice) ? `<div class="notice">▣ ${inline(data.notice)}</div>` : ''}
  ${data.showcase === true ? '' : '<div class="legend"><span><i class="li"></i>现状问题或要移除的</span><span><i class="lc"></i>本次改动</span></div>'}
</header>
${toc}
<main class="wrap">
${dec}
${body}
${check}
</main>
<footer class="wrap">${inline(data.footer ?? '示意文档，不入仓库')}</footer>
${c.used.has('lines') ? `<script>${LINES}</script>` : ''}
</body>
</html>
`;
}

// YAML 解析器不报位置：从后往前找到最后一个能解析的前缀，下一行就是出错的行
function yamlLine(raw: string) {
  const lines = raw.split('\n');
  for (let k = lines.length - 1; k >= 1; k--) { try { Bun.YAML.parse(lines.slice(0, k).join('\n')); return k + 1; } catch { /* 继续往前 */ } }
  return 1;
}
function parse(file: string): unknown {
  const raw = readFileSync(file, 'utf8');
  if (!['.yaml', '.yml'].includes(extname(file).toLowerCase())) return JSON.parse(raw);
  try { return Bun.YAML.parse(raw); }
  catch { throw new Error(`YAML 语法错误，在第 ${yamlLine(raw)} 行附近。常见原因：文本里有「: 」、以 \` [ { * 开头或引号没配对，给这段文本加上引号`); }
}
function arg(args: string[], name: string) { const i = args.indexOf(name); return i >= 0 && text(args[i + 1]) ? args[i + 1] : undefined; }

function main(args: string[]) {
  const input = arg(args, '--input'), out = arg(args, '--out');
  if (args[0] !== 'render' || !input || !out) { console.error(JSON.stringify({ error: 'usage', usage: USAGE })); return 2; }
  let data: any;
  try { data = parse(resolve(input)); } catch (e) { console.error(JSON.stringify({ error: 'input', message: (e as Error).message })); return 2; }
  const outPath = resolve(out), { problems, ctx } = validate(data, dirname(outPath), dirname(resolve(input)));
  if (problems.length) { console.error(JSON.stringify({ error: 'invalid', problems })); return 2; }
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, render(data, ctx));
  const count = new Map<string, number>();
  const walk = (xs: unknown) => { for (const m of list(xs)) { count.set(m.type, (count.get(m.type) ?? 0) + 1); walk(m.modules); walk(m.before?.modules); walk(m.after?.modules); } };
  for (const s of data.sections) walk(s.modules);
  console.log(JSON.stringify({ out: outPath, sections: data.sections.length, decisions: list(data.decisions).length, checks: data.showcase === true ? 0 : checkItems(data).length, modules: Object.fromEntries(count) }));
  return 0;
}

// 流程线：页面全景从带 data-go 的触发元素连到目标图的标题；关系图按 data-edges 在节点之间连线。布局变化时重画。
const LINES = `(function(){var NS='http://www.w3.org/2000/svg';
function el(n,a){var e=document.createElementNS(NS,n);for(var k in a)e.setAttribute(k,a[k]);return e}
function layer(host,name,id){var svg=host.querySelector(':scope>svg.'+name);if(!svg){svg=el('svg',{'class':name});host.prepend(svg)}
svg.innerHTML='<defs><marker id="'+id+'" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker></defs>';return svg}
function journey(j,k){var svg=layer(j,'flow-lines','jh'+k),o=j.getBoundingClientRect();
[].forEach.call(j.querySelectorAll('[data-go]'),function(e,i){var t=document.getElementById(e.dataset.go);if(!t)return;
var a=e.getBoundingClientRect(),b=(t.querySelector('figcaption')||t).getBoundingClientRect();
var x1=a.right-o.left,y1=a.top+a.height/2-o.top,gx=o.width-16-i*8,y2=b.top+b.height/2-o.top,x2=b.right-o.left+6,r=8,dy=y2>y1?r:-r;
svg.append(el('path',{d:'M'+(x1+4)+' '+y1+'H'+(gx-r)+'Q'+gx+' '+y1+' '+gx+' '+(y1+dy)+'V'+(y2-dy)+'Q'+gx+' '+y2+' '+(gx-r)+' '+y2+'H'+x2,'marker-end':'url(#jh'+k+')'}))})}
function graph(g,k){var svg=layer(g,'graph-lines','gh'+k),o=g.getBoundingClientRect();
JSON.parse(g.dataset.edges).forEach(function(e){var s=g.querySelector('[data-node="'+e.from+'"]'),t=g.querySelector('[data-node="'+e.to+'"]');if(!s||!t)return;
var a=s.getBoundingClientRect(),b=t.getBoundingClientRect(),ax=a.left-o.left,ay=a.top-o.top,bx=b.left-o.left,by=b.top-o.top,d,lx,ly,x1,y1,x2,y2,m;
if(t.dataset.col-s.dataset.col>1&&Math.abs(ay+a.height/2-by-b.height/2)<12){x1=ax+a.width/2;y1=ay;x2=bx+b.width/2;y2=by-3;m=Math.min(y1,y2)-36;d='M'+x1+' '+y1+'C'+x1+' '+m+' '+x2+' '+m+' '+x2+' '+y2;lx=(x1+x2)/2;ly=(y1+y2)/8+m*.75-6}
else if(b.left>=a.right-1){x1=ax+a.width;y1=ay+a.height/2;x2=bx-3;y2=by+b.height/2;m=(x1+x2)/2;d='M'+x1+' '+y1+'C'+m+' '+y1+' '+m+' '+y2+' '+x2+' '+y2;lx=m;ly=(y1+y2)/2-6}
else if(a.left>=b.right-1){x1=ax+a.width/2;y1=ay+a.height;x2=bx+b.width/2;y2=by+b.height+3;m=Math.max(y1,y2)+30;d='M'+x1+' '+y1+'C'+x1+' '+m+' '+x2+' '+m+' '+x2+' '+y2;lx=(x1+x2)/2;ly=(y1+y2)/8+m*.75-6}
else{x1=ax+a.width/2;x2=x1;if(by>ay){y1=ay+a.height;y2=by-3}else{y1=ay;y2=by+b.height+3}d='M'+x1+' '+y1+'L'+x2+' '+y2;lx=x1+8;ly=(y1+y2)/2+4}
svg.append(el('path',{d:d,'class':e.tone,'marker-end':'url(#gh'+k+')'}));
if(e.label){var tx=el('text',{x:lx,y:ly,'class':e.tone+(x1===x2?' side':'')});tx.textContent=e.label;svg.append(tx)}})}
function all(){[].forEach.call(document.querySelectorAll('[data-journey]'),journey);[].forEach.call(document.querySelectorAll('[data-graph]'),graph)}
addEventListener('load',all);if(document.fonts)document.fonts.ready.then(all);
if(window.ResizeObserver)[].forEach.call(document.querySelectorAll('[data-journey],[data-graph]'),function(x){new ResizeObserver(all).observe(x)});
[].forEach.call(document.querySelectorAll('details'),function(x){x.addEventListener('toggle',all)})})();`;

// 视觉语言与 report.ts 同一套：淡蓝网格底、墨色细线框、衬线标题、等宽注记；改色板或字体时两处一起改，测试会核对
const CSS = `
:root{
  --paper:#fafcff; --ink:#1d2026; --ink2:#50555e; --ink3:#868c96; --line:#c5ccd7; --line2:#e8edf5; --card:#ffffff;
  --accent:#d9480f; --accent-soft:#fff0e6;
  --issue:#c92a2a; --issue-soft:#fff5f5; --change:#2b8a3e; --change-soft:#ebfbee; --info:#1c5d99; --info-soft:#e7f1fb; --warn:#a8610a; --warn-soft:#fff6e0;
  --mono:ui-monospace,"SF Mono","JetBrains Mono",Menlo,Consolas,monospace;
  --serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",serif;
  --sans:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;
}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.65 var(--sans);
  background-image:linear-gradient(var(--line2) 1px,transparent 1px),linear-gradient(90deg,var(--line2) 1px,transparent 1px);
  background-size:28px 28px;background-attachment:fixed}
.wrap{max-width:1160px;margin:0 auto;padding:0 20px}

/* 顶部 */
header.hero{padding:52px 20px 24px}
.kicker{font:12px/1 var(--mono);letter-spacing:.14em;color:var(--accent);text-transform:uppercase}
h1{font:700 32px/1.25 var(--serif);margin:12px 0}
h2{font:700 23px/1.3 var(--serif);margin:0}
h3{font:600 15px/1.4 var(--sans);margin:0 0 8px}
.lead{font-size:15.5px;color:var(--ink2);max-width:800px;margin:0}
.notice{display:inline-block;margin-top:16px;padding:6px 12px;border:1.5px dashed var(--ink3);border-radius:4px;font:12px/1.5 var(--mono);color:var(--ink2);background:var(--card)}
.legend{display:flex;flex-wrap:wrap;gap:14px;margin-top:12px;font-size:12.5px;color:var(--ink2)}
.legend i{display:inline-block;width:22px;height:12px;border-radius:2px;vertical-align:-1px;margin-right:6px}
.legend .li{border:2px dashed var(--issue);background:var(--issue-soft)}
.legend .lc{border:2px dashed var(--change);background:var(--change-soft)}

/* 目录 */
nav.toc{position:sticky;top:0;z-index:30;background:rgba(250,252,255,.94);backdrop-filter:blur(6px);border-bottom:1.5px solid var(--ink)}
nav.toc .wrap{display:flex;gap:4px;overflow-x:auto;padding-top:8px;padding-bottom:8px}
nav.toc a{flex:none;text-decoration:none;font-size:13px;padding:7px 12px;border-radius:999px;color:var(--ink2)}
nav.toc a:hover{background:var(--card);color:var(--ink)}
nav.toc a b{font-family:var(--mono);color:var(--accent);margin-right:6px}

/* 区块 */
section.block{padding:40px 0 4px;scroll-margin-top:44px}
.sec-head{display:flex;gap:12px;align-items:baseline;margin-bottom:8px}
.sec-no{font:700 13px/1 var(--mono);color:#fff;background:var(--ink);padding:5px 8px;border-radius:3px}
.sec-desc{color:var(--ink2);max-width:840px;margin:0 0 16px}

/* 待拍板 */
.decisions{background:var(--card);border:1.5px solid var(--ink);border-radius:4px}
.decision{display:grid;grid-template-columns:44px 1fr;gap:10px;padding:12px 14px;border-bottom:1px dashed var(--line)}
.decision:last-child{border-bottom:0}
.decision .id{font:700 13px/1.6 var(--mono);color:var(--accent)}
.decision .rec{display:inline-block;margin-top:4px;padding:2px 8px;border-radius:3px;background:var(--change-soft);border:1px solid var(--change);color:var(--change);font-size:12.5px}
.decision .why{color:var(--ink2);font-size:13px}

/* 功能示意图：流程 */
.flow{display:grid;margin:6px 0 0}
.flow .step{position:relative;background:var(--card);border:1.5px solid var(--ink);padding:14px;margin-right:22px;border-radius:4px}
.flow .step:not(:last-child)::after{content:"";position:absolute;right:-22px;top:50%;width:22px;border-top:1.5px solid var(--ink)}
.flow .step:not(:last-child)::before{content:"";position:absolute;right:-16px;top:calc(50% - 5px);border:5px solid transparent;border-left:7px solid var(--ink)}
.flow .step:last-child{margin-right:0}
.flow .step.end{background:var(--ink);color:#fff}
.flow .step.new{border-style:dashed;border-color:var(--change);background:var(--change-soft)}
.flow .who{font:11px/1 var(--mono);letter-spacing:.08em;color:var(--ink3);margin-bottom:8px}
.flow .step.end .who{color:#b6bcc6}
.flow .t{font:700 15px/1.4 var(--serif);margin-bottom:4px}
.flow .d{font-size:12.5px;color:var(--ink2)}
.flow .step.end .d{color:#d5dae2}

/* 场景：左右对比 */
.compare{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px;align-items:start}
.col-label{font:700 12px/1 var(--mono);letter-spacing:.08em;margin:0 0 8px;display:flex;gap:8px;align-items:center}
.col-label.before{color:var(--issue)}
.col-label.after{color:var(--change)}
.col-label span{font:12.5px var(--sans);letter-spacing:0;color:var(--ink2);font-weight:400}
.scene-note{margin-top:12px;padding:9px 12px;border-left:3px solid var(--ink3);background:var(--card);font-size:13px;color:var(--ink2)}

/* 线框 */
.frame{background:var(--card);border:1.5px solid var(--ink);border-radius:6px;box-shadow:5px 5px 0 rgba(29,32,38,.12);overflow:hidden}
.frame-bar{display:flex;align-items:center;gap:10px;border-bottom:1.5px solid var(--ink);padding:8px 12px;font:12px/1 var(--mono);color:var(--ink2);background:repeating-linear-gradient(-45deg,#f8fafd,#f8fafd 6px,#edf1f7 6px,#edf1f7 12px)}
.frame-bar .url{flex:1;border:1.2px solid var(--line);background:#fff;border-radius:3px;padding:5px 8px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.frame-bar .app{border:1.2px solid var(--ink3);padding:3px 6px;border-radius:3px}
.frame-body{padding:14px}
.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}
.toolbar .grow{flex:1}
.btn{font:12.5px/1 var(--sans);border:1.5px solid var(--ink);background:#fff;color:var(--ink);padding:7px 11px;border-radius:4px;white-space:nowrap}
.btn.primary{background:var(--ink);color:#fff}
.input{font:12.5px var(--sans);border:1.5px solid var(--line);border-radius:4px;padding:6px 9px;background:#fff;color:var(--ink3);min-width:0}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{font:12px/1 var(--sans);border:1.5px solid var(--line);background:#fff;padding:6px 9px;border-radius:999px;color:var(--ink2)}
.chip.on{border-color:var(--ink);color:var(--ink);background:#e9eef5;font-weight:600}
.tablewrap{overflow-x:auto;border:1.5px solid var(--line);border-radius:4px}
table.wf{border-collapse:collapse;width:100%;min-width:420px;background:#fff}
table.wf th,table.wf td{text-align:left;padding:8px 9px;border-bottom:1px solid var(--line2);font-size:12.5px}
table.wf th{font-weight:600;color:var(--ink2);background:#f6f8fb;white-space:nowrap}
table.wf tr:last-child td{border-bottom:0}
.tag{display:inline-block;font:11px/1 var(--sans);padding:3px 6px;border-radius:3px;border:1px solid var(--line);color:var(--ink2);white-space:nowrap}
.tag.ok{border-color:var(--change);color:var(--change);background:var(--change-soft)}
.tag.no{border-color:var(--issue);color:var(--issue);background:var(--issue-soft)}
.tag.info{border-color:var(--info);color:var(--info);background:var(--info-soft)}
.mono{font-family:var(--mono);font-size:11.5px;color:var(--ink3)}
.muted{color:var(--ink3)}

/* 标注：问题红虚线、改动绿虚线，编号对应下方旁注 */
.mk{position:relative;border:2px dashed;border-radius:4px;padding:6px;margin:4px 0 10px}
.mk.issue{border-color:var(--issue);background:var(--issue-soft)}
.mk.change{border-color:var(--change);background:var(--change-soft)}
.mk>.pin{position:absolute;top:-11px;left:-11px}
.pin{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;color:#fff;font:700 11px/1 var(--mono);flex:none;background:var(--accent)}
.mk.issue>.pin,.note.issue .pin{background:var(--issue)}
.mk.change>.pin,.note.change .pin{background:var(--change)}
.notes{margin-top:12px}
.note{display:grid;grid-template-columns:22px 1fr;gap:8px;margin-bottom:8px;font-size:13px;color:var(--ink2)}
.note b{color:var(--ink)}

/* 页面外壳：产品真实的菜单与页面布局，功能模块画在内容区的实际位置 */
.shell{display:flex;min-height:440px;background:#fff;font-size:12.5px}
.shell>aside{flex:none}
.shell-rail{width:46px;border-right:1.5px solid var(--line);background:#f6f8fb;padding:12px 0;display:flex;flex-direction:column;align-items:center;gap:12px}
.shell-rail i{display:block;width:22px;height:22px;border:1.5px solid var(--ink3);border-radius:6px}
.shell-rail i.on{background:var(--ink);border-color:var(--ink)}
.shell-rail .gap{flex:1}
.shell-side{width:196px;border-right:1.5px solid var(--line);background:#f6f8fb;padding:12px 10px;display:flex;flex-direction:column;gap:1px}
.shell-brand{display:flex;align-items:center;gap:6px;font:700 13.5px/1.2 var(--serif);padding:2px 6px 12px}
.shell-brand small{font:400 11.5px var(--sans);color:var(--ink3)}
.shell-group{font:11px/1 var(--mono);color:var(--ink3);padding:12px 8px 5px}
.shell-item{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:4px;color:var(--ink2);white-space:nowrap}
.shell-item::before{content:"";flex:none;width:12px;height:12px;border:1.2px solid var(--ink3);border-radius:3px}
.shell-item.on{background:#e2e8f1;color:var(--ink);font-weight:600}
.shell-item.on::before{background:var(--ink);border-color:var(--ink)}
.shell-foot{margin-top:auto;display:flex;align-items:center;gap:8px;padding:12px 6px 2px;border-top:1px dashed var(--line);color:var(--ink2)}
.shell-foot::before{content:"";flex:none;width:22px;height:22px;border-radius:50%;border:1.5px solid var(--ink3)}
.shell-main{flex:1;display:flex;flex-direction:column;min-width:0}
.shell-top{display:flex;align-items:center;gap:10px;padding:9px 18px;border-bottom:1px solid var(--line2);color:var(--ink3)}
.shell-top b{color:var(--ink);font-weight:600}
.shell-head{display:flex;align-items:flex-start;gap:12px;padding:16px 18px 0}
.shell-head .title{flex:1;min-width:0}
.shell-head h4{font:700 17px/1.3 var(--serif);margin:0}
.shell-head p{margin:3px 0 0;color:var(--ink3)}
.shell-tabs{display:flex;gap:18px;margin:12px 18px 0;border-bottom:1px solid var(--line2)}
.shell-tabs span{padding:0 1px 8px;color:var(--ink2)}
.shell-tabs span.on{color:var(--ink);font-weight:600;box-shadow:inset 0 -2px 0 var(--ink)}
.shell-body{flex:1;padding:14px 18px 18px;min-width:0}
/* 抽屉与弹窗：作为 .shell 的直接子元素，画在它所在的整页上 */
.shell{position:relative}
.shell-mask{position:absolute;inset:0;background:rgba(29,32,38,.22);z-index:3}
.shell-drawer,.shell-dialog{position:absolute;z-index:4;background:#fff;border:1.5px solid var(--ink);display:flex;flex-direction:column}
.shell-drawer{top:0;right:0;bottom:0;width:min(440px,55%);border-width:0 0 0 1.5px}
.shell-dialog{top:56px;left:50%;transform:translateX(-50%);width:min(460px,70%);border-radius:6px;box-shadow:5px 5px 0 rgba(29,32,38,.12)}
.pane-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--line2);font-weight:600}
.pane-body{flex:1;padding:14px 16px}
.pane-foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 16px;border-top:1px solid var(--line2)}
.shell-ghost{border:1.5px dashed var(--line);border-radius:4px;padding:10px;color:var(--ink3);background:repeating-linear-gradient(-45deg,#fff,#fff 6px,#f6f8fb 6px,#f6f8fb 12px)}

/* 页面全景：整页大图按操作顺序纵向排列，流程线从触发元素连到下一张图 */
.journey-scroll{overflow-x:auto;padding-bottom:6px}
.journey{position:relative;min-width:980px;padding:4px 48px 4px 4px;display:flex;flex-direction:column;gap:30px}
.journey>figure{margin:0}
.journey figcaption{display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:13px;color:var(--ink2)}
.journey figcaption b{color:var(--ink)}
.journey svg.flow-lines{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;z-index:5}
.flow-lines path{fill:none;stroke:var(--accent);stroke-width:2;stroke-dasharray:6 4}
.flow-lines marker path{fill:var(--accent);stroke:none}
[data-go]{outline:2px solid var(--accent);outline-offset:2px}
.step-pin{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--accent);color:#fff;font:700 11px/1 var(--mono);vertical-align:1px}

/* 验收清单 */
.checklist{width:100%;border-collapse:collapse;background:var(--card);border:1.5px solid var(--ink)}
.checklist th,.checklist td{text-align:left;padding:9px 10px;border-bottom:1px solid var(--line2);font-size:13px;vertical-align:top}
.checklist th{font:600 12px var(--sans);color:var(--ink2);background:#f6f8fb;border-bottom:1.5px solid var(--ink)}
.checklist .group td{background:#e9eef5;font-weight:600;border-top:1.5px solid var(--ink)}
.checklist .id{font:700 12px var(--mono);white-space:nowrap}
.edge{display:inline-block;margin-left:4px;font:600 10.5px/1 var(--sans);padding:3px 5px;border-radius:3px;color:var(--issue);border:1px solid var(--issue)}

footer{padding:36px 0 56px;color:var(--ink3);font:12px/1.6 var(--mono)}

/* 首屏摘要：并排的提示块，左侧色条和圆标表示语气 */
.brief{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-top:20px}
.callout{--c:var(--ink3);--bg:var(--card);padding:12px 14px 13px;border-radius:6px;border:1px solid color-mix(in srgb,var(--c) 28%,transparent);border-left:3px solid var(--c);background:var(--bg)}
.callout.info{--c:var(--info);--bg:var(--info-soft)}
.callout.warn{--c:var(--warn);--bg:var(--warn-soft)}
.callout.change{--c:var(--change);--bg:var(--change-soft)}
.callout.issue{--c:var(--issue);--bg:var(--issue-soft)}
.callout h3{display:flex;align-items:center;gap:7px;font:600 12.5px/1 var(--sans);color:var(--c);margin:1px 0 8px}
.callout h3::before{content:"i";flex:none;width:15px;height:15px;border-radius:50%;background:var(--c);color:#fff;font:700 10px/15px var(--mono);text-align:center}
.callout.plain h3::before{content:"–"}
.callout.warn h3::before,.callout.issue h3::before{content:"!"}
.callout.change h3::before{content:"+"}
.callout p{margin:0;font-size:13px;color:var(--ink2)}
.callout b{color:var(--ink)}
.mono{font-family:var(--mono);font-size:12px}
/* 决策卡：问题、推荐、理由、代价 */
.decision .cost{display:block;margin-top:4px;color:var(--ink2);font-size:13px}
.decision .cost::before{content:"代价";font:11px/1 var(--mono);color:var(--ink3);border:1px solid var(--line);border-radius:3px;padding:2px 5px;margin-right:6px}
/* 通用表：方案对比、字段变更、影响矩阵、风险表共用；推荐列或改动格加 .pick，问题格加 .bad */
table.sheet{width:100%;border-collapse:collapse;background:var(--card);border:1.5px solid var(--ink)}
.sheet th,.sheet td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line2);font-size:13px;vertical-align:top}
.sheet th+th,.sheet th+td,.sheet td+td{border-left:1px dashed var(--line)}
.sheet thead th{font:600 12px var(--sans);color:var(--ink2);background:#f6f8fb;border-bottom:1.5px solid var(--ink)}
.sheet tbody th{font-weight:600;color:var(--ink2);white-space:nowrap;width:1%}
.sheet tbody tr:last-child>*{border-bottom:0}
.sheet .pick{background:var(--change-soft)}
.sheet thead .pick{color:var(--change)}
.sheet .bad{background:var(--issue-soft)}
.sheet thead th small{display:block;font-weight:400;color:var(--ink3)}
/* 流程：横向步骤，新增或改变的环节加 .new */
/* 分层图：每层一行，节点可以是链接（全貌图点到对应部分）；新增 .new，移除 .gone */
.layers{display:grid;gap:10px}
.layer{display:grid;grid-template-columns:92px 1fr;gap:12px}
.layer>.name{display:flex;align-items:center;font:11px/1.4 var(--mono);letter-spacing:.08em;color:var(--ink3);border-right:1.5px solid var(--ink)}
.layer>.nodes{display:flex;flex-wrap:wrap;gap:10px}
.node{flex:1;min-width:160px;background:var(--card);border:1.5px solid var(--ink);border-radius:4px;padding:10px 12px;color:inherit;text-decoration:none}
a.node:hover{box-shadow:4px 4px 0 rgba(29,32,38,.12)}
.node b{display:block;font:700 14.5px/1.4 var(--serif)}
.node span{font-size:12.5px;color:var(--ink2)}
.node.new{border:2px dashed var(--change);background:var(--change-soft)}
.node.gone{border:2px dashed var(--issue);background:var(--issue-soft)}
/* 时序图：--n 为参与方数量；消息用 --a、--b 指定起止列（从 1 起），反向加 .back，本次新增加 .new */
.seq{--n:4;border:1.5px solid var(--ink);border-radius:4px;padding-bottom:16px;
  background:var(--card) linear-gradient(90deg,transparent calc(50% - .75px),var(--line) calc(50% - .75px),var(--line) calc(50% + .75px),transparent calc(50% + .75px)) 0 0/calc(100%/var(--n)) 100%}
.seq-row{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr))}
.seq-head>div{text-align:center;padding:12px 6px 6px}
.seq-head b{display:inline-block;background:var(--ink);color:#fff;border-radius:4px;padding:5px 10px;font:600 12.5px/1.3 var(--sans)}
.msg{grid-column:var(--a)/calc(var(--b) + 1);padding:10px calc(100%/(2*(var(--b) - var(--a) + 1))) 0;text-align:center;font-size:12.5px}
.msg span{display:inline-block;background:var(--card);padding:0 6px;color:var(--ink2)}
.msg i{display:block;position:relative;border-top:1.5px solid var(--ink);margin-top:3px}
.msg i::after{content:"";position:absolute;top:-5.5px;right:-1px;border:5px solid transparent;border-left:8px solid var(--ink);border-right:0}
.msg.back i::after{right:auto;left:-1px;border-left:0;border-right:8px solid var(--ink)}
.msg.new span{color:var(--change);font-weight:600}
.msg.new i{border-top:2px dashed var(--change)}
.msg.new i::after{border-left-color:var(--change)}
.msg.new.back i::after{border-right-color:var(--change)}
.seq-note{grid-column:var(--a);padding:10px 12px 0;text-align:center}
.seq-note span{display:inline-block;background:var(--card);border:1.2px solid var(--line);border-radius:3px;padding:3px 8px;font-size:12px;color:var(--ink2)}
/* 左右对比：现状与改后各一份，可放配置、结构或数据；删除行 .del，新增行 .add */
pre.code{margin:0;background:var(--card);border:1.5px solid var(--ink);border-radius:4px;padding:12px 0;font:12.5px/1.75 var(--mono);overflow-x:auto;white-space:pre}
pre.code>span{display:inline-block;min-width:100%;padding:0 14px}
pre.code .del{background:var(--issue-soft);color:var(--issue)}
pre.code .add{background:var(--change-soft);color:var(--change)}
/* 阶段时间线：每阶段写动作、验证点、回滚点；难撤回的阶段加 .hard */
.phases{display:grid;gap:22px}
.phase{position:relative;background:var(--card);border:1.5px solid var(--ink);border-radius:4px;padding:14px}
.phase:not(:last-child)::after{content:"";position:absolute;right:-22px;top:28px;width:22px;border-top:1.5px solid var(--ink)}
.phase:not(:last-child)::before{content:"";position:absolute;right:-22px;top:23px;border:5px solid transparent;border-left:7px solid var(--ink);z-index:1}
.phase .no{font:700 12px/1 var(--mono);letter-spacing:.08em;color:var(--accent)}
.phase h3{font:700 16px/1.4 var(--serif);margin:8px 0 10px}
.phase dl{display:grid;grid-template-columns:40px 1fr;gap:7px 10px;margin:0;font-size:13px}
.phase dt{font:11px/1.9 var(--mono);color:var(--ink3)}
.phase dd{margin:0;color:var(--ink2)}
.phase.hard{border:2px solid var(--issue)}
.phase .flag{float:right;margin-left:6px;font:600 10.5px/1 var(--sans);padding:3px 5px;border-radius:3px;color:var(--issue);border:1px solid var(--issue);background:var(--issue-soft)}
/* 折叠：支撑细节默认收起 */
details.fold{margin-top:12px;background:var(--card);border:1.5px solid var(--line);border-radius:4px}
details.fold summary{cursor:pointer;padding:9px 12px;font-size:13px;color:var(--ink2)}
details.fold[open] summary{border-bottom:1px dashed var(--line)}
details.fold .fold-body{padding:12px}
/* 验收清单：验收报告按 data-check-id 核对覆盖 */
/* 模块间距、正文、行内代码 */
.mod+.mod{margin-top:16px}
.compare .mod+.mod{margin-top:10px}
.prose{max-width:840px;color:var(--ink2);margin:0}
code{font:12px var(--mono);background:rgba(29,32,38,.06);padding:1px 4px;border-radius:3px}
.scene-note.issue{border-left-color:var(--issue)}
.scene-note.change{border-left-color:var(--change)}
.scene-note.info{border-left-color:var(--info)}
.decision .rec.done{background:var(--info-soft);border-color:var(--info);color:var(--info)}
.phase .flag.gate{color:var(--info);border-color:var(--info);background:var(--info-soft)}
.flow .step.issue{border-style:dashed;border-color:var(--issue);background:var(--issue-soft)}
.flow .step.end .who{color:#b6bcc6}
.flow .step.end .d{color:#d5dae2}
.btn.danger{border-color:var(--issue);color:var(--issue)}

/* 关键数字 */
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.fact{background:var(--card);border:1.5px solid var(--ink);border-radius:4px;padding:12px 14px}
.fact .l{font:11px/1 var(--mono);letter-spacing:.08em;color:var(--ink3)}
.fact .v{font:700 24px/1.3 var(--serif);margin-top:6px}
.fact .n{font-size:12.5px;color:var(--ink2)}

/* 关系图：节点按列排，连线由脚本画；新增的边为改动色虚线 */
.graph{position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:0 72px;align-items:center;padding:8px 0 40px}
.graph-col{display:flex;flex-direction:column;gap:30px;justify-content:center}
.gnode{position:relative;z-index:1;background:var(--card);border:1.5px solid var(--ink);border-radius:4px;padding:10px 12px}
.gnode b{display:block;font:700 14.5px/1.4 var(--serif)}
.gnode span{font-size:12.5px;color:var(--ink2)}
.gnode.new{border:2px dashed var(--change);background:var(--change-soft)}
.gnode.gone{border:2px dashed var(--issue);background:var(--issue-soft)}
.gnode.end{background:var(--ink);color:#fff}
.gnode.end span{color:#d5dae2}
svg.graph-lines{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.graph-lines path{fill:none;stroke:var(--ink);stroke-width:1.5}
.graph-lines marker path{fill:context-stroke;stroke:none}
.graph-lines path.new{stroke:var(--change);stroke-width:2;stroke-dasharray:6 4}
.graph-lines text{font:12px var(--sans);fill:var(--ink2);text-anchor:middle;paint-order:stroke;stroke:var(--paper);stroke-width:5px;stroke-linejoin:round}
.graph-lines text.new{fill:var(--change);font-weight:600}
.graph-lines text.side{text-anchor:start}

/* 代码与终端 */
.code-title{font:11px/1 var(--mono);letter-spacing:.06em;color:var(--ink3);margin:0 0 6px}
pre.code.term{background:var(--ink);color:#e6e9ee}
pre.code.term .add{background:rgba(43,138,62,.3);color:#b2f2bb}
pre.code.term .del{background:rgba(201,42,42,.3);color:#ffc9c9}

/* 截图 */
figure.shot{margin:0}
.shot img{display:block;max-width:100%;border:1.5px solid var(--ink);border-radius:6px;box-shadow:5px 5px 0 rgba(29,32,38,.12)}
.shot figcaption{margin-top:8px;font-size:13px;color:var(--ink2)}

/* 页面线框里的部件 */
.wtext{color:var(--ink2)}
.wtabs{margin:0}
.wbtns{display:flex;flex-wrap:wrap;gap:8px}
.wcols{display:grid;gap:14px;align-items:start}
.wform{display:grid;gap:10px;max-width:520px}
.wfield label{display:block;font-size:12px;color:var(--ink2);margin-bottom:3px}
.wfield label i{font-style:normal;color:var(--issue);margin-left:2px}
.wfield .input{display:block;color:var(--ink)}
.wfield .input.ph{color:var(--ink3)}
.wfield .input.area{min-height:56px}
.wfield .input.err{border-color:var(--issue)}
.wfield .hint{font-size:12px;color:var(--ink3);margin-top:3px}
.wfield .hint.err{color:var(--issue)}
.wswitch{display:inline-block;position:relative;width:30px;height:16px;border-radius:999px;border:1.5px solid var(--ink3);vertical-align:-3px;margin-right:8px}
.wswitch::after{content:"";position:absolute;top:1.5px;left:2px;width:10px;height:10px;border-radius:50%;background:var(--ink3)}
.wswitch.on{background:var(--ink);border-color:var(--ink)}
.wswitch.on::after{left:auto;right:2px;background:#fff}
.wlist{border:1.5px solid var(--line);border-radius:4px;background:#fff}
.wlist>div{display:flex;gap:10px;align-items:center;padding:9px 11px;border-bottom:1px solid var(--line2)}
.wlist>div:last-child{border-bottom:0}
.wlist .main{flex:1;min-width:0}
.wlist .main b{display:block;font-weight:600}
.wlist .main span{font-size:12px;color:var(--ink3)}
.wlist .meta{font-size:12px;color:var(--ink3);white-space:nowrap}
.wkv{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:0;font-size:12.5px}
.wkv dt{color:var(--ink3)}
.wkv dd{margin:0}
.walert{padding:8px 11px;border:1.5px solid var(--line);border-radius:4px;background:#f6f8fb;font-size:12.5px;color:var(--ink2)}
.walert.ok{border-color:var(--change);background:var(--change-soft);color:var(--change)}
.walert.no{border-color:var(--issue);background:var(--issue-soft);color:var(--issue)}
.walert.info{border-color:var(--info);background:var(--info-soft);color:var(--info)}
.wempty{padding:26px 12px;text-align:center;color:var(--ink3);border:1.5px dashed var(--line);border-radius:4px}
.wempty>div{margin-top:10px}
/* 条目级标注、区域里的弹层、要移除的边、逐行阶段 */
.mki{position:relative;outline:2px dashed var(--change);outline-offset:3px}
.mki.issue{outline-color:var(--issue)}
.mki>.pin{position:absolute;top:-15px;left:-13px;width:18px;height:18px}
.mki.issue>.pin{background:var(--issue)}
.mki.change>.pin{background:var(--change)}
.pane-box{max-width:460px;margin-inline:auto;background:#fff;border:1.5px solid var(--ink);border-radius:6px;box-shadow:5px 5px 0 rgba(29,32,38,.12)}
.pane-box.drawer{margin-right:0;border-radius:0}
.frame>.shell-top{border-bottom:1px solid var(--line2);background:#fff}
.frame>.shell-head,.frame>.shell-tabs{background:#fff}
.frame>.shell-head{padding-bottom:12px}
.frame>.shell-tabs{margin:0;padding:0 18px}
.shell{min-height:320px}
.graph{gap:0 104px;padding-top:44px}
.shell-tabs .pin{padding:0;color:#fff}
.graph-lines path.gone{stroke:var(--issue);stroke-width:2;stroke-dasharray:6 4}
.graph-lines text.gone{fill:var(--issue);font-weight:600}
.decision .why{display:block;margin-top:5px}
.decision .cost.alt::before{content:"另选"}
.checklist td:last-child,.checklist th:last-child{white-space:nowrap}
.phases.rows{grid-template-columns:minmax(0,1fr);gap:12px}
.phases.rows .phase::before,.phases.rows .phase::after{display:none}
.phases.rows .phase{display:grid;grid-template-columns:210px minmax(0,1fr);gap:2px 20px;align-items:start}
.phases.rows .phase>*{grid-column:1;justify-self:start}
.phases.rows .phase>.flag{float:none;margin:0 0 6px}
.phases.rows .phase>h3{margin:6px 0 0}
.phases.rows .phase>dl{grid-column:2;grid-row:1/span 5;justify-self:stretch;grid-template-columns:40px minmax(0,1fr) 40px minmax(0,1fr) 40px minmax(0,1fr)}
/* 部件间距放在最后，盖过各部件自带的外边距 */
.frame-body>*+*,.shell-body>*+*,.pane-body>*+*,.wcols>div>*+*{margin-top:10px}
.frame-body>.toolbar,.shell-body>.toolbar,.pane-body>.toolbar,.mk{margin-bottom:0}
.mk>*+*{margin-top:8px}
`;

if (import.meta.main) process.exit(main(process.argv.slice(2)));
