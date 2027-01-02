# dsh-workspace-file-references

中文 | [English](README.en.md) | [更新日志](CHANGELOG.md)

[![CI](https://github.com/vrvtvy/dsh-workspace-file-references/actions/workflows/ci.yml/badge.svg)](https://github.com/vrvtvy/dsh-workspace-file-references/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-workspace-file-references.svg)](https://www.npmjs.com/package/dsh-workspace-file-references)
[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
[![awesome-dsh-plugin](https://img.shields.io/badge/awesome--dsh--plugin-listed-4D6BFE?style=flat-square)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)

一个 [DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/)（DSH）插件：在对话框输入 `@` 引用文件时，同时列出会话工作区环境中**所有目录**的文件和文件夹，而不只是主工作目录。

DSH 的工作区支持添加多个目录，但内置的文件引用提供者 `@deepseek-ai/dsh-file-reference-local` 只按会话主工作目录建立索引。本插件包装当前 `ctx.fileReferences.list`，把会话所跟随工作区环境中的其他目录合并进 `@` 候选，同时保留内置提供者的全部行为。

## 效果

输入 `@` 后，其他工作目录以文件夹行排在最前面，例如 `Project/`（位置 `D:`），主目录条目仍按原样列出：

![输入 @ 后菜单顶部出现其他工作目录 Project/](docs/assets/at-mention.png)

按 `Tab` 可下钻其他目录；直接输入关键字则跨所有目录模糊搜索：

![跨目录模糊搜索命中 dsh-tool-policy-manager](docs/assets/fuzzy-search.png)

选中其他目录中的文件后，以正斜杠绝对路径插入为引用芯片，点击芯片可在右侧预览该文件：

```text
@D:/Project/dsh-tool-policy-manager/package.json
```

## 功能

- 保留内置 `file-reference-local` 提供者对主工作目录的相对路径补全、模糊搜索、目录下钻和远端执行主机行为。
- 额外扫描会话所跟随环境（`environment/change` 记录的环境，或工作区默认环境）中的其他目录，并在 `@` 菜单中合并展示。
- 其他目录的候选以绝对路径（正斜杠形式，如 `D:/Project/src/app.ts`）插入；主目录候选仍为相对路径。
- 输入 `@` 时会在最前面列出其他工作目录（文件夹行），可用 `Tab` 下钻；输入关键字会在所有目录中模糊搜索。
- 每个其他目录独立建索引（默认最多 50,000 项），在工具结果后后台刷新；目录列举始终实时读取。
- 不请求网络，不上传任何数据。

## 工作原理

1. 插件挂载时包装当前 `ctx.fileReferences.list`；调用时先并行调用原提供者（主工作目录与远端执行主机逻辑完全不变），再补充其他目录的候选。
2. 其他目录来自会话的 `environment/change` 记录（无记录时回退到工作区默认环境，子代理回退到创建者的环境），通过 `workspaceRegistry.environments` 读取。
3. 与 `@deepseek-ai/dsh-session-environment` 相同的过滤规则：只保留真实存在、物理路径一致、位于主目录之外、且未被另一个目录包含的目录；不跟随符号链接。
4. 空查询只返回其他目录根（不触发扫描）；非空裸查询使用每个根目录独立的有界广度优先索引，按与内置提供者一致的评分排序；带 `/` 的查询实时列举目录。
5. 工具结果事件把索引标记为过期，下一次裸查询先返回旧索引并在后台重建。
6. 插件卸载、停用或提供者切换时恢复原始 `list` 方法。

## 安装

**从 npm 安装（推荐）**：

```sh
dsh plugin --profile <profile> add dsh-workspace-file-references
```

桌面端 profile 由应用独占管理，请打开 **插件 → 添加插件**，填写包名 `dsh-workspace-file-references` 安装。

**从源码目录安装**：

```sh
git clone https://github.com/vrvtvy/dsh-workspace-file-references.git
```

在 **插件 → 添加插件** 中填写克隆目录的绝对路径（例如 `D:/Project/dsh-workspace-file-references`），或使用 CLI 的 `add <绝对路径>`。

安装后在插件列表中确认「工作区多目录文件引用」处于运行中。

## 配置（可选）

在 profile 的 `cordis.patch.yml` 中按行 id `workspace-file-references` 覆盖：

```yaml
- id: workspace-file-references
  config:
    maxResults: 20
    maxEntries: 50000
    excludedDirectories: ['.git', 'node_modules', 'dist']
```

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `maxResults` | `20` | 一次查询最多返回的候选数 |
| `maxEntries` | `50000` | 每个其他目录索引的最大条目数 |
| `excludedDirectories` | `['.git','node_modules','dist','build','out','coverage','target','.next','.nuxt','.turbo','.venv','__pycache__','.pytest_cache','.mypy_cache','.gradle']` | 遍历和候选中忽略的目录名（不能包含路径分隔符） |

## 兼容性

- 面向 DSH `>=0.4.1-alpha.1`，已在 `0.4.1-alpha.1` 桌面版上实际验证。
- 依赖宿主提供的 `fileReferences`、`agents`、`workingDirectory`、`workspaceRegistry` 服务与 `@deepseek-ai/dsh-session-environment` 的 `environment/change` 事件。
- 如果上游调整 `ctx.fileReferences` 的提供方式或 `environment/change` 结构，可能需要更新插件。

## 限制

- 仅对本机会话生效；会话选择了远端执行主机时直接回退到内置提供者，不列出其他目录。
- 只包含会话所跟随工作区环境里仍然存在、且位于主目录之外的其他目录；不会读取 `.gitignore`，只按 `excludedDirectories` 排除目录。
- 不跟随符号链接。
- 其他目录以绝对路径引用；下钻时客户端面包屑会显示为 `工作区 > D: > Project` 这类形式，属于客户端现有展示逻辑。
- 插入后的引用芯片标签沿用客户端行为，只显示文件名（如 `package.json`），悬停/菜单中可看到所在路径。
- 通过包装当前 `ctx.fileReferences.list` 实现；如果其他插件也同时包装该方法，卸载时按调用链顺序恢复。

## 测试

```sh
npm test
```

测试覆盖候选排序、绝对路径识别、目录遍历与排除、空查询、跨目录模糊查询、绝对路径目录列举、卸载恢复以及清单打包校验。

## 许可证

[MIT](LICENSE)
