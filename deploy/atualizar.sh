#!/usr/bin/env bash
# Tocata — atualização automática na VPS (timer systemd a cada 2 min, instalado por bootstrap-vps.sh).
# Puxa o GitHub; quando a branch muda e os testes do GitHub Actions passaram, publica:
#   teste -> /opt/tocata-teste (https://tocata.m3d.pro/teste/)      main -> /opt/tocata (https://tocata.m3d.pro/)
# Também emite o HTTPS sozinho assim que o DNS de tocata.m3d.pro apontar para esta VPS.
set -Eeuo pipefail
exec 9>/run/tocata-atualizar.lock
flock -n 9 || exit 0
REPO_URL="${TOCATA_REPO:-https://github.com/LACibermedicina/tocata.git}"
API="https://api.github.com/repos/LACibermedicina/tocata"
SRC=/opt/tocata-src
DOMINIO=tocata.m3d.pro
LOG=/var/log/tocata-atualizar.log
log(){ printf '%s %s\n' "$(date -Is)" "$*" >> "$LOG"; }

[ -d "$SRC/.git" ] || git clone -q "$REPO_URL" "$SRC"
git -C "$SRC" fetch -q --prune origin '+refs/heads/*:refs/remotes/origin/*'

# conclusão dos testes no GitHub para um commit: success | failure | pending | none
ci_status() {
  curl -fsS -m 20 -H 'Accept: application/vnd.github+json' "$API/commits/$1/check-runs" 2>/dev/null | python3 -c '
import json,sys
try: runs=json.load(sys.stdin).get("check_runs",[])
except Exception: print("pending"); sys.exit()
t=[r for r in runs if r.get("name")=="testes"] or runs
if not t: print("none")
elif any(r.get("status")!="completed" for r in t): print("pending")
elif all(r.get("conclusion") in ("success","skipped","neutral") for r in t): print("success")
else: print("failure")' || echo pending
}

publicar() { # $1 branch  $2 ambiente
  local br="$1" amb="$2" dir sha atual st tmp
  dir=/opt/tocata; [ "$amb" = teste ] && dir=/opt/tocata-teste
  git -C "$SRC" rev-parse -q --verify "origin/$br" >/dev/null || return 0
  sha="$(git -C "$SRC" rev-parse "origin/$br")"
  atual="$(cat "$dir/.versao-git" 2>/dev/null || true)"
  [ "$sha" = "$atual" ] && return 0
  [ -f "$dir/.falhou-$sha" ] && return 0
  st="$(ci_status "$sha")"
  # commits com [skip ci] não têm testes; os demais esperam o GitHub Actions
  local msg; msg="$(git -C "$SRC" log -1 --format=%B "$sha")"
  if [ "$st" = none ] && [[ "$msg" != *"[skip ci]"* ]]; then
    local idade=$(( $(date +%s) - $(git -C "$SRC" log -1 --format=%ct "$sha") ))
    [ "$idade" -lt 900 ] && st=pending || st=success
  fi
  case "$st" in
    pending) return 0 ;;
    failure) log "$amb: ${sha:0:7} reprovado nos testes do GitHub; mantendo ${atual:0:7}"; touch "$dir/.falhou-$sha"; return 0 ;;
  esac
  local antes="${atual:-nenhuma}"
  log "$amb: publicando ${sha:0:7} (antes ${antes:0:7})"
  tmp="$(mktemp -d)"
  git -C "$SRC" archive "$sha" | tar -x -C "$tmp"
  mkdir -p "$dir"
  rsync -a --delete --exclude '.env' --exclude '.env.gerado' --exclude '.env.segredos' --exclude 'data/' --exclude '.versao-git' --exclude '.falhou-*' "$tmp/" "$dir/"
  rm -rf "$tmp"
  if [ ! -f "$dir/.env" ]; then bash "$dir/deploy/setup-vps.sh" --ambiente "$amb" --sem-ufw >> "$LOG" 2>&1; fi
  if bash "$dir/deploy/remote-deploy.sh" --ambiente "$amb" >> "$LOG" 2>&1; then
    echo "$sha" > "$dir/.versao-git"; log "$amb: ok ${sha:0:7}"
  else
    touch "$dir/.falhou-$sha"; log "$amb: FALHOU ${sha:0:7} (rollback feito pelo remote-deploy)"
  fi
  # o próprio atualizador também se atualiza
  install -m 755 "$dir/deploy/atualizar.sh" /usr/local/sbin/tocata-atualizar 2>/dev/null || true
}

publicar teste teste
publicar main producao

# HTTPS automático quando o DNS ficar pronto (no máximo uma tentativa por hora)
if [ ! -d "/etc/letsencrypt/live/$DOMINIO" ] && [ -f /etc/nginx/sites-enabled/tocata ]; then
  marca=/run/tocata-certbot.tentativa
  if [ ! -f "$marca" ] || [ $(( $(date +%s) - $(stat -c %Y "$marca") )) -gt 3600 ]; then
    touch "$marca"
    ip_vps="$(curl -fsS4 -m 10 https://api.ipify.org || true)"; ip_dns="$(dig +short A "$DOMINIO" | tail -n1 || true)"
    if [ -n "$ip_dns" ] && [ "$ip_dns" = "$ip_vps" ]; then
      certbot --nginx -d "$DOMINIO" --non-interactive --agree-tos --keep-until-expiring --register-unsafely-without-email --redirect >> "$LOG" 2>&1 && log "HTTPS emitido para $DOMINIO" || log "certbot falhou; nova tentativa em 1 h"
    fi
  fi
fi
