# Segurança

## Modelo

O Pod Graph é um site estático. As exportações do cluster são lidas com a File API e processadas apenas na memória da aba; nada é enviado pela rede. O app não fala com a API do Kubernetes nem com APIs de nuvem — quem coleta é você, com as suas credenciais, usando `collect.sh` ou os comandos de CLI.

## Medidas

**No navegador**
- Content-Security-Policy (via `<meta>` no build): `default-src 'none'`, scripts só da própria origem, `connect-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`. Qualquer conexão a outro domínio é bloqueada.
- `referrer` desativado; nenhum script, fonte ou imagem de terceiros.
- Todo conteúdo dos arquivos é renderizado como texto pelo React — não há `innerHTML`.
- Valores de `Secret` (`data`, `stringData` e a anotação `last-applied-configuration`) são descartados na leitura e nunca ficam em memória; só os nomes das chaves são mantidos.
- YAML lido com limite de aliases (proteção contra "billion laughs").

**No coletor (`public/collect.sh`)**
- Somente chamadas de leitura (`get`, `list`, `describe`).
- Secrets são exportados apenas com metadados, tipo e nomes das chaves (filtrados com `jq` antes de gravar).
- `managedFields` removidos.

**Na cadeia de build**
- Actions fixadas por SHA de commit; `permissions` mínimas por job; `persist-credentials: false`.
- `npm ci --ignore-scripts` e `.npmrc` com `ignore-scripts=true`; `npm audit signatures` no CI.

## Reportar uma vulnerabilidade

Abra um *security advisory* privado no repositório.
