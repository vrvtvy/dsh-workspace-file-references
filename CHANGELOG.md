# Changelog

All notable changes to this project are documented in this file.

## [0.1.2] - 2027-01-01

### 维护 / Maintenance

- 清理仓库早期含未脱敏截图的提交历史后重建发布仓库，并通过本版本验证 Trusted Publishing（OIDC）自动发布链路。插件功能与 `0.1.1` 一致。

## [0.1.1] - 2026-12-31

### 改进 / Improvements

- 文档截图脱敏：裁掉左侧工作区/会话列表、窗口标题栏和底部账号信息；首张截图对主工作目录（`.dsh`）的本地子目录名称做模糊处理，避免暴露本地工作区内容。
- 通过 GitHub Actions Trusted Publishing（OIDC）发布本版本，完成 npm Trusted Publisher 配置的首次发布验证。

## [0.1.0] - 2026-12-31

### 新增 / Features

- 首个公开版本，支持 DeepSeek Harness `0.4.1-alpha.1` 及更高版本。
- 包装当前 `ctx.fileReferences.list` 提供者，在对话框输入 `@` 时同时列出会话所跟随工作区环境中所有目录的文件和文件夹：
  - 主工作目录保持内置的相对路径补全、模糊搜索和目录下钻；
  - 其他目录通过会话的 `environment/change` 记录（或工作区默认环境）读取，按与 `session-environment` 相同的规则过滤不存在、位于主目录内、嵌套或符号链接目录；
  - 其他目录候选以正斜杠绝对路径（如 `D:/Project/src/app.ts`）返回和插入；
  - 输入 `@` 时其他目录以文件夹行优先展示，按 `Tab` 下钻；输入关键字时跨所有目录模糊搜索；
  - 每个其他目录独立建立有界索引（默认 50,000 项），工具结果后后台刷新；绝对路径目录查询实时读取；
  - 会话选择远端执行主机时回退到内置提供者；
  - 插件卸载或停用时恢复原始 `list` 方法。
- 提供中英文插件元数据、图标、README、许可证、CI 与 npm Trusted Publishing 发布工作流。