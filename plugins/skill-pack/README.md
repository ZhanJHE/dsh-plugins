# @local/skill-pack

`@zhanjhe/dsh-plugins`（ZhanJH的插件包）的一个 Host-only 子包。把仓库签入的 `skills/` 目录注册为 DSH 技能注册表的一个 provider（名 `ck-pack`，来源 `bundled`，rank 600），并让随包技能的调用开关保存在用户目录的覆盖表中，不随仓库更新丢失。

## 功能

- `apply(ctx)` 向 `ctx.skills.registerProvider()` 注册 `ck-pack` provider；它不复制技能文件到 `$DSH_HOME`，仓库 `skills/` 就是唯一来源。
- rank 600 与 bundled rank 相同：项目、自定义和用户根下的同名技能优先于随包技能；随包技能只填充其他来源未定义的名字。同名遮蔽由 DSH 技能注册表/技能列表负责。
- 发现规则保持一层：`skills/<name>/SKILL.md` 与 `skills/<name>.md`；`skills/pool/` 只作为叶子资源，不注册成独立技能。重复技能名保留第一个并报告后续文件，非法 frontmatter 忽略并记录警告；可恢复的读失败产生不完整 observation，让注册表下次重试。
- `list()` / `get()` 返回的 `invocation` 是 frontmatter 基础值与覆盖表条目的合并结果（覆盖条目完整包含两个布尔键，若不存在则用基础值）。`get()` 每次重新读取覆盖表，因此覆盖变化后下一次加载也返回新有效值。覆盖表损坏、不可读或格式/版本不受支持时，已保存的选择视为未知：本次 observation 中全部随包技能（即受该文件影响的仓库技能）的 `modelInvocable` 与 `userInvocable` 都强制为 `false`，`list()` 与 `get()` 一致，`complete` 为 `false`，损坏文件原字节保留且不会重新种子化。
- `apply(ctx)` 监听 Cordis 事件 `ck-plugin-suite/skill-overrides-changed`，收到后调用当前 provider 的 `control.invalidate()`，同步清除 DSH 技能目录缓存。provider 在宿主提供生命周期 `control.signal` 时还监视覆盖表所在目录（以内容 SHA-256 去重）；外部损坏、修复或原子替换覆盖表会触发 `control.invalidate()`，因此旧的完整注册表缓存不会继续放行已禁用权限，修复后下一次列表读取即采用新策略。`skill-pack` 也可以被单独使用：没有该事件或监视触发时下一次 provider 读取仍会重新读并校验覆盖表，但 DSH 自己的缓存要等宿主的失效路径。

## 覆盖表

路径：`$DSH_HOME/ck-plugin-suite/skill-overrides.json`（目录 `ck-plugin-suite` 由共享存储 helper 创建），Host-only，逻辑格式：

```json
{
  "version": 1,
  "overrides": {
    "@ck-pack/<sha256>": { "modelInvocable": false, "userInvocable": true }
  }
}
```

- 键由 `shared/skill-overrides.js` 的 `skillOverrideKey` 生成：`@<provider>/<sha256(JSON.stringify([provider, name, 相对路径]))>`。相对路径是技能文件相对随包 `skills/` 根的原始路径，统一为正斜杠，例如 `arxiv-mcp/SKILL.md` 或 `semantic-scholar.md`。它不依赖安装目录绝对路径，因此重装、升级或移动仓库根后同一技能仍是同一个键；技能名、路径或 provider 改变则产生新键。
- `list()` / `get()` 用 `skillOverrideKeyForFile({ provider:'ck-pack', name, root:SKILL_ROOT, file })` 算键，找到完整条目就将其作为有效 `invocation`；没有条目时用 frontmatter 解析值。`get()` 会拒绝候选名与解析名不一致或文件已被删除的条目并让控制方失效缓存，行为与原版一致。
- 全部写入集中在共享模块 `shared/skill-overrides.js`：`applySkillOverride(file, key, patch, basePolicy)` 在 `shared/file-store.js` 的 `withStoreLock` 锁内读取整张表，把部分字段合并进已有条目（无条目时从 `basePolicy` 即 frontmatter 基础值开始），再以随机临时名同目录原子替换。因此两个窗口分别改 `modelInvocable` 和 `userInvocable` 不会互相覆盖，跨进程亦按同一路径锁串行。
- 表缺失视为合法的空版本 1；表版本不是 1、JSON 损坏、`overrides` 不是对象、条目缺任一布尔键都会抛 `store-corrupt`；路径不可读（权限、不是普通文件等）抛 `store-unreadable`。`skill-pack` 读取失败时保留损坏字节不动，记录一次去重警告，按故障关闭把全部受影响的随包技能的两个调用开关都设为 `false`（不按 frontmatter 默认值放行），并把 observation 标为 `complete:false`，让 DSH 下次重试；恢复有效覆盖表后才按新策略返回。
- 首次种子只在文件确实缺失（`ENOENT`）时发生；已有文件损坏、不可读或未知格式时绝不调用种子写入，也不会自动修复或移走原文件。provider 诊断给出问题分类、文件路径与恢复说明；修复或移走损坏文件后下一次读取会重新验证。
- 覆盖表写入时不改动技能文件；仓库 `skills/` 的 frontmatter 由仓库维护者管理，插件不修改它。

