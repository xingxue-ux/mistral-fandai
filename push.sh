#!/bin/sh
# push.sh — 把本地仓库推到 GitHub 空仓库。
# 用法：GITHUB_TOKEN=ghp_xxx sh push.sh <owner>/<repo>
#   例：GITHUB_TOKEN=ghp_xxx sh push.sh yourname/mistral-fandai
# 推送成功后建议执行：git remote set-url origin https://github.com/<owner>/<repo>.git
# 以免 token 留在 .git/config 里。
set -eu

REPO="${1:?用法: GITHUB_TOKEN=xxx sh push.sh owner/repo}"
TOKEN="${GITHUB_TOKEN:?需要 GITHUB_TOKEN 环境变量}"

git remote remove origin 2>/dev/null || true
git remote add origin "https://x-access-token:${TOKEN}@github.com/${REPO}.git"
git branch -M main
git push -u origin main
echo "已推送：https://github.com/${REPO}"
echo "收尾：git remote set-url origin https://github.com/${REPO}.git"
