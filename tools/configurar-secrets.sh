#!/usr/bin/env bash
# Tocata — cadastra os secrets do GitHub Actions a partir do Mac (precisa do gh logado e de SSH na VPS).
#   VPS_USER=root bash tools/configurar-secrets.sh
# Gera na VPS uma chave de deploy só do Tocata (/root/.ssh/tocata_deploy), autoriza-a e grava os secrets.
# Nenhuma chave aparece na tela. Para a leitura de PDF por IA, informe a chave quando pedido (fica só no secret SERVIDOR_ENV).
set -euo pipefail
HOST="${VPS_HOST:-159.223.22.82}"; USR="${VPS_USER:-root}"; R="LACibermedicina/tocata"
command -v gh >/dev/null || { echo "Instale e entre no GitHub CLI: brew install gh && gh auth login"; exit 1; }
echo "Gerando chave de deploy em $USR@$HOST…"
ssh "$USR@$HOST" 'set -e; K=$HOME/.ssh/tocata_deploy; [ -f "$K" ] || ssh-keygen -q -t ed25519 -N "" -C tocata-deploy -f "$K"; grep -qF "$(cat "$K.pub")" $HOME/.ssh/authorized_keys 2>/dev/null || cat "$K.pub" >> $HOME/.ssh/authorized_keys'
ssh "$USR@$HOST" 'cat $HOME/.ssh/tocata_deploy' | gh secret set VPS_SSH_KEY -R "$R"
ssh-keyscan -H "$HOST" 2>/dev/null | gh secret set VPS_KNOWN_HOSTS -R "$R"
printf '%s' "$HOST" | gh secret set VPS_HOST -R "$R"
printf '%s' "$USR" | gh secret set VPS_USER -R "$R"
read -r -s -p "ANTHROPIC_API_KEY para a leitura de PDF (Enter para pular): " KEY; echo
if [ -n "$KEY" ]; then printf 'ANTHROPIC_API_KEY=%s\n' "$KEY" | gh secret set SERVIDOR_ENV -R "$R"; fi
echo "Secrets cadastrados em $R: VPS_HOST, VPS_USER, VPS_SSH_KEY, VPS_KNOWN_HOSTS${KEY:+, SERVIDOR_ENV}."