### 首次迁移（0.8.0）

首次有 provider 读取（`list()`，或没有 `list()` 之前的 `get()`）且覆盖表文件尚不存在时，在锁内重新检查缺失后，读取当前全部随包技能的 frontmatter 有效 invocation（包括双关、只开模型或只开用户调用）写入版本 1 覆盖表作为初始值；随后返回这些初始值。文件已存在时只校验并读取，**不再用 frontmatter 重写**。所以：

- 0.8.0 首次捕获后，后续 `git pull`/重装改变同一相对路径技能的 frontmatter `disable-model-invocation` / `user-invocable`，已有覆盖条目仍生效，调用开关保持用户选择。
- 升级后在随包中新增的技能没有预先捕获条目，直接使用其 frontmatter 基础调用值；不会在每次启动时自动追加。
- 若 0.7.1 及以前用户对随包技能的开关修改已经被一次安装/更新覆盖（仓库文件被新版本替换），当前 frontmatter 已丢失那个选择，0.8.0 无法恢复该历史值。首次迁移只能捕获升级当时仍留在 frontmatter 的有效值；这类用户需在升级后重新设置一次。
- 首次迁移前覆盖表不存在时，升级时请先让新版 provider 完成首次读取再接受下一版覆盖，避免再把选择写进会被更新的仓库文件。未安装 0.8.0 时仍只有旧版 frontmatter 行为，无兼容覆盖表写入。

## 接口

| 导出 | 说明 |
|---|---|
| `inject` | `['skills']` |
| `SKILL_ROOT` | 仓库根下 `skills/` 的绝对目录（`file://` 解析） |
| `apply(ctx)` | 注册 provider 与覆盖变更事件监听；真实 Cordis context 的 listener 走 `ctx.effect` 可释放 |
| `createSkillPackProvider(ctx, control, settings?)` | 构造一个 provider；`settings.root` / `settings.overridesFile` / `settings.watchDebounceMs` 是测试接缝，生产省略时分别用 `SKILL_ROOT`、`$DSH_HOME/ck-plugin-suite/skill-overrides.json` 与 50 ms。仅当 `control.signal` 提供可释放的生命周期信号时启用目录监视 |
| `PROVIDER`, `RANK`, `SOURCE`, `parseSkill`, `scanSkillRoot`, `listSkillFiles`（从 `skill-source.js` 导入） | 来源解析与发现 |

共享模块（Host-only，不放 Client）：`shared/skill-overrides.js` 导出 `skillOverridesPath`、`skillOverrideKey`、`skillOverrideKeyForFile`、`normalizeInvocation`、`normalizeOverridesDocument`、`readSkillOverrides`、`seedSkillOverridesIfMissing`、`readOrSeedSkillOverrides`、`applySkillOverride`、`invocationOverride`、`announceSkillOverridesChanged` 及常量 `SKILL_OVERRIDES_VERSION`、`SKILL_OVERRIDES_FILE`、`SKILL_OVERRIDES_CHANGED_EVENT`。

## 测试

- `node plugins/skill-pack/test/source.mjs`：frontmatter 解析、一层发现、重复/非法文件。
- `node plugins/skill-pack/test/wiring.mjs`：真实仓库 `skills/` 注册与 `list/get`（在临时 `DSH_HOME` 中首次种子，不写用户真实目录）。
- `node plugins/skill-pack/test/overrides.mjs`：首次迁移快照、跨安装根的覆盖保留、更新后覆盖优先于新 frontmatter、新技能使用自身 frontmatter、`get` 重新读取；首次启动即损坏、用户禁用后损坏、未知格式版本、不可读路径均 fail-closed 且保留原字节；恢复有效覆盖后按新策略启用；外部变更触发缓存失效；两个并发独立开关修改保留；以及事件让 provider 缓存失效。
## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host：provider 注册、覆盖合并、首次种子、事件失效 |
| `skill-source.js` | `skills/` 扫描、frontmatter 解析、发现错误分类 |
| `locale/*.json` | 插件管理器的 zh/en 标题与描述 |
| `icon.svg` | 插件图标 |
| `test/source.mjs` | 解析与发现回归 |
| `test/wiring.mjs` | 真实仓库 pack 接线回归 |
| `test/overrides.mjs` | 覆盖持久化与更新回归 |
| `README.md` | 本文件 |

共享 Host 依赖 `shared/skill-overrides.js` 与 `shared/file-store.js`（均由根包随附）；本子包自身不新增 npm 依赖或 package.json 修改。
