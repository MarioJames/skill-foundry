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

// 外壳：从左到右的区域（rail 图标栏、side 侧栏），每个区域由部件从上到下拼成；extends 继承另一个外壳，再按区域覆盖。
// 名为 default 的外壳是兜底：别的外壳没写的区域都取它的，各外壳共用的页脚、图标栏只写一次；某个外壳不要兜底的区域时写 false。
// 产品之间的差别靠拼部件表达，同一产品的几种状态靠继承表达，这里不为某个产品加专用字段。
const SHELL_KEYS = ['extends', 'rail', 'side', 'footer'];
const SHELL_PARTS: Record<string, string[]> = { rail: ['items', 'gap'], side: ['brand', 'back', 'switch', 'items', 'gap', 'user'] };
const partKind = (x: Obj, region: string) => SHELL_PARTS[region].find(k => x[k] !== undefined);
function checkShell(s: unknown, at: string, c: Ctx, raw: Obj) {
  if (!obj(s)) { c.problems.push(`${at} 须为外壳对象`); return; }
  for (const k of Object.keys(s)) if (!SHELL_KEYS.includes(k)) c.problems.push(`${at}.${k} 不是外壳字段，可用 ${SHELL_KEYS.join('/')}；品牌、菜单、用户写成 side 里的部件`);
  if (s.extends !== undefined && !(text(s.extends) && obj(raw[s.extends]))) c.problems.push(`${at}.extends 未定义: ${s.extends}`);
  if (s.footer !== undefined && s.footer !== false && !scalar(s.footer)) c.problems.push(`${at}.footer 须为文本，不要兜底的页脚时写 false`);
  for (const region of Object.keys(SHELL_PARTS)) {
    if (s[region] === undefined || s[region] === false) continue;
    for (const [i, x] of items(s, at, c, region).entries()) {
      const pa = `${at}.${region}[${i}]`, kind = obj(x) ? partKind(x, region) : undefined;
      if (!kind) c.problems.push(`${pa} 须为 ${SHELL_PARTS[region].join('/')} 之一`);
      else if (kind === 'items') { if (!Array.isArray(x.items) || !x.items.length || !x.items.every(scalar)) c.problems.push(`${pa}.items 须为文本数组，分组名写 group`); }
      else if (kind !== 'gap' && !scalar(x[kind])) c.problems.push(`${pa}.${kind} 须为文本`);
    }
  }
}
// 合并顺序：兜底外壳 default → extends 链 → 自己；写了的区域整块替换前面的同名区域，写 false 表示不要这个区域
function inherit(s: Obj, at: string, c: Ctx, raw: Obj, seen: string[]): Obj {
  const { extends: parent, ...own } = s;
  if (!text(parent) || !obj(raw[parent])) return { ...(seen[0] !== 'default' && obj(raw.default) ? inherit(raw.default, at, c, raw, ['default']) : {}), ...own };
  if (seen.includes(parent)) { c.problems.push(`${at}.extends 循环继承: ${[...seen, parent].join(' → ')}`); return own; }
  return { ...inherit(raw[parent], at, c, raw, [...seen, parent]), ...own };
}
const resolveShell = (s: Obj, at: string, c: Ctx, raw: Obj, seen: string[] = []) => Object.fromEntries(Object.entries(inherit(s, at, c, raw, seen)).filter(([, v]) => v !== false));
function loadShells(v: unknown, c: Ctx) {
  if (v === undefined) return;
  if (!obj(v)) { c.problems.push('shells 须为「名称: 外壳」对象，直接声明在方案里，不引用外部文件'); return; }
  for (const [k, s] of Object.entries(v)) {
    checkShell(s, `shells.${k}`, c, v);
    if (!obj(s)) continue;
    const full = resolveShell(s, `shells.${k}`, c, v, [k]);
    if (k === 'default' && s.extends !== undefined) c.problems.push('shells.default 是兜底外壳，不能写 extends');
    if (k !== 'default' && !full.rail && !full.side) c.problems.push(`shells.${k} 至少要有 rail 或 side`);
    c.shells[k] = full;
  }
}
function shellOf(p: Obj, c: Ctx): Obj | undefined { return obj(p.shell) ? resolveShell(p.shell, 'shell', { ...c, problems: [] }, c.shells) : text(p.shell) ? c.shells[p.shell] : undefined; }
const shellItems = (shell: Obj) => Object.keys(SHELL_PARTS).flatMap(r => list(shell[r])).flatMap(x => list(x?.items).map(String));
const actives = (p: Obj) => (Array.isArray(p.active) ? p.active : scalar(p.active) ? [p.active] : []).map(String);
function checkPage(p: unknown, at: string, c: Ctx) {
  if (!obj(p)) { c.problems.push(`${at} 须为页面对象`); return; }
  if (text(p.shell) && !c.shells[p.shell]) c.problems.push(`${at}.shell 未定义: ${p.shell}，在顶层 shells 里声明`);
  else if (obj(p.shell)) checkShell(p.shell, `${at}.shell`, c, c.shells);
  const shell = shellOf(p, c);
  if (shell && (p.shell === 'default' || obj(p.shell)) && !shell.rail && !shell.side) c.problems.push(`${at}.shell 没有 rail 或 side，画不成整页`);
  if (shell) for (const a of actives(p)) if (!shellItems(shell).includes(a)) c.problems.push(`${at}.active 不在外壳的 items 里: ${a}`);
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
  const on = new Set(actives(p)), sub = (x: Obj) => scalar(x.sub) ? `<small>${inline(x.sub)}</small>` : '';
  const rail = !shell?.rail ? '' : `<aside class="shell-rail">${list(shell.rail).map(x => x.gap !== undefined ? '<span class="gap"></span>' : list(x.items).map(i => `<span${cls('ri', on.has(String(i)) && 'on')}><i></i>${inline(i)}</span>`).join('')).join('')}</aside>`;
  const side = !shell?.side ? '' : `<aside class="shell-side">${list(shell.side).map(x => {
    switch (partKind(x, 'side')) {
      case 'brand': return `<div class="shell-brand">${inline(x.brand)}${scalar(x.sub) ? ` ${sub(x)}` : ''}</div>`;
      case 'back': return `<div class="shell-back">← ${inline(x.back)}</div>`;
      case 'switch': return `<div class="shell-switch"><span>${inline(x.switch)}</span>${sub(x)}</div>`;
      case 'items': return (scalar(x.group) ? `<div class="shell-group">${inline(x.group)}</div>` : '') + list(x.items).map(i => `<div${cls('shell-item', x.plain && 'plain', on.has(String(i)) && 'on')}>${inline(i)}</div>`).join('');
      case 'gap': return '<div class="shell-gap"></div>';
      default: return `<div class="shell-foot">${inline(x.user)}</div>`;
    }
  }).join('')}</aside>`;
  const head = scalar(p.title) ? `<div class="shell-head"><div class="title"><h4>${inline(p.title)}</h4>${scalar(p.desc) ? `<p>${inline(p.desc)}</p>` : ''}</div>${list(p.actions).map(button).join('')}</div>` : '';
  const tabs = list(p.tabs).length ? `<div class="shell-tabs">${list(p.tabs).map(part).map(tab).join('')}</div>` : '';
  const top = `${scalar(p.crumb) ? `<div class="shell-top">${inline(p.crumb)}</div>` : ''}${head}${tabs}`;
  const o = p.overlay;
  const pane = !o ? '' : `<div class="pane-head"><span>${inline(o.title)}</span><span class="muted">✕</span></div><div class="pane-body">${widgets(o.body, c)}</div>${list(o.actions).length ? `<div class="pane-foot">${list(o.actions).map(button).join('')}</div>` : ''}`;
  // 不带外壳：只画一块区域，弹层画成区域里的一个面板
  if (!shell) return `<div class="frame">${bar}${top}<div class="frame-body">${widgets(p.body, c)}${o ? `<div class="pane-box ${o.kind}">${pane}</div>` : ''}</div></div>`;
  const overlay = !o ? '' : `<div class="shell-mask"></div><div class="shell-${o.kind}">${pane}</div>`;
  return `<div class="frame">${bar}<div class="shell"${typeof p.height === 'number' ? ` style="min-height:${p.height}px"` : ''}>${rail}${side}<div class="shell-main">${top}<div class="shell-body">${widgets(p.body, c)}</div>${scalar(shell.footer) ? `<div class="shell-power">${inline(shell.footer)}</div>` : ''}</div>${overlay}</div></div>`;
}

