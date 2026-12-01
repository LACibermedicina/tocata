#!/usr/bin/env bash
# Tocata — instalação na VPS com um único comando (rode como root na 159.223.22.82):
#   curl -fsSL https://raw.githubusercontent.com/LACibermedicina/tocata/main/deploy/bootstrap-vps.sh | sudo bash
# O que faz: clona o repositório em /opt/tocata-src, instala o atualizador automático (timer systemd a cada 2 min),
# configura homologação (/teste/, porta 3502) e produção (/, porta 3501) com Docker + Nginx e emite o HTTPS
# assim que o DNS de tocata.m3d.pro apontar para esta VPS. Não mexe no firewall nem nos outros sites.
set -Eeuo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Rode como root (sudo)."; exit 1; }
REPO_URL="${TOCATA_REPO:-https://github.com/LACibermedicina/tocata.git}"
SRC=/opt/tocata-src
log(){ printf '\n\033[1;35m[tocata]\033[0m %s\n' "$*"; }
export DEBIAN_FRONTEND=noninteractive

livre=$(df -BG --output=avail / | tail -1 | tr -dc 0-9)
if [ "${livre:-0}" -lt 3 ]; then
  echo "Só ${livre} GB livres em /. O build do Tocata precisa de ~3 GB. Libere espaço (ex.: docker system prune -af) e rode de novo."; exit 1
fi

log "Pacotes base"
apt-get update -qq
apt-get install -y -qq git rsync curl dnsutils python3 ca-certificates >/dev/null

log "Código em $SRC"
if [ -d "$SRC/.git" ]; then git -C "$SRC" fetch -q --prune origin '+refs/heads/*:refs/remotes/origin/*'
else git clone -q "$REPO_URL" "$SRC"; fi
git -C "$SRC" checkout -q --detach origin/main 2>/dev/null || true

log "Atualizador automático (systemd, a cada 2 min)"
install -m 755 "$SRC/deploy/atualizar.sh" /usr/local/sbin/tocata-atualizar
cat > /etc/systemd/system/tocata-atualizar.service <<EOT
[Unit]
Description=Tocata: publica teste e main do GitHub quando os testes passam
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/tocata-atualizar
TimeoutStartSec=1800
Nice=5
EOT
cat > /etc/systemd/system/tocata-atualizar.timer <<EOT
[Unit]
Description=Tocata: conferir o GitHub a cada 2 minutos

[Timer]
OnBootSec=2min
OnUnitActiveSec=2min
RandomizedDelaySec=15s

[Install]
WantedBy=timers.target
EOT
systemctl daemon-reload
systemctl enable -q --now tocata-atualizar.timer

log "Primeira publicação (pode levar alguns minutos: build Docker de teste e produção)"
touch /var/log/tocata-atualizar.log
/usr/local/sbin/tocata-atualizar || true
tail -n 20 /var/log/tocata-atualizar.log || true

ok_t=$(curl -fsS -m 5 http://127.0.0.1:3502/teste/versao 2>/dev/null || echo "ainda não (aguardando testes do GitHub ou build)")
ok_p=$(curl -fsS -m 5 http://127.0.0.1:3501/versao 2>/dev/null || echo "ainda não (aguardando testes do GitHub ou build)")
cat <<MSG

Tocata instalado.
  homologação  http://127.0.0.1:3502/teste/  ->  $ok_t
  produção     http://127.0.0.1:3501/        ->  $ok_p
  site         https://tocata.m3d.pro/  e  /teste/   (HTTPS é emitido sozinho quando o registro A 'tocata' apontar para esta VPS)
  senha root   sudo cat /opt/tocata-teste/.env.gerado   |   sudo cat /opt/tocata/.env.gerado
  leitura IA   coloque ANTHROPIC_API_KEY=sk-ant-api... em /opt/tocata/.env.segredos e /opt/tocata-teste/.env.segredos
  log          tail -f /var/log/tocata-atualizar.log      status: systemctl list-timers tocata-atualizar.timer
Daqui em diante: push na branch teste publica /teste/; o workflow "promover" (ou push em main) publica a produção.
MSG
