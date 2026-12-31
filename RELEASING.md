# 发布流程 / Releasing

本仓库通过 **GitHub Release 触发**自动发布到 npm，使用 **Trusted Publishing（OIDC）**：workflow 不保存任何 npm token，由 GitHub Actions 的短期身份向 npm 换取一次性发布凭证，并自动附带 provenance。

This repository publishes to npm from a **GitHub Release** through **Trusted Publishing (OIDC)** with provenance attestation and no stored npm token.

## 当前状态 / Current status

- 首个版本 `0.1.0` 已于 2026-12-31 发布到 npm 官方源（`latest` = `0.1.0`）。
- npm **Trusted Publishing** 已配置完成：
  - Organization or user: `vrvtvy`
  - Repository: `dsh-workspace-file-references`
  - Workflow filename: `release.yml`
  - Permissions: `publish`（`createPackage`，同时包含 `createStagedPackage`）
- 之后发布新版本只需按下方步骤推送 tag 并创建 GitHub Release，无需本机 npm 登录或 2FA 验证。

## 重新绑定 Trusted Publisher（仅迁移仓库或重建配置时需要）

在 npm 包页面 <https://www.npmjs.com/package/dsh-workspace-file-references/access> 的 **Trusted Publisher → GitHub Actions** 填写上表字段；或用 CLI（需本机已登录 npm 并完成一次 2FA 验证）：

```sh
npm trust github dsh-workspace-file-references \
  --repo vrvtvy/dsh-workspace-file-references \
  --file release.yml --allow-publish --yes \
  --registry=https://registry.npmjs.org/
```

## 每次发版 / Every release

```sh
# 1. 提升版本号
npm version patch --no-git-tag-version   # 或 minor / major

# 2. 在 CHANGELOG.md 添加新版本条目

# 3. 跑测试并提交推送
npm test
git add -A && git commit -m "chore: release vX.Y.Z" && git push

# 4. 打标签并推送
git tag -a vX.Y.Z -m "dsh-workspace-file-references X.Y.Z" && git push origin vX.Y.Z

# 5. 建 GitHub Release（published 事件触发 release.yml）
gh release create vX.Y.Z --title "vX.Y.Z" --generate-notes
```

`release.yml` 会依次执行：`npm test` → 标签与版本校验 → `npm pack` → 幂等 `npm publish`（若该版本已在 npm 上则跳过发布步骤）→ 回查 registry 确认版本可获取 → 把 `.tgz` 和 `SHA256SUMS.txt` 上传到 GitHub Release 附件。

## 语义门禁与幂等 / Gates & idempotency

1. **标签匹配**：Release tag 必须等于 `v${package.json.version}`。
2. **预发布状态一致**：版本含 `-` 后缀时 Release 必须为 prerelease；反之亦然。
3. **dist-tag 路由**：预发布只发 `next`，稳定版才发 `latest`。
4. **latest 不回退**：仅在需要真正执行 `npm publish` 时校验。
5. **打包内容门禁**：CI 在每次 push / PR 时运行 `npm test` 与 `npm pack --dry-run`。

## 预发布 / Prereleases

版本带后缀（如 `0.2.0-beta.1`）时 `gh release create` 加 `--prerelease`，包发到 `next` 标签：

```sh
gh release create v0.2.0-beta.1 --prerelease --title "v0.2.0-beta.1" --generate-notes
npm install dsh-workspace-file-references@next
```

## 失败恢复 / Recovery

- **门禁失败**：修正后删除错误 Release 重建，或手动运行 `gh workflow run release.yml -f tag=vX.Y.Z`。
- **npm 上已存在该版本**：不能覆盖同版本 tarball，请升补丁号发新版本。
- **workflow 没跑**：确认 GitHub Release 是 **published**（draft 不触发），再手动运行 workflow。
