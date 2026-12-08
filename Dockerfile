# Tocata — imagem de produção. Estágio 1 compila a interface (three.js + pdf.js num único index.html);
# estágio 2 roda o servidor Node 22 sem dependências npm.
FROM node:22-alpine AS front
WORKDIR /b/front
COPY front/package.json ./
RUN npm install --no-audit --no-fund
COPY front/ ./
COPY lib/*.mjs /b/lib/
RUN node build.mjs /b/index.html

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
COPY --chown=node:node package.json server.js ./
COPY --chown=node:node lib/ ./lib/
COPY --chown=node:node public/ ./public/
COPY --from=front --chown=node:node /b/index.html ./public/index.html
# qpdf: divide PDFs longos em lotes de páginas para a leitura por IA
RUN apk add --no-cache qpdf poppler-utils && mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
VOLUME /data
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null 2>&1 || exit 1
CMD ["node", "server.js"]
