# 方案模块

方案和设计文档不手写 HTML。写一份 YAML 声明讲什么，`plan.ts` 校验后渲染成单文件 HTML，版式、样式、编号、目录和验收清单的标记都由脚本生成。

```bash
bun <skill-dir>/scripts/plan.ts render --input "<工作区根>/reports/<MMDD>-<主题>.yaml" --out "<工作区根>/reports/<MMDD>-<主题>.html"
```

- 输入和输出同名放在一起，`.yaml`、`.yml` 或 `.json` 都行。输入是这份文档的源，随文档保留，不放临时根；人读的只有 HTML。修订时改输入重新渲染，不改生成的 HTML。
- 写错时退出码为 2，stderr 的 `problems` 逐条给出位置（如 `sections[1].modules[0].rows[2]`），不写出文件；按提示改完再渲染。
- 两份完整示例可以直接渲染对照：[不带页面的方案](../assets/plan-example.yaml)、[带页面的功能设计](../assets/design-example.yaml)。从示例里复制用得上的模块，不要整份照搬。

## 顶层

| 字段 | 说明 |
| --- | --- |
| `title` | 必填，标题 |
| `summary` | 必填，一句话方案：做什么、为什么这样做 |
| `scope` | 所属产品或模块，显示在标题上方 |
| `kind` | 标题上方的类别，默认 `Plan`，功能设计写 `Design` |
| `brief` | 首屏摘要，最多三项的「标签: 文本」，如影响范围、这次不做、难撤回与回滚；并排画成三个提示块，语气默认依次为提示（蓝）、中性（灰）、警示（琥珀），要改时写成 `{ text, tone }`，`tone`: `info` / `plain` / `warn` / `change` / `issue` |
| `notice` | 一句声明，如「线框示意，不代表最终视觉」 |
| `decisions` | 待拍板，见下 |
| `sections` | 必填，每节有 `title`、可选的 `desc` 和 `id`，以及 `modules` |
| `checklist` | 必填，验收清单，见下 |
| `shells` | 页面外壳的声明，「名称: 外壳」对象，见「页面块」 |
| `showcase` | `true` 表示对外方案展示页：不要求验收清单，不显示问题与改动图例 |
| `footer` | 页脚，默认「示意文档，不入仓库」 |

页面顺序固定：标题、一句话方案、首屏摘要、待拍板、各节、验收清单。三节及以上自动出粘性目录，目录项取节标题冒号前的部分。节的 `id` 用于页内跳转，不写时为 `s1`、`s2`…

**待拍板** `decisions`：每项 `id`、`question`、`recommend`（推荐）、`why`（一句理由）、`cost`（代价，有才写）、`alt`（不选推荐时的另一做法和后果，有才写）。用户定了以后把结果写进 `decided`，全部定完标题自动变成「已定」。

**验收清单** `checklist`：分组数组，每组有 `items`，分组名二选一：对应某一节时写 `section: <节的 id>`，脚本取那一节的编号和标题，节的顺序变了也不会错位；不对应任何一节时写 `group`（如 `不变行为`）。项数由脚本补。每项 `id`、`action`（操作与前置条件）、`expect`（预期）、`verify`（验证方式），预期中的异常路径加 `edge: true`。验收报告按这里的编号核对覆盖。

## 行内写法

