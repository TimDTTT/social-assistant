#!/usr/bin/env bash
# 一键安装和更新（Ubuntu 22.04 / 24.04）。已有的设置和数据不会被改动
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo "请用：sudo bash install.sh"; exit 1; }

if ! docker compose version >/dev/null 2>&1; then
  echo "== 安装 Docker"
  apt-get update -q
  apt-get install -y -q docker.io docker-compose-v2 docker-buildx
  systemctl enable --now docker
fi

if [ ! -f .env ]; then
  while :; do
    read -rp "域名（例如 app.example.com，不带 https://）：" domain
    [[ "$domain" =~ ^([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$ ]] && break
    echo "格式不对，请再填一次"
  done
  while :; do
    read -rp "联系邮箱（会公开显示在隐私政策里）：" mail
    [[ "$mail" =~ ^[^[:space:]@\'\"\$\\]+@[^[:space:]@\'\"\$\\]+\.[a-zA-Z]+$ ]] && break
    echo "格式不对，请再填一次"
  done
  while :; do
    read -rp "公司或产品名称：" company
    [[ -n "$company" && ! "$company" =~ [\'\"\$\\#] ]] && break
    echo "不能为空，也不要带引号、\$、# 或反斜杠"
  done
  invite=$(openssl rand -hex 4); secret=$(openssl rand -hex 32)
  umask 077
  sed -e "s|^DOMAIN=.*|DOMAIN=$domain|" -e "s|^APP_URL=.*|APP_URL=https://$domain|" -e "s|^APP_SECRET=.*|APP_SECRET=$secret|" -e "s|^INVITE_CODE=.*|INVITE_CODE=$invite|" .env.example | grep -vE '^(COMPANY_NAME|CONTACT_EMAIL)=' > .env.tmp
  printf '\nCOMPANY_NAME=%s\nCONTACT_EMAIL=%s\n' "$company" "$mail" >> .env.tmp
  mv .env.tmp .env
fi

echo "== 构建并启动，第一次要几分钟"
docker compose up -d --build

domain=$(sed -n 's/^DOMAIN=//p' .env)
echo "== 等待网址就绪"
for _ in $(seq 40); do
  if curl -fsS -m 5 "https://$domain/healthz" >/dev/null 2>&1; then
    echo; echo "装好了：https://$domain"
    echo "邀请码：$(sed -n 's/^INVITE_CODE=//p' .env)"
    echo "请另外保存一份 .env，里面的 APP_SECRET 丢了，卖家要重新连接所有账号。"
    exit 0
  fi
  sleep 3
done
echo "程序已启动，但 https://$domain 还打不开。请检查：域名是否解析到这台服务器，80 和 443 端口是否开放。"
echo "查看记录：docker compose logs --tail 50"
exit 1
