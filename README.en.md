# dsh-workspace-file-references

English | [中文](README.md) | [Changelog](CHANGELOG.md)

[![CI](https://github.com/vrvtvy/dsh-workspace-file-references/actions/workflows/ci.yml/badge.svg)](https://github.com/vrvtvy/dsh-workspace-file-references/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-workspace-file-references.svg)](https://www.npmjs.com/package/dsh-workspace-file-references)
[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
[![awesome-dsh-plugin](https://img.shields.io/badge/awesome--dsh--plugin-listed-4D6BFE?style=flat-square)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)

A [DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/) (DSH) plugin: when you type `@` in the composer to reference files, it lists files and folders from **every directory** of the session's workspace environment, not only the main working directory.

DSH workspaces support adding multiple directories, but the built-in file-reference provider `@deepseek-ai/dsh-file-reference-local` indexes only the session's main working directory. This plugin wraps the active `ctx.fileReferences.list` and merges candidates from the other directories of the workspace environment the session follows, while keeping all built-in provider behavior.

## What it looks like

After typing `@`, other workspace directories appear first as folder rows, for example `Project/` (located at `D:`), followed by the main directory's entries as before:

![Other workspace directory Project/ appears at the top of the @ menu](docs/assets/at-mention.png)

Press `Tab` to descend into another directory; typing a keyword fuzzy-searches across all directories:

![Cross-directory fuzzy search matches dsh-tool-policy-manager](docs/assets/fuzzy-search.png)

Picking a file in another directory inserts it as an atomic reference with a forward-slash absolute path; clicking the chip previews the file in the right sidebar:

```text
@D:/Project/dsh-tool-policy-manager/package.json
```

## Features

- Keeps the built-in `file-reference-local` provider's relative-path completion, fuzzy search, directory drill-down, and remote execution-host behavior for the main working directory.
- Scans the other directories of the environment the session follows (`environment/change` record, or the workspace default environment) and merges their candidates into the `@` menu.
- Other-directory candidates are inserted as absolute forward-slash paths (for example `D:/Project/src/app.ts`); main-directory candidates remain relative.
- Typing `@` lists other workspace directories first as folder rows; `Tab` descends into them; a keyword fuzzy-searches all directories.
- Each other directory has its own bounded index (default 50,000 entries) refreshed in the background after tool results; directory listings are always read live.
- No network requests and no data uploads.

## How it works

1. On mount, the plugin wraps the active `ctx.fileReferences.list`. Each call runs the original provider in parallel (main-directory and remote execution-host behavior is unchanged) and adds candidates from the other directories.
2. Other directories come from the session's `environment/change` record (falling back to the workspace default environment, or the creator's environment for subagents), read through `workspaceRegistry.environments`.
3. The same filter rules as `@deepseek-ai/dsh-session-environment`: only existing physical directories outside the main folder that are not contained by another listed directory; symlinks are not followed.
4. An empty query returns only the other-directory roots without scanning; a non-empty bare query uses one bounded breadth-first index per root, ranked with the built-in provider's scoring; a query containing `/` lists a directory live.
5. Tool results mark indexes stale; the next bare query answers from the old index while a replacement builds in the background.
6. Unloading or disabling the plugin, or switching providers, restores the original `list` method.

## Install

**From npm (recommended):**

```sh
dsh plugin --profile <profile> add dsh-workspace-file-references
```

The Desktop app manages its own profile: open **Plugins → Add plugin** and enter `dsh-workspace-file-references`.

**From a source directory:**

```sh
git clone https://github.com/vrvtvy/dsh-workspace-file-references.git
```

In **Plugins → Add plugin**, enter the absolute path of the cloned directory (for example `D:/Project/dsh-workspace-file-references`), or use the CLI's `add <absolute path>`.

After installation, confirm **Workspace file mentions** is running in the plugin list.

## Configuration (optional)

Override the row id `workspace-file-references` in the profile's `cordis.patch.yml`:

```yaml
- id: workspace-file-references
  config:
    maxResults: 20
    maxEntries: 50000
    excludedDirectories: ['.git', 'node_modules', 'dist']
```

| Field | Default | Meaning |
| --- | --- | --- |
| `maxResults` | `20` | Maximum candidates returned for one query |
| `maxEntries` | `50000` | Maximum entries indexed per other directory |
| `excludedDirectories` | `['.git','node_modules','dist','build','out','coverage','target','.next','.nuxt','.turbo','.venv','__pycache__','.pytest_cache','.mypy_cache','.gradle']` | Directory basenames omitted from traversal and candidates (no path separators) |

## Compatibility

- Targets DSH `>=0.4.1-alpha.1`; verified on the `0.4.1-alpha.1` Desktop app.
- Relies on the host-provided `fileReferences`, `agents`, `workingDirectory`, `workspaceRegistry` services and the `environment/change` event from `@deepseek-ai/dsh-session-environment`.
- If upstream changes how `ctx.fileReferences` is provided or the `environment/change` shape, the plugin may need an update.

## Limitations

- Local sessions only; a session on a remote execution host falls back to the built-in provider and lists no other directories.
- Only existing directories of the followed workspace environment outside the main folder are included; `.gitignore` is not read and only `excludedDirectories` are omitted.
- Symlinks are not followed.
- Other directories use absolute paths; while drilling, the client breadcrumb shows forms like `Workspace > D: > Project`, which is existing client display logic.
- The inserted reference chip keeps the client's existing label behavior (only the file name, e.g. `package.json`); the location is visible in the menu.
- Implemented by wrapping the active `ctx.fileReferences.list`; if another plugin also wraps the method, unload restores the chain in order.

## Test

```sh
npm test
```

The tests cover candidate ranking, absolute-path detection, tree traversal and exclusions, empty queries, cross-directory fuzzy search, absolute directory listings, unload restoration, and manifest packing.

## License

[MIT](LICENSE)
