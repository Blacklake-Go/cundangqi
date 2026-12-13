#!/bin/bash
set -euo pipefail
if [[ ! -t 0 ]]; then
  echo '请在本地交互式终端运行 pnpm provision。' >&2
  exit 1
fi
read -r -p '本机管理员姓名：' ADMIN_NAME
read -r -p '企业邮箱：' ADMIN_EMAIL
read -r -p '内置角色（例如 role_super_admin）：' ADMIN_ROLE
read -r -s -p '密码（12 至 128 位，含字母、数字、符号）：' ADMIN_PASSWORD
echo
read -r -s -p '独立认证器的 TOTP 种子（32 位大写 Base32，无填充）：' ADMIN_TOTP_SECRET
echo
export ADMIN_NAME ADMIN_EMAIL ADMIN_ROLE ADMIN_PASSWORD ADMIN_TOTP_SECRET
exec node scripts/local.mjs --provision