// —— 模块 ——
// 步骤之间的箭头：独立元素，垂直居中，箭头尖正好抵到下一步
const ARROW = '<span class="arrow" aria-hidden="true"><svg viewBox="0 0 36 12"><path d="M5 6H29M24 1.5 29.5 6 24 10.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
const diffLine = (l: string) => l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '';

// 代码块的轻量着色：按语言族标出注释、字符串、关键字、数字和键名，逐行匹配，不依赖外部库。语言取 lang，没写时取标题里的文件扩展名；认不出的语言原样输出
const FAMILY: Record<string, string> = Object.fromEntries(Object.entries({
  conf: 'yaml yml env toml ini conf properties', sh: 'sh bash zsh shell dockerfile makefile', hash: 'py python rb ruby',
  slash: 'js ts jsx tsx mjs cjs go java c h cpp rs rust swift kt kotlin php proto cs dart', json: 'json jsonc json5', sql: 'sql', markup: 'html xml vue svg',
}).flatMap(([f, xs]) => xs.split(' ').map(x => [x, f])));
const STR = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'`;
const NUM = String.raw`(?<n>\b\d[\d_.]*\b)`;
const LONE = String.raw`(?<n>(?<![\w./:-])\d[\d_.]*(?![\w./:-]))`;
const KEYWORDS = 'const|let|var|function|return|if|else|elif|for|while|do|import|export|from|class|new|await|async|type|interface|extends|implements|def|lambda|try|catch|except|finally|throw|raise|func|package|struct|fn|pub|use|match|impl|switch|case|break|continue|yield|static|public|private|void|null|true|false|None|True|False|nil|undefined';
const SQL_WORDS = 'select|from|where|insert|into|values|update|set|delete|create|alter|drop|table|index|view|join|left|right|inner|outer|on|and|or|not|null|primary|key|foreign|references|default|add|column|constraint|unique|if|exists|as|order|group|by|having|limit|offset|begin|commit|rollback|concurrently|returning|distinct|union|case|when|then|else|end|is|in|like|between|true|false';
const SYNTAX: Record<string, RegExp> = {
  conf: new RegExp(String.raw`(?<c>(?<=^|\s)#.*$)|(?<p>(?<=^\s*(?:-\s+)?|[{,]\s*)[\p{L}\p{N}_.-]+(?=\s*(?::(?:\s|$)|=)))|(?<s>${STR})|(?<k>\b(?:true|false|null)\b)|${LONE}`, 'gu'),
  sh: new RegExp(String.raw`(?<c>(?<=^|\s)#.*$)|(?<s>${STR})|(?<k>\b(?:if|then|else|elif|fi|for|do|done|while|case|esac|function|export|return)\b)`, 'g'),
  hash: new RegExp(String.raw`(?<c>(?<=^|\s)#.*$)|(?<s>${STR})|(?<k>\b(?:${KEYWORDS})\b)|${NUM}`, 'g'),
  slash: new RegExp(String.raw`(?<c>(?<!:)\/\/.*$|\/\*.*?\*\/)|(?<s>${STR}|\`[^\`]*\`)|(?<k>\b(?:${KEYWORDS})\b)|${NUM}`, 'g'),
  json: new RegExp(String.raw`(?<c>(?<=^|\s)\/\/.*$)|(?<p>"(?:[^"\\]|\\.)*"(?=\s*:))|(?<s>${STR})|(?<k>\b(?:true|false|null)\b)|${NUM}`, 'g'),
  sql: new RegExp(String.raw`(?<c>--.*$)|(?<s>'(?:[^']|'')*')|(?<k>\b(?:${SQL_WORDS})\b)|${NUM}`, 'gi'),
  markup: new RegExp(String.raw`(?<c><!--.*?-->)|(?<k><\/?[\w:-]+|\/?>)|(?<s>${STR})`, 'g'),
};
const raw = (x: string) => esc(x).replace(/@/g, '&#64;');
function highlight(line: string, family?: string) {
  const re = family ? SYNTAX[family] : undefined;
  if (!re) return raw(line);
  let html = '', last = 0;
  for (const m of line.matchAll(re)) {
    const kind = Object.keys(m.groups!).find(k => m.groups![k] !== undefined)!;
    html += `${raw(line.slice(last, m.index))}<span class="t-${kind}">${raw(m[0])}</span>`;
    last = m.index! + m[0].length;
  }
  return html + raw(line.slice(last));
}
function code(m: Obj) {
  const title = scalar(m.title) ? String(m.title).trim() : '';
  const path = /^[\w./@~-]+$/.test(title);
  const lang = (text(m.lang) ? m.lang.trim() : path ? title.split('/').pop()!.split('.').pop()! : '').toLowerCase();
  const family = m.terminal ? undefined : FAMILY[lang];
  const src = String(m.body).replace(/\n+$/, '').split('\n');
  // 差异写法两种：标记后空一格再写内容（上下文行顶格），或标准 diff（上下文行以空格开头）；去掉标记列后两种都能对齐
  const unified = m.diff && src.some(l => l && !diffLine(l)) && src.every(l => !l || diffLine(l) || l.startsWith(' '));
  let plus = 0, minus = 0;
  const lines = src.map(l => {
    const d = m.diff ? diffLine(l) : '';
    if (d === 'add') plus++; else if (d === 'del') minus++;
    const body = !m.diff ? l : unified ? l.slice(1) : d ? l.slice(l[1] === ' ' ? 2 : 1) : l;
    const cmd = m.terminal && !d && /^\$ /.test(body);
    const inner = cmd ? `<span class="t-pr">$</span>${raw(body.slice(1))}` : highlight(body, family);
    return `<span${cls('ln', d, cmd && 'cmd')}${d ? ` data-m="${d === 'add' ? '+' : '−'}"` : ''}>${inner || ' '}</span>`;
  });
  const meta = [plus ? `<span class="plus">+${plus}</span>` : '', minus ? `<span class="minus">−${minus}</span>` : '', text(m.lang) && !m.terminal ? `<span class="code-lang">${esc(m.lang.trim())}</span>` : ''].join('');
  const head = title || meta ? `<figcaption>${title ? `<span${cls('code-name', path && 'path')}>${inline(title)}</span>` : ''}${meta ? `<span class="code-meta">${meta}</span>` : ''}</figcaption>` : '';
  return `<figure${cls('code', m.diff && 'diff', m.terminal && 'term')}>${head}<pre>${lines.join('\n')}</pre></figure>`;
}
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
    html: m => `<div class="flow">${list(m.steps).map(s => `<div${cls('step', s.tone)}>${scalar(s.who) ? `<div class="who">${inline(s.who)}</div>` : ''}<div class="t">${inline(s.title)}</div>${scalar(s.desc) ? `<div class="d">${inline(s.desc)}</div>` : ''}</div>`).join(ARROW)}</div>`,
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
    html: m => code(m),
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

