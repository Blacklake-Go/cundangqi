#!/bin/bash
set -euo pipefail
if [[ ! -t 0 ]]; then
  echo '请在本地交互式终端运行 pnpm provision。' >&2
  exit 1
fi
read -r -p '本机管理员姓名：' ADMIN_NAME
read -r -p '企业邮箱：' ADMIN_EMAIL
read -r -p '内置角色（例如 role_super_admin）：' ADMIN_ROLE
read -r -s -p '密码（15 至 128 个字符）：' ADMIN_PASSWORD
echo
ADMIN_TOTP_SECRET=''
if [[ "$ADMIN_ROLE" != role_super_admin ]]; then
  read -r -s -p '独立认证器的 TOTP 种子（32 位大写 Base32，无填充）：' ADMIN_TOTP_SECRET
  echo
fi
export ADMIN_NAME ADMIN_EMAIL ADMIN_ROLE ADMIN_PASSWORD ADMIN_TOTP_SECRET
exec node scripts/local.mjs --provision
