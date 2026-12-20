# Checkout e rastreio em ambiente isolado

Em 20/12/2026, a ponta de migration/rust-cloudflare foi verificada com git ls-remote e git rev-parse HEAD. Ambas indicaram d3edacdda3e5ad4c5b7c6567ecc82c75b920ba55. A reprodução começou de um clone novo. A branch QA preserva somente o teste, o relatório e a exclusão dessa branch da publicação automática. Os fontes Rust e a configuração do Worker permanecem idênticos à base.

## Comandos

Em Linux, usar Node 24, Rust 1.100.1, worker-build 0.9.0, wasm-bindgen 0.2.130, PostgreSQL 17.12 com pgcrypto e binários initdb e pg_ctl no PATH. O ambiente usou @embedded-postgres/linux-x64@17.12.0-beta.19 e pg 8.23.1 instalados em diretório auxiliar, com pg acessível por link em node_modules. Usar a versão estendida de local-checkout.mjs entregue com este relatório.

```bash
git ls-remote origin refs/heads/migration/rust-cloudflare
git rev-parse HEAD
npm ci --ignore-scripts --no-audit --no-fund
# Se pg não estiver instalado no diretório auxiliar
npm install --no-save --ignore-scripts --package-lock=false pg@8.23.1
cargo install worker-build --version 0.9.0 --locked
rustup target add wasm32-unknown-unknown
cargo test --locked --manifest-path rust/Cargo.toml
cargo test --locked --manifest-path rust/worker/Cargo.toml
cargo build --locked --manifest-path rust/worker/Cargo.toml --target wasm32-unknown-unknown --release
export WASM_BINDGEN_BIN="$(command -v wasm-bindgen)"
export ESBUILD_BIN="$PWD/node_modules/.bin/esbuild"
export WRANGLER_SEND_METRICS=false
(cd rust/worker && worker-build --release --no-opt)
node_modules/.bin/wrangler dev --local --ip 127.0.0.1 --port 8793
# Em outro terminal, a partir da raiz
node tests/rust-hml.mjs
bash rust/worker/tests/local-checkout.sh
```

Neste executor, a enumeração de interfaces retornou EPERM. Apenas para os testes locais, o Node recebeu um preload que informa somente a interface de loopback a os.networkInterfaces. As conexões TCP são reais.

## Evidência

- 17 testes do núcleo, 6 do Worker e 14 verificações HTTP com configurações padrão. O pacote original respondeu 503 a POST de checkout e rastreio sem configuração e 405 a GET.
- SHA-256 de rust/worker/build/index_bg.wasm do pacote original: 290262cdf41d6fc6670a00cf5f7e216c7ada3eab375a00ade5c0bcbd107af470.
- O script recompila o Worker em um diretório temporário vazio. Somente nessa cópia a conexão de checkout usa 127.0.0.1:55433 com SCRAM sem TLS. Nenhuma alteração nos fontes Rust da branch.
- Dois bancos novos verificam os contratos SQL mínimos. Um terceiro aplica neon/migrations 001, 013, 014, 100 a 104 e rust/worker/tests/sql 105 a 108. A tabela dp.orders de 001 já contém created_at para o rastreio. Não foi testado o conjunto inteiro de migrações do ERP.
- O Miniflare executa o shim e o fetch do Worker. As respostas de sessão e Siteverify são sintéticas. Uma ponte HTTP local confere o contrato do Neon e só aceita a consulta parametrizada fixa de rastreio. O login de rastreio consulta o PostgreSQL real. A primeira execução da ponte falhou com 503 porque a opção de redirecionamento error não era aceita pelo runtime. A opção manual impede seguir redirecionamentos e resolveu o problema.
- A sessão de funcionário e a identidade inconsistente são rejeitadas com 401. Origem ou desafio incorreto, ausência de vínculo de CPF ou perfil divergente geram 403.
- Duas requisições de mesa simultâneas recebem 201 e 200 com referência idêntica. Conteúdo divergente recebe 409. A entrega de teste gera 201, a repetição por outra conta recebe 409 e a mesma conta recebe 200. Os valores persistidos são 1050 centavos em produtos e 1000 em frete.
- POST /api/delivery-status retorna 400 para identificador inválido, 200 com apenas o status awaiting_acceptance para entrega recente e 404 tanto para pedido inexistente quanto para o mesmo pedido envelhecido 25 horas. O teste verifica no-store.
- Três logins separados exercitam checkout, leitura e notificações. Operações fora das permissões são negadas com SQLSTATE 42501. Retirar INSERT da fila provoca 503 e rollback. Permanecem exatamente dois pedidos, dois eventos e duas notificações pendentes.
- Dois consumidores concorrentes reservam notificações diferentes. Uma finalização incerta não pode ser repetida. A outra reserva expira após três minutos simulados. Ambas ficam incertas com uma tentativa e sem reenvio automático. Nenhum consumidor envia mensagens.

## Limites

O teste não comprova TLS Neon, APIs remotas de identidade e antiabuso, nem funcionamento de pagamentos ou Telegram. O próximo passo é validar o pacote sem adaptação de transporte em uma base de homologação comprovadamente exclusiva, com logins e interfaces de teste apropriados. Manter os controles de gravação desativados. Não há candidata de produção.
