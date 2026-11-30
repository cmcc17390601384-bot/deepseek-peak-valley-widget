# 一键把本项目推送到 GitHub（需要已装 git，且本机已配置好 GitHub 凭据/SSH）
# 用法：
#   .\push-github.ps1 -RepoUrl https://github.com/<你的用户名>/deepseek-peak-valley-widget.git
param(
  [Parameter(Mandatory = $true)][string]$RepoUrl,
  [string]$Message = "feat: DeepSeek 峰谷计费 16bit 桌面小组件 v1.1.0"
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Test-Path .git)) {
  git init | Out-Null
  git branch -M main
}

git add -A
$status = git status --porcelain
if ($status) { git commit -m $Message } else { Write-Host "没有需要提交的改动。" }

$remotes = git remote
if ($remotes -contains 'origin') {
  git remote set-url origin $RepoUrl
} else {
  git remote add origin $RepoUrl
}

git branch -M main
git push -u origin main

Write-Host ""
Write-Host "已推送。接下来发布一个可自动更新的版本：" -ForegroundColor Green
Write-Host "  1) git tag v1.1.0 && git push origin v1.1.0   # 触发 GitHub Actions 打包 + 发布 Release"
Write-Host "  2) 或在本地：`$env:GH_TOKEN='ghp_xxx'; npm run release"
Write-Host ""
Write-Host "记得把 package.json 里的 build.publish.owner 改成你的 GitHub 用户名（自动更新靠它找 Release）。"
