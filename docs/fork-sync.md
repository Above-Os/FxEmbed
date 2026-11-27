# FxEmbed fork 同步与发布

本地 `main` 同步原仓库的代码，并保存 GitHub Actions 的手动入口。`codex/twitter-request-session` 包含上游代码和每次请求传入 X 凭据的改动。部署和发布都使用功能分支的代码。

## 首次设置

`origin` 指向自己的 fork。如果 `git remote -v` 里还没有 `upstream`，添加原仓库：

```bash
git remote add upstream https://github.com/FxEmbed/FxEmbed.git
```

## 每次同步上游

先确认 `git status --short` 没有输出，再执行：

```bash
git fetch origin
git fetch upstream
git switch main
git merge upstream/main
git switch codex/twitter-request-session
git rebase upstream/main
```

如果 `main` 合并上游时遇到冲突，解决后用 `git add <文件>` 和 `git merge --continue` 继续。如果功能分支 rebase 时遇到冲突，解决后用 `git add <文件>` 和 `git rebase --continue` 继续，也可以用 `git rebase --abort` 退回 rebase 前的状态。

在功能分支重建并启动本地容器：

```bash
docker compose up -d --build
```

用同一个查询接口分别验证带两个 X 凭据头和不带凭据头的请求。

## 推送并运行 CI

首次发布功能分支：

```bash
git push -u origin codex/twitter-request-session
```

已发布的功能分支在 rebase 后会生成新的提交 ID。确认远端没有其他人待合并的工作后，用带 lease 的推送更新该分支：

```bash
git push --force-with-lease origin codex/twitter-request-session
```

推送功能分支会运行 **FxEmbed Fork CI**，检查 Worker 代码格式，编译 Atmosphere 和 Worker，再跑测试。可以在 fork 的 GitHub Actions 页面查看结果。

**FxEmbed Manual** 的入口文件在 `main`。把该分支推到 fork 后，在 **Actions → FxEmbed Manual → Run workflow** 中选 `main`。将 `image_tag` 留空可只运行 CI，填写 `v1.0.0` 这样的版本号可在检查通过后发布镜像。两种操作都使用 `codex/twitter-request-session` 的代码。

## 按版本发布 Docker 镜像

在 fork 的 **Settings → Secrets and variables → Actions** 下配置：

- Variable `DOCKERHUB_IMAGE`，填镜像仓库名，例如 `my-account/fxembed`。
- Secret `DOCKERHUB_USERNAME`，填 Docker Hub 用户名。
- Secret `DOCKERHUB_PASS`，填对该镜像仓库有写权限的 Docker Hub access token。

在功能分支上为待发布的版本打 tag，再单独推送该 tag：

```bash
git switch codex/twitter-request-session
git tag fxembed-v1.0.0
git push origin refs/tags/fxembed-v1.0.0
```

构建和测试通过后，CI 会把 `linux/amd64` 和 `linux/arm64` 镜像发布到 `DOCKERHUB_IMAGE:v1.0.0`。每次发布请换用新的版本号。X 的 Cookie 由调用方逐次传入，CI 不需要这些值。
