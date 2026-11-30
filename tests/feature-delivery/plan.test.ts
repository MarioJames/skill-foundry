import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { MODULES, WIDGETS } from '../../skills/feature-delivery/scripts/plan';

const SKILL = resolve(import.meta.dir, '../../skills/feature-delivery');
const CLI = join(SKILL, 'scripts/plan.ts'), REPORT = join(SKILL, 'scripts/report.ts');
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'feature-delivery-plan-')); dirs.push(root);
  mkdirSync(join(root, 'reports'), { recursive: true });
  return root;
}
function exec(cli: string, input: string, out: string) {
  const r = Bun.spawnSync({ cmd: [process.execPath, cli, 'render', '--input', input, '--out', out], stdout: 'pipe', stderr: 'pipe' });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString(), html: existsSync(out) ? readFileSync(out, 'utf8') : '' };
}
function run(root: string, data: unknown, name = 'plan.json') {
  const input = join(root, name);
  writeFileSync(input, typeof data === 'string' ? data : JSON.stringify(data));
  return exec(CLI, input, join(root, 'reports/plan.html'));
}
const problems = (r: { err: string }): string[] => JSON.parse(r.err).problems;
const item = (over = {}) => ({ id: 'A1', action: '点击筛选', expect: '只显示 1 条', verify: '浏览器', ...over });
const plan = (modules: unknown[], over = {}) => ({ title: '方案', summary: '一句话方案', sections: [{ title: '第一节', modules }], checklist: [{ group: '01 · 主路径', items: [item()] }], ...over });
const shell = { brand: '示例商城', menu: [{ group: '交易', items: ['订单管理'] }] };

