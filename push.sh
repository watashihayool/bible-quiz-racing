#!/usr/bin/env bash
# 성경 퀴즈 레이싱 1차 빌드 → GitHub Pages 배포 (main + gh-pages 푸시)
# 전제: 사용자가 빈 public 저장소 watashihayool/bible-quiz-racing 을 만들어 둔 상태.
set -euo pipefail

REPO_SLUG="watashihayool/bible-quiz-racing"
SRC="/workspace/work/bible-quiz-racing-deploy"
WORK="/workspace/work/bible-quiz-racing-checkout"

echo "[1/5] 저장소 확인"
gh repo view "$REPO_SLUG" --json name,visibility,defaultBranchRef,isEmpty,url

echo "[2/5] 체크아웃 준비"
rm -rf "$WORK"
git clone "https://github.com/$REPO_SLUG.git" "$WORK" 2>/dev/null || {
  mkdir -p "$WORK"
  git -C "$WORK" init -q -b main
  git -C "$WORK" remote add origin "https://github.com/$REPO_SLUG.git"
}
cd "$WORK"
git config user.name "hayool"
git config user.email "345085871+watashihayool@users.noreply.github.com"

echo "[3/5] 배포물 복사 (.dev/, 스크린샷 제외)"
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete --exclude '.git' --exclude '.dev' --exclude '.DS_Store' "$SRC/" "$WORK/"
else
  # rsync 없는 환경: .git/.dev/.DS_Store 제외하고 복사
  find "$WORK" -mindepth 1 -maxdepth 1 -not -name '.git' -exec rm -rf {} +
  ( cd "$SRC" && tar -cf - --exclude='.git' --exclude='.dev' --exclude='.DS_Store' . ) | ( cd "$WORK" && tar -xf - )
fi
ls -R | head -40

echo "[4/5] 커밋"
git checkout -B main >/dev/null 2>&1 || true
git add -A
git commit -m "1차 빌드: 3D 주행·퀴즈·아이템·HUD" || echo "(커밋할 변경 없음)"
git push -u origin main

echo "[5/5] gh-pages 브랜치도 같은 내용으로 푸시"
git branch -f gh-pages main
git push -f origin gh-pages

echo "완료. Pages 상태:"
gh api "repos/$REPO_SLUG/pages" 2>&1 | head -5