所有文本字段通用：`` `等宽` ``、`**加粗**`、`[[标签]]`、`[[ok:改动色]]`、`[[no:问题色]]`、`[[info:提示色]]`，换行保留。其余字符按原样转义，`@` 自动写成实体。YAML 里以 `` ` ``、`[`、`{`、`*` 开头或含 `: ` 的文本加引号。

颜色的含义全篇一致：红色是现状的问题或要移除的，绿色是本次改动，蓝色是提示和需要用户授权的步骤。

## 模块

每个模块写 `type` 和它的字段。

| `type` | 用来讲 | 字段 |
| --- | --- | --- |
| `text` | 一段说明 | `body` |
| `note` | 一条注释、不变行为，或实现前要核实的假设（用 `info`） | `body`，`tone`: `issue` / `change` / `info` |
| `facts` | 几个关键数字 | `items`: 每项 `label`、`value`、`note`，最多 6 项 |
| `table` | 方案对比、字段变更、影响矩阵、风险表 | `columns`: 文本，或 `{ name, sub, pick }`，`pick: true` 整列高亮为推荐或改后；`rows`: 每行与列数相同，单元格是文本或 `{ text, tone }`，`tone`: `pick` / `bad`；首列默认作行标题，`rowHead: false` 关闭 |
| `flow` | 先后步骤 | `steps`: 2～6 步，每步 `title`、`who`、`desc`，`tone`: `new` / `issue` / `end` |
| `sequence` | 多方来回的时序 | `actors`: 2～6 个参与方；`steps`: 消息 `{ from, to, text, tone: new }`，方向按参与方位置自动判断，或旁注 `{ note, at }` |
| `layers` | 分层结构、全貌图 | `layers`: 每层 `name` 和 `nodes`；节点 `title`、`desc`，`tone`: `new` / `gone` / `end`，`to` 写节的 `id` 可点击跳转 |
| `graph` | 有分支或回路的流程、状态机、依赖关系 | `nodes`: 每个 `id`、`title`、`desc`、`col`（第几列，1～6），`tone` 同上；`edges`: `{ from, to, label, tone }`，`tone`: `new` 为本次新增、`gone` 为要移除的路径；`label` 最多 8 个汉字宽，细节写进节点的 `desc`；同一行里跨列的边从上方绕，向后的边从下方绕 |
| `compare` | 现状与改后，或两个做法 | `before`、`after`: 各有 `modules`，可选 `label`（默认「现状」「改后」，放 A/B 时改写）和 `caption`；`notes`: 旁注 `{ pin, tone: issue / change, text }`，`pin` 与页面部件上的编号对应，两侧没有页面块时可以不写；`keep`: 不变的行为 |
| `code` | 配置、接口、命令输出 | `body`；`title` 显示在代码上方的标题栏里，写文件路径或一句说明；`lang` 写语言（如 `ts`、`sql`、`yaml`、`json`、`sh`、`html`），用于着色，标题是带扩展名的文件路径时可以不写；`diff: true` 时以 `+`、`-` 开头的行标成新增和删除，标记画在行首的标记列里，标题栏给出增删行数；`terminal: true` 为深色终端样式，以 `$ ` 开头的行是命令，其余是输出 |
| `page` | 一个页面或其中一块区域的线框 | 见「页面块」 |
| `journey` | 页面全景：按操作顺序的整页图 | `steps`: 1～6 步，每步 `id`、`title`、`caption`、`page`（必须带外壳） |
| `phases` | 分步实施 | `phases`: 2～5 个阶段，每个 `title`、`action`、`verify`、`rollback`，可选 `when`；`hard: true` 标「难撤回」，`gate` 写需要的前置，用短语，如「需你授权」；三个以内横排，更多时逐行排 |
| `image` | 真实截图 | `src`: 相对输出文件的路径，文件须存在；`caption`: 图里能看到什么 |
| `fold` | 默认折叠的支撑细节 | `summary`、`modules` |
| `html` | 以上都表达不了的内容 | `html`: 原样输出，可用同一套样式类；只用于自定义图或可点击原型 |

`compare` 的两侧不能再放 `compare` 和 `journey`，其余模块都可以放，常见的是 `page`、`code`、`table`。

## 页面块

`page` 画线框：保留产品真实的布局、数据和文案，不还原配色和组件外观。

| 字段 | 说明 |
| --- | --- |
| `app`、`url` | 标题栏里的应用名和路径 |
| `shell` | 外壳。不写时只画一块区域；写了就是整页，带左侧菜单。下面的字段两种情况都能用 |
| `active` | 当前菜单项，须是外壳 `rail` 或 `menu` 里的条目；图标栏和侧栏各有一个当前项时写成数组 |
| `crumb`、`title`、`desc` | 面包屑、页面标题和副标题 |
| `actions` | 页头按钮，文本或 `{ text, primary, danger, go }` |
| `tabs` | 页头的页签，文本或 `{ text, on, go }`；内容区里的二级页签用 `tabs` 部件 |
| `body` | 内容区的部件数组；只画弹层时可以不写 |
| `overlay` | 抽屉或弹窗：`kind`: `drawer` / `dialog`，`title`、`body`、`actions`。整页上盖在页面上方，不带外壳时画成区域里的一个面板 |
| `height` | 整页的最小高度，像素，默认 320；内容多时自动撑高，一般不用写 |

### 外壳

外壳在顶层 `shells` 里声明一次，页面用名字引用；只写在这份 YAML 里，不引用外部文件。不同产品的外壳不一样，所以外壳是一组各自独立的部件，产品实际有哪些就写哪些，没有的不写。

| 部件 | 画在 | 写法 |
| --- | --- | --- |
| `rail` | 最左侧的图标栏 | 数组，每项 `{ items: [文本…] }`，或 `{ gap: true }` 把后面的条目推到底部 |
| `brand` | 侧栏顶部，品牌或当前对象的名称 | 文本，或 `{ text, sub }`，`sub` 是旁边的小字 |
| `back` | 侧栏，返回上一级的链接 | 文本 |
| `switch` | 侧栏，租户、工作空间这类切换器 | 文本，或 `{ text, sub }`，`sub` 是标识 |
| `menu` | 侧栏的菜单 | 数组，每项 `{ items: [文本…], group, plain }`：`group` 是分组名，`plain: true` 去掉条目前的图标位，用于话题、会话这类列表；`{ gap: true }` 把后面的分组推到底部 |
| `user` | 侧栏底部的当前用户 | 文本 |
| `footer` | 内容区底部的一行小字，如版权或「Powered by」 | 文本 |

侧栏从上到下固定是 `brand`、`back`、`switch`、`menu`、`user`；`rail` 和 `menu` 至少有一个。

**每个部件单独取值**，顺序是：这个外壳自己写的 → `extends` 指向的外壳（可以连着继承）→ 名为 `default` 的兜底外壳。所以：

- 各外壳共用的品牌、用户、页脚、图标栏写进 `default`，只写一次；`default` 可以只有这些共用的部件。
- 同一应用里菜单不同的几种状态（平台级菜单与进入租户后的菜单，首页面板与助理面板）用 `extends` 继承，只写变了的部件。
- 不要继承或兜底来的某个部件时，把它写成 `false`。

```yaml
shells:
  default:                   # 兜底：共用的部件只写一次
    brand: 示例产品
    user: 示例管理员
    footer: Powered by 示例产品
  ops:                       # 运营平台：品牌、用户、页脚都取兜底的
    menu:
      - { group: 运营管理, items: [数据概览, 租户管理] }
  ops-tenant:                # 进入某个租户后：只多写返回、切换器和新菜单
    extends: ops
    back: 租户管理
    switch: { text: 示例团队, sub: demo-team }
    menu:
      - { group: 租户概况, items: [数据概览, 租户信息] }
  app:                       # 主应用：多一条图标栏，不要页脚和底部用户
    footer: false
    user: false
    rail:
      - items: [首页, 资源]
      - gap: true
      - items: [帮助, 我]
    menu:
      - { items: [新对话] }
      - { group: 助理, items: [示例助理] }
  app-agent:                 # 进入某个助理后：图标栏继承，品牌和菜单换掉
    extends: app
    brand: 示例助理
    menu:
      - { items: [开启新话题, 搜索] }
      - { group: 今天, plain: true, items: [示例话题] }
```

- **内容照实际页面写。** 有哪些部件、分组、条目和顺序取自当前产品；项目里有外壳的参考声明时（位置以用户或项目指令为准）把它抄进 `shells`，与实际页面不一致时以实际页面为准。
- **页头不属于外壳。** 面包屑、标题、按钮和页签每页不同，写在 `page` 上。右侧面板、会话区这类内容区里的布局用 `cols` 等部件画在 `body` 里。
- **这些部件表达不了时**，那一页不带外壳只画改动区域，或用真实截图（`image`）交代位置，不要往外壳里写别的字段：校验会拒绝未知字段并列出可用的。

### 部件

部件写在 `body` 里，每个有 `type`：

| `type` | 字段 |
| --- | --- |
| `toolbar` | `items`: `{ input }`、`{ select }`、`{ button, primary }` 或 `spacer` |
| `chips` | `items`: 文本或 `{ text, on, go }` |
| `tabs` | `items`: 文本或 `{ text, on, go }` |
| `buttons` | `items`: 文本或 `{ text, primary, danger, go }` |
| `table` | `columns`、`rows`；单元格是文本或 `{ text, go }` |
| `form` | `fields`: 每项 `label`，可选 `value`、`placeholder`、`hint`、`error`、`required`，`type`: `input` / `select` / `textarea` / `switch`（`on` 表示开） |
| `list` | `items`: 每项 `title`，可选 `desc`、`tag`、`meta`、`go` |
| `kv` | `items`: 「名称: 值」 |
| `alert` | `text`，`tone`: `ok` / `no` / `info` |
| `empty` | `text`，可选 `action` |
| `ghost` | `text`：与本次无关的内容画成占位，可选 `height` |
| `text` | `text` |
| `cols` | `cols`: 2～3 列，每列一个部件数组；可选 `widths`，如 `2fr 1fr` |

任何部件都可以加：

- `mark: issue` 或 `mark: change`，用虚线框圈出问题处或改动处；`pin` 写编号，与 `compare` 的 `notes` 对应。只想圈一个按钮、标签或页签时，把 `mark` 和 `pin` 写在那个条目上（`actions`、页头 `tabs`、`chips`、`buttons`、`tabs` 部件的条目都支持），不要圈整行。
- `go: <步骤 id>`，表示点它进入页面全景的哪一步，脚本从它画流程线到那一步；按钮、标签、表格单元格这类条目写在条目自己上。

## 校验会拦下的

- 缺必填字段、未知的模块或部件类型、行列数对不上。
- `go`、`to`、清单分组的 `section` 指向不存在的步骤或节，`shell` 引用了没声明的外壳，`active` 不在外壳的条目里。
- 外壳里有未知字段，`extends` 指向不存在的外壳或循环继承，合并兜底和继承后既没有 `rail` 也没有 `menu`。
- `graph` 的边标签超过 8 个汉字宽。
- YAML 语法错误，给出出错的行号。
- 清单编号重复，清单项缺操作、预期或验证方式。
- `image` 的文件不存在或写了绝对路径。