describe('方案与设计文档的声明式渲染', () => {
  test('两份示例都能渲染，并且覆盖全部模块和页面部件', () => {
    const root = workspace(), seen = new Set<string>(), widgets = new Set<string>();
    for (const name of ['plan-example.yaml', 'design-example.yaml']) {
      const r = exec(CLI, join(SKILL, 'assets', name), join(root, `reports/${name}.html`));
      expect([name, r.code, r.err]).toEqual([name, 0, '']);
      for (const k of Object.keys(JSON.parse(r.out).modules)) seen.add(k);
      const raw = readFileSync(join(SKILL, 'assets', name), 'utf8');
      for (const k of Object.keys(WIDGETS)) if (new RegExp(`- type: ${k}\\b`).test(raw)) widgets.add(k);
      expect(r.html).toContain('data-check-id="A5"');
      expect(r.html).not.toContain('undefined');
    }
    // html 是兜底模块、image 要真实文件，示例里不示范；cols、tabs、buttons、list、text 这几个部件由下面的用例覆盖
    expect([...seen].sort()).toEqual(Object.keys(MODULES).filter(k => !['html', 'image'].includes(k)).sort());
    expect([...widgets]).toEqual(expect.arrayContaining(Object.keys(WIDGETS).filter(k => !['cols', 'tabs', 'buttons', 'list', 'text'].includes(k))));
  });

  test('模块参考写到了每一种模块和部件', () => {
    const doc = readFileSync(join(SKILL, 'references/plan-modules.md'), 'utf8');
    for (const k of [...Object.keys(MODULES), ...Object.keys(WIDGETS)]) expect([k, doc.includes(`\`${k}\``)]).toEqual([k, true]);
  });

  test('一屏方案不出目录，三节起才有；待拍板全部已定时标题改为已定', () => {
    const root = workspace();
    const one = run(root, plan([{ type: 'text', body: '正文' }], { decisions: [{ id: 'D1', question: '留不留？', recommend: '不留', cost: '要补装一次' }] }));
    expect(one.code).toBe(0);
    expect(one.html).not.toContain('<nav class="toc">');
    expect(one.html).toContain('<h2>待拍板</h2>'); expect(one.html).toContain('<div class="rec"><span class="lbl">推荐</span><div><b>不留</b></div></div><div class="cost"><span class="lbl">代价</span><div>要补装一次</div></div>');
    const sections = [1, 2, 3].map(i => ({ title: `第 ${i} 节：说明`, modules: [{ type: 'text', body: '正文' }] }));
    const three = run(root, plan([], { sections, decisions: [{ id: 'D1', question: '留不留？', decided: '不留' }] }));
    expect(three.html).toContain('<nav class="toc">'); expect(three.html).toContain('<b>02</b>第 2 节</a>');
    expect(three.html).toContain('<h2>已定</h2>'); expect(three.html).toContain('<div class="rec done"><span class="lbl">已定</span><div><b>不留</b></div></div>');
  });

  test('首屏摘要画成提示块：语气默认按位置，可逐项改', () => {
    const r = run(workspace(), plan([{ type: 'text', body: 'x' }], { brief: { 影响范围: '**auth** 改读写', 这次不做: '不迁旧会话', 回滚: { text: '改配置切回', tone: 'change' } } }));
    expect([r.code, r.err]).toEqual([0, '']);
    expect(r.html).toContain('<div class="callout info"><h3>影响范围</h3><p><b>auth</b> 改读写</p></div><div class="callout plain"><h3>这次不做</h3>');
    expect(r.html).toContain('<div class="callout change"><h3>回滚</h3><p>改配置切回</p></div>');
    expect(problems(run(workspace(), plan([{ type: 'text', body: 'x' }], { brief: { 回滚: { text: '切回', tone: 'red' } } }))).some(p => p.includes('brief.回滚.tone'))).toBe(true);
  });

  test('行内写法转成标记，其余文本转义，邮箱的 @ 写成实体', () => {
    const r = run(workspace(), plan([{ type: 'text', body: '`sid` **加粗** [[ok:改]] [[不改]] <script>x</script> ops@example.com' }]));
    expect(r.html).toContain('<code>sid</code> <b>加粗</b> <span class="tag ok">改</span> <span class="tag">不改</span> &lt;script&gt;x&lt;/script&gt; ops&#64;example.com');
  });

  test('表格的推荐列整列高亮，单元格可单独标问题；代码块按首字符标增删、终端标出命令行', () => {
    const r = run(workspace(), plan([
      { type: 'table', columns: ['', { name: 'A', sub: '推荐', pick: true }, 'B'], rows: [['回滚', '秒级', { text: '要停机', tone: 'bad' }]] },
      { type: 'code', diff: true, body: 'A=1\n- B=2\n+ B=3\n' },
      { type: 'code', terminal: true, body: '$ ls' },
    ]));
    expect(r.code).toBe(0);
    expect(r.html).toContain('<th class="pick">A<small>推荐</small></th>');
    expect(r.html).toContain('<tr><th>回滚</th><td class="pick">秒级</td><td class="bad">要停机</td></tr>');
    expect(r.html).toContain('<figure class="code diff"><figcaption><span class="code-meta"><span class="plus">+1</span><span class="minus">−1</span></span></figcaption><pre><span class="ln">A=1</span>\n<span class="ln del" data-m="−">B=2</span>\n<span class="ln add" data-m="+">B=3</span></pre></figure>');
    expect(r.html).toContain('<figure class="code term"><pre><span class="ln cmd"><span class="t-pr">$</span> ls</span></pre></figure>');
  });

  test('代码块按语言着色：语言取 lang 或标题的扩展名，认不出时原样输出；标准 diff 的上下文行去掉占位空格', () => {
    const r = run(workspace(), plan([
      { type: 'code', title: 'auth-service/.env', body: 'REDIS_URL=redis://auth-redis:6379/0  # 新增\nSESSION_TTL=604800' },
      { type: 'code', title: '查询', lang: 'sql', body: "select 1 from t where a = 'x' -- 注" },
      { type: 'code', title: 'src/a.ts', body: 'const u = "http://x/y"; // 说明 <b>' },
      { type: 'code', title: '说明 a.ts', body: 'const a = 1 // x' },
      { type: 'code', lang: 'yaml', diff: true, body: ' a:\n-  b: 1\n+  b: 2' },
    ]));
    expect([r.code, r.err]).toEqual([0, '']);
    expect(r.html).toContain('<figcaption><span class="code-name path">auth-service/.env</span></figcaption><pre><span class="ln"><span class="t-p">REDIS_URL</span>=redis://auth-redis:6379/0  <span class="t-c"># 新增</span></span>\n<span class="ln"><span class="t-p">SESSION_TTL</span>=<span class="t-n">604800</span></span></pre>');
    expect(r.html).toContain('<span class="code-name">查询</span><span class="code-meta"><span class="code-lang">sql</span></span></figcaption><pre><span class="ln"><span class="t-k">select</span> <span class="t-n">1</span> <span class="t-k">from</span> t <span class="t-k">where</span> a = <span class="t-s">&#39;x&#39;</span> <span class="t-c">-- 注</span></span>');
    expect(r.html).toContain('<span class="t-k">const</span> u = <span class="t-s">&quot;http://x/y&quot;</span>; <span class="t-c">// 说明 &lt;b&gt;</span>');
    expect(r.html).toContain('<span class="code-name">说明 a.ts</span></figcaption><pre><span class="ln">const a = 1 // x</span>');
    expect(r.html).toContain('<pre><span class="ln"><span class="t-p">a</span>:</span>\n<span class="ln del" data-m="−">  <span class="t-p">b</span>: <span class="t-n">1</span></span>\n<span class="ln add" data-m="+">  <span class="t-p">b</span>: <span class="t-n">2</span></span></pre>');
  });

  test('时序图按参与方位置算方向，关系图把边交给页面脚本', () => {
    const r = run(workspace(), plan([
      { type: 'sequence', actors: ['甲', '乙', '丙'], steps: [{ from: '甲', to: '丙', text: '去' }, { from: '丙', to: '乙', text: '回', tone: 'new' }, { note: '完成', at: '乙' }] },
      { type: 'graph', nodes: [{ id: 'a', col: 1, title: '起' }, { id: 'b', col: 2, title: '止', tone: 'new' }], edges: [{ from: 'a', to: 'b', label: '切换', tone: 'new' }] },
    ]));
    expect(r.code).toBe(0);
    expect(r.html).toContain('<div class="msg" style="--a:1;--b:3"><span>去</span>');
    expect(r.html).toContain('<div class="msg new back" style="--a:2;--b:3"><span>回</span>');
    expect(r.html).toContain('class="seq-note" style="--a:2"');
    expect(r.html).toContain('data-edges="[{&quot;from&quot;:&quot;a&quot;,&quot;to&quot;:&quot;b&quot;,&quot;label&quot;:&quot;切换&quot;,&quot;tone&quot;:&quot;new&quot;}]"');
    expect(r.html).toContain('<script>');
    expect(run(workspace(), plan([{ type: 'text', body: '无连线' }])).html).not.toContain('<script>');
  });

  test('页面块：外壳按名字引用，当前菜单高亮，部件带标注、跳转和弹层', () => {
    const page = {
      type: 'page', app: '商家后台', url: '/orders', shell: 'merchant', active: '订单管理', title: '订单列表', actions: [{ text: '新建', primary: true }], tabs: [{ text: '全部', on: true }, '草稿'],
      body: [
        { type: 'tabs', items: [{ text: '列表', on: true }, '看板'] },
        { type: 'cols', widths: '2fr 1fr', cols: [[{ type: 'list', items: [{ title: 'SO-1', desc: '李**', tag: '[[no:退款失败]]', meta: '2 分钟前' }] }], [{ type: 'text', text: '侧栏' }]] },
        { type: 'buttons', mark: 'change', pin: 2, items: ['取消', { text: '删除', danger: true }] },
      ],
      overlay: { kind: 'dialog', title: '确认删除', body: [{ type: 'text', text: '删除后不可恢复' }], actions: ['取消', { text: '删除', danger: true }] },
    };
    const r = run(workspace(), plan([page], { shells: { merchant: shell } }));
    expect([r.code, r.err]).toEqual([0, '']);
    expect(r.html).toContain('<div class="shell-item on">订单管理</div>');
    expect(r.html).toContain('<span class="btn primary">新建</span>');
    expect(r.html).toContain('<div class="wcols" style="grid-template-columns:2fr 1fr">');
    expect(r.html).toContain('<div class="mk change"><span class="pin">2</span><div class="wbtns">');
    expect(r.html).toContain('<div class="shell-dialog"><div class="pane-head"><span>确认删除</span>');
  });

  test('不带外壳的页面也能画页头和弹层，按钮和页签可以单独标注', () => {
    const r = run(workspace(), plan([{
      type: 'page', app: '管理后台', url: '/members', title: '成员管理', tabs: [{ text: '全部', on: true }, { text: '已删除', mark: 'change', pin: 1 }],
      overlay: { kind: 'dialog', title: '删除成员', body: [{ type: 'text', text: '删除后不可恢复' }], actions: ['取消', { text: '删除', danger: true, mark: 'issue', pin: 2 }] },
    }]));
    expect([r.code, r.err]).toEqual([0, '']);
    expect(r.html).toContain('<h4>成员管理</h4>');
    expect(r.html).toContain('<span class="mki change"><span class="pin">1</span>已删除</span>');
    expect(r.html).toContain('<div class="pane-box dialog"><div class="pane-head"><span>删除成员</span>');
    expect(r.html).toContain('<span class="btn danger mki issue"><span class="pin">2</span>删除</span>');
    expect(r.html).not.toContain('<div class="shell-mask">');
  });

  test('待拍板可写另一做法；清单分组引用节时取节的编号和标题；四个阶段改为逐行', () => {
    const phase = (title: string) => ({ title, action: '动作', verify: '验证', rollback: '回滚' });
    const sections = [{ title: '状态', modules: [{ type: 'text', body: 'x' }] }, { id: 'del', title: '删除确认：弹窗', modules: [{ type: 'phases', phases: ['一', '二', '三', '四'].map(phase) }] }];
    const r = run(workspace(), plan([], { sections, decisions: [{ id: 'D1', question: '占不占席位？', recommend: '不占', alt: '仍然计费' }], checklist: [{ section: 'del', items: [item()] }, { group: '不变行为', items: [item({ id: 'A2' })] }] }));
    expect([r.code, r.err]).toEqual([0, '']);
    expect(r.html).toContain('<div class="cost alt"><span class="lbl">另选</span><div>仍然计费</div></div>');
    expect(r.html).toContain('<tr class="group"><td colspan="4">02 · 删除确认 · 1 项</td></tr>');
    expect(r.html).toContain('<div class="phases rows">');
    expect(problems(run(workspace(), plan([{ type: 'text', body: 'x' }], { checklist: [{ section: 'nope', items: [item()] }] }))).some(p => p.includes('section 不是任何一节的 id: nope'))).toBe(true);
  });

  test('关系图的边可以标为要移除，标签过长时拦下', () => {
    const nodes = [{ id: 'a', col: 1, title: '正常' }, { id: 'b', col: 2, title: '已清除' }];
    const ok = run(workspace(), plan([{ type: 'graph', nodes, edges: [{ from: 'a', to: 'b', label: '直接硬删', tone: 'gone' }] }]));
    expect(ok.code).toBe(0); expect(ok.html).toContain('&quot;tone&quot;:&quot;gone&quot;'); expect(ok.html).toContain('data-node="b" data-col="2"');
    expect(problems(run(workspace(), plan([{ type: 'graph', nodes, edges: [{ from: 'a', to: 'b', label: '满 30 天后由定时任务清除' }] }]))).some(p => p.includes('最多 8 个汉字宽'))).toBe(true);
  });

  test('外壳由独立部件组成：图标栏、品牌、返回、切换器、菜单、用户和页脚；当前项可以有多个', () => {
    const shells = { app: {
      rail: [{ items: ['首页', '资源'] }, { gap: true }, { items: ['我'] }], brand: { text: '示例产品', sub: '控制台' }, back: '全部助理', switch: { text: '示例助理', sub: 'agt_1' },
      menu: [{ items: ['新对话'] }, { gap: true }, { group: '今天', plain: true, items: ['示例话题'] }], user: '小周', footer: 'Powered by 示例',
    } };
    const r = run(workspace(), plan([{ type: 'page', shell: 'app', active: ['首页', '示例话题'], body: [{ type: 'ghost', text: '内容区' }] }], { shells }));
    expect([r.code, r.err]).toEqual([0, '']);
    expect(r.html).toContain('<aside class="shell-rail"><span class="ri on"><i></i>首页</span><span class="ri"><i></i>资源</span><span class="gap"></span><span class="ri"><i></i>我</span></aside>');
    expect(r.html).toContain('<aside class="shell-side"><div class="shell-brand">示例产品 <small>控制台</small></div><div class="shell-back">← 全部助理</div><div class="shell-switch">示例助理 <small>agt_1</small></div><div class="shell-item">新对话</div><div class="shell-gap"></div><div class="shell-group">今天</div><div class="shell-item plain on">示例话题</div><div class="shell-foot">小周</div></aside>');
    expect(r.html).toContain('<div class="shell-power">Powered by 示例</div>');
  });

  test('每个部件单独取值：自己写的、extends 链上的、兜底外壳 default 的；写 false 不要这个部件', () => {
    const shells = {
      default: { brand: '示例产品', user: '示例管理员', footer: 'Powered by 示例' },
      ops: { menu: [{ items: ['租户管理'] }] },
      tenant: { extends: 'ops', back: '租户管理', switch: '示例团队', menu: [{ items: ['租户信息'] }] },
      app: { footer: false, user: false, rail: [{ items: ['首页'] }], menu: [{ items: ['新对话'] }] },
      agent: { extends: 'app', brand: '示例助理', user: '小周', menu: [{ items: ['话题'] }] },
    };
    const pageOf = (shell: string) => ({ type: 'page', shell, body: [{ type: 'ghost', text: shell }] });
    const r = run(workspace(), plan(['ops', 'tenant', 'app', 'agent'].map(pageOf), { shells }));
    expect([r.code, r.err]).toEqual([0, '']);
    const [ops, tenant, app, agent] = r.html.split('<div class="frame">').slice(1).map(f => f.slice(f.indexOf('<div class="shell"'), f.indexOf('<div class="shell-body">')));
    expect(ops).toContain('<aside class="shell-side"><div class="shell-brand">示例产品</div><div class="shell-item">租户管理</div><div class="shell-foot">示例管理员</div></aside>');
    expect(tenant).toContain('<aside class="shell-side"><div class="shell-brand">示例产品</div><div class="shell-back">← 租户管理</div><div class="shell-switch">示例团队</div><div class="shell-item">租户信息</div><div class="shell-foot">示例管理员</div></aside>');
    expect(app).toContain('</aside><aside class="shell-side"><div class="shell-brand">示例产品</div><div class="shell-item">新对话</div></aside>');
    expect(agent).toContain('<aside class="shell-rail"><span class="ri"><i></i>首页</span></aside><aside class="shell-side"><div class="shell-brand">示例助理</div><div class="shell-item">话题</div><div class="shell-foot">小周</div></aside>');
    const powered = r.html.split('<div class="frame">').slice(1).map(f => f.includes('shell-power'));
    expect(powered).toEqual([true, true, false, false]);
  });

  test('外壳写错时逐条指出：未知字段、部件写法不对、继承不存在或成环、兜底外壳写了继承、当前项不在条目里', () => {
    const bad = {
      old: { side: [{ brand: 'x' }], logo: 'x' },
      part: { brand: { sub: '缺 text' }, menu: [{ group: '缺 items' }], rail: ['首页'] },
      orphan: { extends: 'none', menu: [{ items: ['a'] }] },
      a: { extends: 'b' }, b: { extends: 'a' },
      ok: { menu: [{ items: ['订单管理'] }] },
    };
    const ps = problems(run(workspace(), plan([{ type: 'page', shell: 'ok', active: '库存', body: [{ type: 'ghost', text: 'x' }] }], { shells: bad })));
    const has = (...xs: string[]) => ps.some(p => xs.every(x => p.includes(x)));
    expect(has('shells.old.side 不是外壳字段', 'extends/rail/brand/back/switch/menu/user/footer')).toBe(true);
    expect(has('shells.old 至少要有 rail 或 menu')).toBe(true);
    expect(has('shells.part.brand 须为文本或 { text, sub }')).toBe(true);
    expect(has('shells.part.menu[0] 须有 items 文本数组')).toBe(true);
    expect(has('shells.part.rail[0] 须有 items 文本数组')).toBe(true);
    expect(has('shells.orphan.extends 未定义: none')).toBe(true);
    expect(has('shells.a.extends 循环继承')).toBe(true);
    expect(has('active 不在外壳的 items 里: 库存')).toBe(true);
    const pageOf = (shell: string) => ({ type: 'page', shell, body: [{ type: 'ghost', text: shell }] });
    expect(problems(run(workspace(), plan([pageOf('x')], { shells: { default: { extends: 'x', footer: '页脚' }, x: { menu: [{ items: ['a'] }] } } }))).some(p => p.includes('shells.default 是兜底外壳，不能写 extends'))).toBe(true);
    expect(problems(run(workspace(), plan([pageOf('default')], { shells: { default: { footer: '页脚' } } }))).some(p => p.includes('shell 没有 rail 或 menu，画不成整页'))).toBe(true);
  });

  test('外壳只能在方案里声明，写成文件路径时报错', () => {
    const yaml = 'title: 方案\nsummary: 一句话\nshells: ./shells.yaml\nsections:\n  - title: 页面\n    modules:\n      - type: page\n        shell: merchant\n        body:\n          - { type: ghost, text: 内容区 }\nchecklist:\n  - items:\n      - { id: A1, action: 打开, expect: 可见, verify: 浏览器 }\n';
    const r = run(workspace(), yaml, 'plan.yaml');
    expect(r.code).toBe(2); expect(r.html).toBe('');
    expect(problems(r).some(p => p.includes('直接声明在方案里'))).toBe(true);
  });

  test('截图按相对输出文件的路径引用，路径按 URL 编码；兜底模块原样输出', () => {
    const root = workspace();
    mkdirSync(join(root, 'evidence/task'), { recursive: true });
    writeFileSync(join(root, 'evidence/task/list empty.png'), 'png');
    const r = run(root, plan([{ type: 'image', src: '../evidence/task/list empty.png', caption: '列表为空时的页面' }, { type: 'html', html: '<svg id="custom"></svg>' }]));
    expect([r.code, r.err]).toEqual([0, '']);
    expect(r.html).toContain('<img src="../evidence/task/list%20empty.png" alt="列表为空时的页面" loading="lazy">');
    expect(r.html).toContain('<svg id="custom"></svg>');
    expect(problems(run(root, plan([{ type: 'image', src: join(root, 'evidence/task/list empty.png'), caption: '图' }]))).some(p => p.includes('须为相对输出文件的路径'))).toBe(true);
  });

  test('YAML 语法错误给出行号和常见原因', () => {
    const r = run(workspace(), 'title: 方案\nsummary: 一句话\nnotice: 页面只写 shell: 名字\nsections: []\n', 'plan.yaml');
    expect(r.code).toBe(2);
    expect(JSON.parse(r.err).message).toContain('第 3 行附近');
  });

  test('写错的输入逐条指出位置，不写出文件', () => {
    const root = workspace();
    const r = run(root, plan([
      { type: 'chart' },
      { type: 'table', columns: ['a', 'b'], rows: [['只有一格']] },
      { type: 'flow', steps: [{ title: '只有一步' }] },
      { type: 'page', shell: 'nope', body: [{ type: 'chips', items: [{ text: '去下一步', go: 'p9' }] }, { type: 'slider' }] },
      { type: 'layers', layers: [{ name: '服务', nodes: [{ title: 'auth', to: 'missing' }] }] },
      { type: 'image', src: 'shots/none.png', caption: '截图' },
      { type: 'sequence', actors: ['甲', '乙'], steps: [{ from: '甲', to: '丁', text: '去' }] },
    ], { checklist: [{ items: [item(), item({ expect: '' })] }] }));
    expect(r.code).toBe(2); expect(r.html).toBe('');
    const ps = problems(r);
    const has = (...parts: string[]) => ps.some(p => parts.every(x => p.includes(x)));
    expect(has('modules[0].type', 'graph')).toBe(true);
    expect(has('modules[1].rows[0]', '2 格')).toBe(true);
    expect(has('modules[2].steps', '至少 2 项')).toBe(true);
    expect(has('modules[3].shell', '未定义: nope')).toBe(true);
    expect(has('modules[3].body[1].type', 'toolbar')).toBe(true);
    expect(has('go', '不存在的 id: p9')).toBe(true);
    expect(has('modules[4]', '不存在的 id: missing')).toBe(true);
    expect(has('modules[5].src 不存在')).toBe(true);
    expect(has('modules[6].steps[0]', 'actors')).toBe(true);
    expect(has('checklist[0].items[1].expect 必填')).toBe(true);
    expect(has('checklist[0].items[1].id 重复')).toBe(true);
  });

  test('验收清单必填，对外展示页可免；页面全景必须带外壳', () => {
    const root = workspace();
    expect(problems(run(root, plan([{ type: 'text', body: 'x' }], { checklist: undefined }))).some(p => p.includes('checklist 必填'))).toBe(true);
    const show = run(root, plan([{ type: 'text', body: 'x' }], { checklist: undefined, showcase: true }));
    expect(show.code).toBe(0); expect(show.html).toContain('Showcase'); expect(show.html).not.toContain('id="checklist"');
    const bare = run(root, plan([{ type: 'journey', steps: [{ id: 'p1', title: '列表', caption: '进入', page: { body: [{ type: 'ghost', text: '内容' }] } }] }]));
    expect(problems(bare).some(p => p.includes('须带 shell'))).toBe(true);
  });

  test('渲染出的清单能被验收报告核对：分组、异常场景和缺项拦截都生效', () => {
    const root = workspace();
    mkdirSync(join(root, 'reports/task'), { recursive: true });
    expect(exec(CLI, join(SKILL, 'assets/plan-example.yaml'), join(root, 'reports/plan.html')).code).toBe(0);
    const check = (id: string) => ({ id, title: `检查 ${id}`, status: 'pass', expected: `预期 ${id}`, observation: '与预期一致' });
    const report = (ids: string[]) => {
      const input = join(root, 'result.json');
      writeFileSync(input, JSON.stringify({ title: '验收', summary: '全部通过', checklist: '../plan.html', checks: ids.map(check) }));
      return exec(REPORT, input, join(root, 'reports/task/REPORT.html'));
    };
    const full = report(['A1', 'A2', 'A3', 'A4', 'A5']);
    expect([full.code, full.err]).toEqual([0, '']);
    expect(full.html).toContain('双写'); expect(full.html).toContain('异常场景');
    const missing = report(['A1', 'A2', 'A3', 'A4']);
    expect(missing.code).toBe(2);
    expect(JSON.parse(missing.err).problems.some((p: string) => p.includes('A5'))).toBe(true);
  });

  test('方案文档与验收报告共用的色板和字体取值一致', () => {
    const root = workspace();
    mkdirSync(join(root, 'reports/task'), { recursive: true });
    const tokens = (html: string) => new Map([...html.match(/:root\{([\s\S]*?)\n?\}/)![1].matchAll(/(--[a-z0-9-]+):([^;}]+)/g)].map(m => [m[1], m[2].trim()]));
    const a = tokens(run(root, plan([{ type: 'text', body: 'x' }])).html);
    const input = join(root, 'result.json');
    writeFileSync(input, JSON.stringify({ title: '验收', summary: '通过', checks: [{ id: '1', title: '项', status: 'pass', observation: '一致' }] }));
    const b = tokens(exec(REPORT, input, join(root, 'reports/task/REPORT.html')).html);
    const shared = [...b.keys()].filter(k => a.has(k));
    expect(shared).toEqual(expect.arrayContaining(['--paper', '--ink', '--line', '--card', '--accent', '--issue', '--change', '--mono', '--serif', '--sans']));
    for (const k of shared) expect([k, b.get(k)]).toEqual([k, a.get(k)]);
  });
});
