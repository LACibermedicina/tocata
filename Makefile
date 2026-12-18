# Tocata — atalhos de desenvolvimento e operação
.PHONY: run front check test test-api test-music test-senha test-omr zip setup-teste setup-prod
DATA ?= /tmp/tocata-dev
front:          ## compila a interface em public/index.html (three.js + pdf.js; precisa de rede na 1ª vez)
	cd front && npm install --no-audit --no-fund && node build.mjs ../public/index.html
run: public/index.html   ## servidor local em http://127.0.0.1:3000 (root / dev-root-123456)
	DATA_DIR=$(DATA) ROOT_PASSWORD=dev-root-123456 COOKIE_SECURE=false node server.js
public/index.html:
	$(MAKE) front
check:          ## sintaxe do servidor, testes e scripts
	@for f in server.js lib/*.js tests/*.js; do node --check $$f || exit 1; done
	@bash -n deploy/setup-vps.sh && bash -n deploy/remote-deploy.sh && bash -n deploy/bootstrap-vps.sh && bash -n deploy/atualizar.sh && sh -n deploy/backup.sh && echo "check ok"
test-music:     ## parser, juiz, dedilhados, formação, adaptação, fusão, verificação, títulos, hinário (20)
	node tests/music.test.mjs
test-senha:     ## política de senhas (7)
	node tests/senha.test.js
test-omr:       ## provedores de IA (17)
	node tests/omr.test.js
test-api:       ## API, RBAC, LGPD, importações e playlists contra um servidor temporário (IA simulada)
	@rm -rf /tmp/tocata-td && (DATA_DIR=/tmp/tocata-td PORT=3999 ROOT_PASSWORD=testroot-123456 COOKIE_SECURE=false TM3D_CODIGOS=TESTE-M3D OMR_ESPERA_MIN_MS=10 OMR_ESPERA_MAX_MS=100 ANTHROPIC_API_KEY=teste ANTHROPIC_BASE_URL=http://127.0.0.1:3998 node server.js >/tmp/tocata-test.log 2>&1 & echo $$! > /tmp/tocata-test.pid); sleep 1.5
	@node tests/api.test.js; R=$$?; kill `cat /tmp/tocata-test.pid`; exit $$R
test: check test-music test-senha test-omr test-api
zip:            ## pacote para envio
	cd .. && zip -qr tocata-v$$(node -p "require('./tocata/package.json').version").zip tocata -x 'tocata/.git/*' 'tocata/data/*' 'tocata/.env' 'tocata/.env.gerado' 'tocata/.env.segredos' 'tocata/front/node_modules/*' 'tocata/public/index.html'
setup-teste:    ## na VPS: configurar homologação
	sudo bash deploy/setup-vps.sh --ambiente teste
setup-prod:     ## na VPS: configurar produção
	sudo bash deploy/setup-vps.sh --ambiente producao
