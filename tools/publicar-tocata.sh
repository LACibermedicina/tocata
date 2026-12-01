#!/usr/bin/env bash
# Tocata — primeiro envio ao GitHub (LACibermedicina/tocata). Rode NO MAC, de dentro da pasta descompactada:
#   bash tools/publicar-tocata.sh
# Cria as branches main e teste com "[skip ci]" (nenhum deploy roda antes de você cadastrar os secrets).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f server.js ] && [ -f front/build.mjs ] || { echo "Rode de dentro da pasta do Tocata (onde está server.js)."; exit 1; }
REPO="${REPO:-https://github.com/LACibermedicina/tocata.git}"
VERSAO="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' package.json)"
if [ ! -d .git ]; then
  git init -q -b main
  git remote add origin "$REPO"
fi
git add -A
git commit -q -m "Tocata v$VERSAO: protótipo, servidor, RBAC, LGPD e deploy [skip ci]" || echo "Nada novo para commitar."
git push -u origin main
git push origin main:teste
echo
echo "Código no GitHub: main e teste."
if command -v gh >/dev/null 2>&1; then
  gh repo edit LACibermedicina/tocata --default-branch teste >/dev/null && echo "Branch padrão: teste (o botão 'Run workflow' aparece nela)."
fi
cat <<MSG

Próximos passos (README, seção Publicar e atualizar):
  1. Na VPS, uma vez: curl -fsSL https://raw.githubusercontent.com/LACibermedicina/tocata/main/deploy/bootstrap-vps.sh | sudo bash
  2. DNS na Hostinger: registro A  tocata -> 159.223.22.82  (não cadastre como site/CDN).
  3. Daí em diante a VPS publica sozinha cada push aprovado nos testes.
MSG