const sectionNo = (i: number) => String(i + 1).padStart(2, '0');
const checkItems = (data: Obj) => list(data.checklist).flatMap(g => list(g?.items));

export function validate(data: any, outDir: string): { problems: string[]; ctx: Ctx } {
  const c: Ctx = { problems: [], outDir, shells: {}, ids: new Set(['decisions', 'checklist']), anchors: [], seq: 0, used: new Set() };
  if (!obj(data)) { c.problems.push('输入不是对象'); return { problems: c.problems, ctx: c }; }
  need(data, '顶层', c, ['title', 'summary']);
  // 外壳只在方案里声明，不引用外部文件：一份输入就能完整渲染，菜单跟着这份方案一起改
  loadShells(data.shells, c);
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
  const dec = !decisions.length ? '' : `<section class="block" id="decisions"><div class="sec-head"><span class="sec-no">D</span><h2>${open ? '待拍板' : '已定'}</h2></div><div class="decisions">${decisions.map(d => { const done = scalar(d.decided), why = scalar(d.why) ? `<p>${inline(d.why)}</p>` : ''; return `<div class="decision"><span class="id">${esc(d.id)}</span><div><h3 class="q">${inline(d.question)}</h3><div${cls('rec', done && 'done')}><span class="lbl">${done ? '已定' : '推荐'}</span><div><b>${inline(done ? d.decided : d.recommend)}</b>${why}</div></div>${scalar(d.cost) ? `<div class="cost"><span class="lbl">代价</span><div>${inline(d.cost)}</div></div>` : ''}${scalar(d.alt) ? `<div class="cost alt"><span class="lbl">另选</span><div>${inline(d.alt)}</div></div>` : ''}</div></div>`; }).join('')}</div></section>`;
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
  ${scalar(data.notice) ? `<p class="notice">${inline(data.notice)}</p>` : ''}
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
  const outPath = resolve(out), { problems, ctx } = validate(data, dirname(outPath));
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

// 视觉语言与 report.ts 同一套：近白的淡蓝底、白底加一圈浅色细线分区、衬线标题，虚线只标问题与改动；改色板或字体时两处一起改，测试会核对
const CSS = `
:root{color-scheme:light;
  --paper:#fafcff; --ink:#1d2026; --ink2:#50555e; --ink3:#868c96; --line:#c8d0dc; --line2:#dde3ec; --grid:#f0f4fa; --card:#ffffff; --surface:#f1f4f9;
  --accent:#d9480f; --accent-soft:#fff0e6;
  --issue:#c92a2a; --issue-soft:#fff1f1; --change:#2b8a3e; --change-soft:#eaf8ee; --info:#1c5d99; --info-soft:#e9f2fc; --warn:#a8610a; --warn-soft:#fff5dc;
  --lift:0 0 0 1px var(--line),0 6px 18px -14px rgba(29,32,38,.2);
  --mono:ui-monospace,"SF Mono","JetBrains Mono",Menlo,Consolas,monospace;
  --serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",serif;
  --sans:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;
}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.65 var(--sans);
  background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);
  background-size:28px 28px;background-attachment:fixed}
.wrap{max-width:1160px;margin:0 auto;padding:0 20px}
code{font:12px var(--mono);background:rgba(29,32,38,.055);padding:1px 5px;border-radius:4px}
.tag{display:inline-block;font:11.5px/1 var(--sans);padding:4px 8px;border-radius:999px;background:var(--surface);color:var(--ink2);white-space:nowrap}
.tag.ok{background:var(--change-soft);color:var(--change)}
.tag.no{background:var(--issue-soft);color:var(--issue)}
.tag.info{background:var(--info-soft);color:var(--info)}
.muted{color:var(--ink3)}

/* 首屏：分区靠留白和浅色底，不用边框 */
header.hero{padding:56px 20px 22px}
.kicker{font:12px/1 var(--mono);letter-spacing:.1em;color:var(--accent);text-transform:uppercase}
h1{font:700 32px/1.25 var(--serif);margin:12px 0}
h2{font:700 22px/1.3 var(--serif);margin:0}
h3{font:600 15px/1.4 var(--sans);margin:0 0 8px}
.lead{font-size:15.5px;color:var(--ink2);max-width:800px;margin:0}
.notice{margin:14px 0 0;font-size:12.5px;color:var(--ink3)}
.legend{display:flex;flex-wrap:wrap;gap:16px;margin-top:10px;font-size:12.5px;color:var(--ink3)}
.legend i{display:inline-block;width:20px;height:11px;border-radius:3px;vertical-align:-1px;margin-right:6px}
.legend .li{border:1.5px dashed var(--issue);background:var(--issue-soft)}
.legend .lc{border:1.5px dashed var(--change);background:var(--change-soft)}

/* 首屏摘要：提示块，整块浅色底加一个圆标 */
.brief{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-top:22px}
.callout{--c:var(--ink3);--bg:var(--surface);display:grid;grid-template-columns:20px minmax(0,1fr);gap:3px 10px;align-content:start;padding:14px 16px 15px;border-radius:12px;background:var(--bg);border:1px solid color-mix(in srgb,var(--c) 28%,transparent)}
.callout.info{--c:var(--info);--bg:var(--info-soft)}
.callout.warn{--c:var(--warn);--bg:var(--warn-soft)}
.callout.change{--c:var(--change);--bg:var(--change-soft)}
.callout.issue{--c:var(--issue);--bg:var(--issue-soft)}
.callout::before{content:"i";grid-row:1/span 2;width:20px;height:20px;margin-top:1px;border-radius:50%;background:var(--c);color:#fff;font:700 12px/20px var(--serif);text-align:center}
.callout.plain::before{content:"–"}
.callout.warn::before,.callout.issue::before{content:"!"}
.callout.change::before{content:"+"}
.callout h3{grid-column:2;font:600 13.5px/1.6 var(--sans);color:var(--c);margin:0}
.callout.plain h3{color:var(--ink2)}
.callout p{grid-column:2;margin:0;font-size:13px;color:var(--ink2)}
.callout b{color:var(--ink)}

/* 目录 */
nav.toc{position:sticky;top:0;z-index:30;background:rgba(250,252,255,.9);backdrop-filter:blur(8px);border-bottom:1px solid var(--line2)}
nav.toc .wrap{display:flex;gap:2px;overflow-x:auto;padding-top:8px;padding-bottom:8px}
nav.toc a{flex:none;text-decoration:none;font-size:13px;padding:7px 12px;border-radius:999px;color:var(--ink2)}
nav.toc a:hover{background:var(--surface);color:var(--ink)}
nav.toc a b{font:600 12px var(--mono);color:var(--accent);margin-right:6px}

/* 节 */
section.block{padding:46px 0 4px;scroll-margin-top:48px}
main>section.block+section.block{margin-top:36px;padding-top:34px;border-top:1px solid var(--line2)}
.sec-head{display:flex;gap:12px;align-items:baseline;margin-bottom:16px}
.sec-head+.sec-desc{margin-top:-6px}
.sec-no{font:600 13px/1 var(--mono);color:var(--accent)}
.sec-desc{color:var(--ink2);max-width:840px;margin:0 0 16px}
.mod+.mod{margin-top:18px}
.compare .mod+.mod{margin-top:14px}
.prose{max-width:840px;color:var(--ink2);margin:0}
.scene-note{margin-top:12px;padding:10px 14px;border-radius:10px;background:var(--surface);border:1px solid var(--line2);font-size:13px;color:var(--ink2)}
.scene-note.issue{background:var(--issue-soft);border:1px solid color-mix(in srgb,var(--issue) 28%,transparent)}
.scene-note.change{background:var(--change-soft);border:1px solid color-mix(in srgb,var(--change) 28%,transparent)}
.scene-note.info{background:var(--info-soft);border:1px solid color-mix(in srgb,var(--info) 28%,transparent)}

/* 待拍板：开放列表，不套外框；推荐和代价各占一条色带 */
.decision{display:grid;grid-template-columns:40px minmax(0,1fr);padding:20px 0}
.decision:first-child{padding-top:8px}
.decision+.decision{border-top:1px solid var(--line)}
.decision .id{font:600 13px/1.95 var(--mono);color:var(--accent)}
.decision .q{font:600 16.5px/1.5 var(--sans);margin:0 0 12px}
.decision .rec,.decision .cost{display:grid;grid-template-columns:46px minmax(0,1fr);gap:12px;align-items:baseline;padding:11px 14px;border-radius:10px}
.decision .cost{margin-top:8px}
.decision .lbl{font:600 11.5px/1 var(--sans);padding:5px 0;border-radius:999px;text-align:center;color:#fff}
.decision .rec{background:var(--change-soft);border:1px solid color-mix(in srgb,var(--change) 28%,transparent)}
.decision .rec .lbl{background:var(--change)}
.decision .rec b{display:block;font:600 16px/1.5 var(--sans)}
.decision .rec p{margin:3px 0 0;font-size:13px;color:var(--ink2)}
.decision .rec.done{background:var(--info-soft);border:1px solid color-mix(in srgb,var(--info) 28%,transparent)}
.decision .rec.done .lbl{background:var(--info)}
.decision .cost{background:var(--warn-soft);border:1px solid color-mix(in srgb,var(--warn) 28%,transparent)}
.decision .cost .lbl{background:var(--warn)}
.decision .cost>div{font-size:14px;font-weight:500}
.decision .cost.alt{background:none;border:0;padding-top:2px;padding-bottom:0}
.decision .cost.alt .lbl{background:var(--surface);color:var(--ink2)}
.decision .cost.alt>div{font-size:13px;font-weight:400;color:var(--ink2)}

/* 通用表：白底无外框，行间细线；推荐列或改动格 .pick，问题格 .bad */
table.sheet{width:100%;border-collapse:separate;border-spacing:0;background:var(--card);border-radius:12px;box-shadow:var(--lift);overflow:hidden}
.sheet th,.sheet td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--line2);font-size:13px;vertical-align:top}
.sheet thead th{font:600 12px/1.5 var(--sans);color:var(--ink2);background:var(--surface);border-bottom:1px solid var(--line)}
.sheet th+th,.sheet th+td,.sheet td+td{border-left:1px solid var(--line2)}
.sheet tbody th{font-weight:600;white-space:nowrap;width:1%}
.sheet tbody tr:last-child>*{border-bottom:0}
.sheet .pick{background:var(--change-soft)}
.sheet thead .pick{color:var(--change);background:var(--change-soft)}
.sheet .bad{background:var(--issue-soft)}
.sheet thead th small{display:block;font-weight:400;color:var(--ink3)}

/* 关键数字 */
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));padding:14px 0;background:var(--card);border-radius:12px;box-shadow:var(--lift)}
.fact{padding:2px 22px;border-left:1px solid var(--line2)}
.fact:first-child{border-left:0}
.fact .l{font-size:12px;color:var(--ink3)}
.fact .v{font:700 26px/1.3 var(--serif);margin-top:2px}
.fact .n{font-size:12.5px;color:var(--ink2)}

/* 流程：步骤之间是独立的箭头，始终落在两步正中 */
.flow{display:flex;align-items:stretch}
.flow .step{flex:1;min-width:0;background:var(--card);border-radius:12px;padding:14px 16px;box-shadow:var(--lift)}
.flow .arrow{flex:none;width:36px;align-self:center;color:var(--ink3)}
.flow .arrow svg{display:block;width:36px;height:12px}
.flow .step.new{background:var(--change-soft);box-shadow:none;border:1.5px dashed var(--change)}
.flow .step.issue{background:var(--issue-soft);box-shadow:none;border:1.5px dashed var(--issue)}
.flow .step.end{background:var(--ink);color:#fff;box-shadow:none}
.flow .who{font-size:12px;line-height:1;color:var(--ink3);margin-bottom:8px}
.flow .t{font:700 15px/1.4 var(--serif);margin-bottom:4px}
.flow .d{font-size:12.5px;color:var(--ink2)}
.flow .step.end .who{color:#b6bcc6}
.flow .step.end .d{color:#d5dae2}

/* 分层图 */
.layers{display:grid;gap:10px}
.layer{display:grid;grid-template-columns:64px 1fr;gap:12px}
.layer>.name{display:flex;align-items:center;font-size:12px;color:var(--ink3)}
.layer>.nodes{display:flex;flex-wrap:wrap;gap:10px}
.node{flex:1;min-width:160px;background:var(--card);border-radius:12px;padding:11px 14px;box-shadow:var(--lift);color:inherit;text-decoration:none}
a.node:hover{box-shadow:0 0 0 1px rgba(29,32,38,.12),0 10px 26px -14px rgba(29,32,38,.3)}
.node b{display:block;font:700 14.5px/1.4 var(--serif)}
.node span{font-size:12.5px;color:var(--ink2)}
.node.new{background:var(--change-soft);box-shadow:none;border:1.5px dashed var(--change)}
.node.gone{background:var(--issue-soft);box-shadow:none;border:1.5px dashed var(--issue)}
.node.end{background:var(--ink);color:#fff;box-shadow:none}
.node.end span{color:#d5dae2}

/* 时序图：--n 为参与方数量，消息用 --a、--b 指定起止列 */
.seq{--n:4;border-radius:12px;padding-bottom:18px;box-shadow:var(--lift);
  background:var(--card) linear-gradient(90deg,transparent calc(50% - .5px),var(--line2) calc(50% - .5px),var(--line2) calc(50% + .5px),transparent calc(50% + .5px)) 0 0/calc(100%/var(--n)) 100%}
.seq-row{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr))}
.seq-head>div{text-align:center;padding:14px 6px 6px}
.seq-head b{display:inline-block;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:6px 12px;font:600 12.5px/1.3 var(--sans)}
.msg{grid-column:var(--a)/calc(var(--b) + 1);padding:10px calc(100%/(2*(var(--b) - var(--a) + 1))) 0;text-align:center;font-size:12.5px}
.msg span{display:inline-block;background:var(--card);padding:0 6px;color:var(--ink2)}
.msg i{display:block;position:relative;border-top:1.5px solid var(--ink2);margin-top:3px}
.msg i::after{content:"";position:absolute;top:-5.5px;right:-1px;border:5px solid transparent;border-left:8px solid var(--ink2);border-right:0}
.msg.back i::after{right:auto;left:-1px;border-left:0;border-right:8px solid var(--ink2)}
.msg.new span{color:var(--change);font-weight:600}
.msg.new i{border-top:2px dashed var(--change)}
.msg.new i::after{border-left-color:var(--change)}
.msg.new.back i::after{border-right-color:var(--change)}
.seq-note{grid-column:var(--a);padding:10px 12px 0;text-align:center}
.seq-note span{display:inline-block;background:var(--surface);border-radius:999px;padding:4px 10px;font-size:12px;color:var(--ink2)}

/* 关系图：节点按列排，连线由脚本画 */
.graph{position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:0 104px;align-items:center;padding:36px 0 40px}
.graph-col{display:flex;flex-direction:column;gap:30px;justify-content:center}
.gnode{position:relative;z-index:1;background:var(--card);border-radius:12px;padding:11px 14px;box-shadow:var(--lift)}
.gnode b{display:block;font:700 14.5px/1.4 var(--serif)}
.gnode span{font-size:12.5px;color:var(--ink2)}
.gnode.new{background:var(--change-soft);box-shadow:none;border:1.5px dashed var(--change)}
.gnode.gone{background:var(--issue-soft);box-shadow:none;border:1.5px dashed var(--issue)}
.gnode.end{background:var(--ink);color:#fff;box-shadow:none}
.gnode.end span{color:#d5dae2}
svg.graph-lines{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.graph-lines path{fill:none;stroke:var(--ink2);stroke-width:1.5}
.graph-lines marker path{fill:context-stroke;stroke:none}
.graph-lines path.new{stroke:var(--change);stroke-width:2;stroke-dasharray:6 4}
.graph-lines path.gone{stroke:var(--issue);stroke-width:2;stroke-dasharray:6 4}
.graph-lines text{font:12px var(--sans);fill:var(--ink2);text-anchor:middle;paint-order:stroke;stroke:var(--paper);stroke-width:5px;stroke-linejoin:round}
.graph-lines text.new{fill:var(--change);font-weight:600}
.graph-lines text.gone{fill:var(--issue);font-weight:600}
.graph-lines text.side{text-anchor:start}

/* 左右对比 */
.compare{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:22px;align-items:start}
.col-label{font:600 12.5px/1 var(--sans);margin:0 0 10px;display:flex;gap:8px;align-items:center}
.col-label.before{color:var(--issue)}
.col-label.after{color:var(--change)}
.col-label span{font-weight:400;color:var(--ink2)}
.notes{margin-top:14px}
.note{display:grid;grid-template-columns:22px 1fr;gap:8px;margin-bottom:8px;font-size:13px;color:var(--ink2)}
.note b{color:var(--ink)}
.pin{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;color:#fff;font:700 11px/1 var(--mono);flex:none;background:var(--accent)}
.note.issue .pin{background:var(--issue)}
.note.change .pin{background:var(--change)}

/* 代码与终端 */
figure.code{margin:0;background:var(--card);border-radius:10px;box-shadow:var(--lift);overflow:hidden}
figure.code>figcaption{display:flex;align-items:center;gap:12px;min-height:34px;padding:5px 14px;background:var(--surface);border-bottom:1px solid var(--line2);font-size:12px;line-height:1.5;color:var(--ink2)}
.code-name{font-weight:600;min-width:0;overflow-wrap:anywhere}
.code-name.path{font:500 12px/1.5 var(--mono)}
.code-name code{background:none;padding:0}
.code-meta{margin-left:auto;display:flex;gap:10px;align-items:center;flex:none;font:600 11px/1 var(--mono)}
.code-meta .plus{color:var(--change)}
.code-meta .minus{color:var(--issue)}
.code-lang{color:var(--ink3);font-weight:500;letter-spacing:.06em;text-transform:uppercase}
figure.code>pre{margin:0;padding:12px 0;font:12.5px/1.75 var(--mono);color:var(--ink);overflow-x:auto;white-space:pre;tab-size:2}
figure.code .ln{display:inline-block;min-width:100%;padding:0 16px}
figure.code.diff .ln{padding-left:0}
figure.code.diff .ln::before{content:attr(data-m);display:inline-block;width:34px;text-align:center;font-weight:600;user-select:none}
figure.code .add{background:var(--change-soft);box-shadow:inset 3px 0 0 var(--change)}
figure.code .add::before{color:var(--change)}
figure.code .del{background:var(--issue-soft);box-shadow:inset 3px 0 0 var(--issue);color:var(--ink2)}
figure.code .del::before{color:var(--issue)}
.t-c{color:var(--ink3)}
.t-s,.t-n{color:var(--warn)}
.t-k{color:var(--info)}
.t-p{font-weight:600}
figure.code.term{background:var(--ink);box-shadow:none}
figure.code.term>figcaption{background:#2a2e37;border-bottom-color:#383d48;color:#b4bac5}
figure.code.term>pre{color:#a9b0bc}
figure.code.term .cmd{color:#f4f5f7}
figure.code.term .t-pr{color:#69db7c;user-select:none}
figure.code.term .add{background:rgba(43,138,62,.28);color:#b2f2bb}
figure.code.term .del{background:rgba(201,42,42,.28);color:#ffc9c9}

/* 阶段：时间轴，圆点在轴上；难撤回的阶段用问题色 */
.phases{display:grid;gap:0 28px}
.phase{position:relative;padding-top:24px}
.phases:not(.rows) .phase+.phase{padding-left:20px;border-left:1px solid var(--line2);margin-left:-8px}
.phases:not(.rows) .phase+.phase::after{left:20px}
.phases:not(.rows) .phase+.phase::before{left:20px}
.phase::before{content:"";position:absolute;top:5px;left:0;right:-28px;border-top:2px solid var(--line2)}
.phase:last-child::before{right:0}
.phase::after{content:"";position:absolute;top:0;left:0;width:12px;height:12px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 4px var(--paper)}
.phase.hard::after{background:var(--issue)}
.phase .no{font:600 12px/1 var(--mono);color:var(--accent)}
.phase.hard .no{color:var(--issue)}
.phase h3{font:700 16px/1.4 var(--serif);margin:8px 0 10px}
.phase dl{display:grid;grid-template-columns:36px minmax(0,1fr);gap:6px 10px;margin:0;font-size:13px}
.phase dt{font-size:12px;line-height:1.8;color:var(--ink3)}
.phase dd{margin:0;color:var(--ink2)}
.phase .flag{float:right;margin-left:6px;font:600 11px/1 var(--sans);padding:4px 8px;border-radius:999px;color:var(--issue);background:var(--issue-soft)}
.phase .flag.gate{color:var(--info);background:var(--info-soft)}
.phases.rows{grid-template-columns:minmax(0,1fr);gap:0}
.phases.rows .phase{display:grid;grid-template-columns:210px minmax(0,1fr);gap:2px 20px;align-items:start;padding:14px 0 18px 28px}
.phases.rows .phase::before{top:0;bottom:0;left:5px;right:auto;border-top:0;border-left:2px solid var(--line2)}
.phases.rows .phase::after{top:16px}
.phases.rows .phase>*{grid-column:1;justify-self:start}
.phases.rows .phase>.flag{float:none;margin:0 0 6px}
.phases.rows .phase>h3{margin:6px 0 0}
.phases.rows .phase>dl{grid-column:2;grid-row:1/span 5;justify-self:stretch;grid-template-columns:36px minmax(0,1fr) 36px minmax(0,1fr) 36px minmax(0,1fr)}

/* 折叠、截图 */
details.fold{background:var(--surface);border:1px solid var(--line);border-radius:10px}
details.fold summary{cursor:pointer;padding:10px 14px;font-size:13px;color:var(--ink2)}
details.fold .fold-body{padding:2px 14px 14px}
figure.shot{margin:0}
.shot img{display:block;max-width:100%;border-radius:12px;box-shadow:var(--lift)}
.shot figcaption{margin-top:8px;font-size:13px;color:var(--ink2)}

/* 页面线框：窗口保留一圈细线，里面的控件用细线和浅色底 */
.frame{background:var(--card);border-radius:12px;box-shadow:0 0 0 1px var(--line),0 12px 30px -18px rgba(29,32,38,.25);overflow:hidden}
.frame-bar{display:flex;align-items:center;gap:10px;padding:8px 12px;font-size:12px;line-height:1;color:var(--ink2);background:var(--surface);border-bottom:1px solid var(--line2)}
.frame-bar .url{flex:1;background:var(--card);border-radius:6px;padding:6px 9px;font-family:var(--mono);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.frame-bar .app{font-weight:600;color:var(--ink)}
.frame-body{padding:14px}
.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.toolbar .grow{flex:1}
.btn{font:12.5px/1 var(--sans);border:1px solid var(--line);background:#fff;color:var(--ink);padding:7px 11px;border-radius:6px;white-space:nowrap}
.btn.primary{background:var(--ink);border-color:var(--ink);color:#fff}
.btn.danger{border-color:color-mix(in srgb,var(--issue) 45%,transparent);color:var(--issue)}
.input{font:12.5px var(--sans);border:1px solid var(--line);border-radius:6px;padding:6px 9px;background:#fff;color:var(--ink3);min-width:0}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{font:12px/1 var(--sans);border:1px solid var(--line);background:#fff;padding:6px 10px;border-radius:999px;color:var(--ink2)}
.chip.on{border-color:var(--ink);color:var(--ink);background:var(--surface);font-weight:600}
.tablewrap{overflow-x:auto;border:1px solid var(--line2);border-radius:8px}
table.wf{border-collapse:collapse;width:100%;min-width:420px;background:#fff}
table.wf th,table.wf td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line2);font-size:12.5px}
table.wf th{font-weight:600;color:var(--ink3);background:var(--surface);white-space:nowrap}
table.wf tr:last-child td{border-bottom:0}
.shell{position:relative;display:flex;min-height:320px;background:#fff;font-size:12.5px}
.shell>aside{flex:none}
.shell-side{width:196px;border-right:1px solid var(--line2);background:#f7f9fc;padding:12px 10px;display:flex;flex-direction:column;gap:1px}
.shell-rail{width:54px;border-right:1px solid var(--line2);background:#eef2f7;padding:12px 0;display:flex;flex-direction:column;align-items:center;gap:12px}
.shell-rail .ri{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:10px;line-height:1;color:var(--ink3)}
.shell-rail .ri i{display:block;width:22px;height:22px;border:1px solid var(--line);border-radius:6px;background:#fff}
.shell-rail .ri.on{color:var(--ink);font-weight:600}
.shell-rail .ri.on i{background:var(--ink);border-color:var(--ink)}
.shell-rail .gap{flex:1;min-height:6px}
.shell-brand{display:flex;align-items:center;gap:6px;font:700 13.5px/1.2 var(--serif);padding:2px 6px 12px}
.shell-back{padding:0 8px 8px;color:var(--ink2)}
.shell-switch{position:relative;display:flex;flex-direction:column;gap:2px;margin:0 2px 6px;padding:7px 26px 7px 9px;border:1px solid var(--line);border-radius:6px;background:#fff;font-weight:600}
.shell-switch small{font:400 11px var(--mono);color:var(--ink3)}
.shell-switch::after{content:"⇅";position:absolute;right:9px;top:7px;color:var(--ink3);font-weight:400}
.shell-gap{flex:1;min-height:18px}
.shell-power{padding:10px 18px 14px;font-size:11.5px;color:var(--ink3)}
.shell-brand small{font:400 11.5px var(--sans);color:var(--ink3)}
.shell-group{font-size:11.5px;line-height:1;color:var(--ink3);padding:12px 8px 5px}
.shell-item{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;color:var(--ink2);white-space:nowrap}
.shell-item::before{content:"";flex:none;width:12px;height:12px;border:1px solid var(--line);border-radius:3px}
.shell-item.plain::before{display:none}
.shell-item.on{background:#e7ecf3;color:var(--ink);font-weight:600}
.shell-item.on::before{background:var(--ink);border-color:var(--ink)}
.shell-foot{margin-top:auto;display:flex;align-items:center;gap:8px;padding:12px 6px 2px;border-top:1px solid var(--line2);color:var(--ink2)}
.shell-foot::before{content:"";flex:none;width:22px;height:22px;border-radius:50%;background:#e7ecf3}
.shell-main{flex:1;display:flex;flex-direction:column;min-width:0}
.shell-top{display:flex;align-items:center;gap:10px;padding:9px 18px;border-bottom:1px solid var(--line2);color:var(--ink3);background:#fff}
.shell-top b{color:var(--ink);font-weight:600}
.shell-head{display:flex;align-items:flex-start;gap:12px;padding:16px 18px 0;background:#fff}
.shell-head .title{flex:1;min-width:0}
.shell-head h4{font:700 17px/1.3 var(--serif);margin:0}
.shell-head p{margin:3px 0 0;color:var(--ink3)}
.shell-tabs{display:flex;gap:18px;margin:12px 18px 0;border-bottom:1px solid var(--line2);background:#fff}
.shell-tabs span{padding:0 1px 8px;color:var(--ink2)}
.shell-tabs span.on{color:var(--ink);font-weight:600;box-shadow:inset 0 -2px 0 var(--ink)}
.shell-tabs .pin{padding:0;color:#fff}
.shell-body{flex:1;padding:14px 18px 18px;min-width:0}
.frame>.shell-head{padding-bottom:12px}
.frame>.shell-tabs{margin:0;padding:0 18px}
.shell:has(>.shell-drawer),.shell:has(>.shell-dialog){min-height:480px}
.shell-mask{position:absolute;inset:0;background:rgba(29,32,38,.2);z-index:3}
.shell-drawer,.shell-dialog{position:absolute;z-index:4;background:#fff;display:flex;flex-direction:column}
.shell-drawer{top:0;right:0;bottom:0;width:min(440px,55%);box-shadow:-18px 0 40px -24px rgba(29,32,38,.4)}
.shell-dialog{top:56px;left:50%;transform:translateX(-50%);width:min(460px,70%);border-radius:12px;box-shadow:0 24px 50px -24px rgba(29,32,38,.5)}
.pane-box{max-width:460px;margin-inline:auto;background:#fff;border-radius:12px;box-shadow:0 0 0 1px var(--line2),0 18px 40px -24px rgba(29,32,38,.4)}
.pane-box.drawer{margin-right:0}
.pane-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--line2);font-weight:600}
.pane-body{flex:1;padding:14px 16px}
.pane-foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 16px;border-top:1px solid var(--line2)}
.shell-ghost{border:1px dashed var(--line);border-radius:8px;padding:10px;color:var(--ink3);background:repeating-linear-gradient(-45deg,#fff,#fff 6px,#f7f9fc 6px,#f7f9fc 12px)}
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
.wswitch{display:inline-block;position:relative;width:30px;height:16px;border-radius:999px;background:var(--line);vertical-align:-3px;margin-right:8px}
.wswitch::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff}
.wswitch.on{background:var(--ink)}
.wswitch.on::after{left:auto;right:2px}
.wlist{border:1px solid var(--line2);border-radius:8px;background:#fff}
.wlist>div{display:flex;gap:10px;align-items:center;padding:9px 11px;border-bottom:1px solid var(--line2)}
.wlist>div:last-child{border-bottom:0}
.wlist .main{flex:1;min-width:0}
.wlist .main b{display:block;font-weight:600}
.wlist .main span{font-size:12px;color:var(--ink3)}
.wlist .meta{font-size:12px;color:var(--ink3);white-space:nowrap}
.wkv{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:0;font-size:12.5px}
.wkv dt{color:var(--ink3)}
.wkv dd{margin:0}
.walert{padding:9px 12px;border-radius:8px;background:var(--surface);font-size:12.5px;color:var(--ink2)}
.walert.ok{background:var(--change-soft);color:var(--change)}
.walert.no{background:var(--issue-soft);color:var(--issue)}
.walert.info{background:var(--info-soft);color:var(--info)}
.wempty{padding:26px 12px;text-align:center;color:var(--ink3);border:1px dashed var(--line);border-radius:8px}
.wempty>div{margin-top:10px}

/* 标注：问题红虚线、改动绿虚线，编号对应旁注。虚线只用在这里和新增、移除的节点上 */
.mk{position:relative;border:1.5px dashed;border-radius:8px;padding:6px}
.mk.issue{border-color:var(--issue);background:var(--issue-soft)}
.mk.change{border-color:var(--change);background:var(--change-soft)}
.mk>.pin{position:absolute;top:-11px;left:-11px}
.mk.issue>.pin{background:var(--issue)}
.mk.change>.pin{background:var(--change)}
.mk>*+*{margin-top:8px}
.mki{position:relative;outline:1.5px dashed var(--change);outline-offset:3px}
.mki.issue{outline-color:var(--issue)}
.mki>.pin{position:absolute;top:-15px;left:-13px;width:18px;height:18px}
.mki.issue>.pin{background:var(--issue)}
.mki.change>.pin{background:var(--change)}

/* 页面全景：整页图按操作顺序纵向排列，流程线从触发元素连到下一步 */
.journey-scroll{overflow-x:auto;padding-bottom:6px}
.journey{position:relative;min-width:980px;padding:4px 48px 4px 4px;display:flex;flex-direction:column;gap:32px}
.journey>figure{margin:0}
.journey figcaption{display:flex;align-items:center;gap:8px;margin-bottom:10px;font-size:13px;color:var(--ink2)}
.journey figcaption b{color:var(--ink)}
.journey svg.flow-lines{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;z-index:5}
.flow-lines path{fill:none;stroke:var(--accent);stroke-width:1.75;stroke-dasharray:6 4}
.flow-lines marker path{fill:var(--accent);stroke:none}
[data-go]{outline:2px solid var(--accent);outline-offset:2px}
.step-pin{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--accent);color:#fff;font:700 11px/1 var(--mono)}

/* 验收清单：验收报告按 data-check-id 核对覆盖 */
.checklist{width:100%;border-collapse:separate;border-spacing:0;background:var(--card);border-radius:12px;box-shadow:var(--lift);overflow:hidden}
.checklist th,.checklist td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--line2);font-size:13px;vertical-align:top}
.checklist thead th{font:600 12px/1.5 var(--sans);color:var(--ink2);background:var(--surface);border-bottom:1px solid var(--line)}
.checklist tbody tr:last-child td{border-bottom:0}
.checklist .group td{background:#f7f9fc;font-weight:600}
.checklist .id{font:600 12.5px/1.7 var(--mono);color:var(--accent);white-space:nowrap}
.checklist td:last-child,.checklist th:last-child{white-space:nowrap}
.edge{display:inline-block;margin-left:4px;font:600 11px/1 var(--sans);padding:3px 7px;border-radius:999px;color:var(--issue);background:var(--issue-soft)}

footer{padding:40px 0 56px;color:var(--ink3);font-size:12px}

/* 部件间距放在最后，盖过各部件自带的外边距 */
.frame-body>*+*,.shell-body>*+*,.pane-body>*+*,.wcols>div>*+*{margin-top:10px}
`;

if (import.meta.main) process.exit(main(process.argv.slice(2)));
