# M12 — Dashboard administrativo

- GET `dashboard` usa Rust para autorização, flags e contrato JSON; PostgreSQL agrega os totais e fornece projeções de até 80 pedidos, 100 clientes e 14 fechamentos.
- Preserva a diferença entre caixa gerencial (`dp.reporting_orders`) e caixa formal (`dp.orders`), dia comercial de São Paulo e filas por estado.
- Função dedicada com EXECUTE, sem acesso direto de leitura/escrita às tabelas. Limita o escopo a admin/manager/attendant ativos; operação de cozinha/entrega ainda requer migração específica.
- Flag `XTL_PANEL_DASHBOARD_ENABLED` desligada por padrão, sem fallback JavaScript na nova rota nativa.
- Testes em banco descartável para autenticação, resposta vazia, totais e isolamento de privilégios. Paridade ainda requer validação com cenários comerciais completos.

## Evidência M10
- CI 53135927780 e 53135927737: sucesso.
- Artefato 18400815758: SHA-256 `41c87506d7403e0947bf5f0172242556c67499e10e50a637eeab54ec1ccb6666`; bundle edge `38495303538bc73c35bbce3eac7dd66a6c753aa928687233ec6c811916473bf6`; 366 assets idênticos ao M9.
- Cloudflare HML versão 8 `796bbc05-701e-4dc2-87d8-6e32a071f76e`, implantação `1fb9f496-bfb4-4e7c-9afb-b9c9822979db`. 59/59 verificações HTTPS protegidas.
- Neon HML: credencial exclusiva de leitura projetada, sem acesso direto a pedidos/clientes, sem superusuário, BYPASSRLS, CREATEDB ou CREATEROLE. Zero pedidos, zero clientes, um funcionário sintético, loja fechada.

## Estado
- M11: CI Rust/WASM e etapa de PostgreSQL descartável aprovadas; suíte de storefront também aprovada; workflows 53136682172 e 53136682213 concluídos com sucesso.
- Nenhuma alteração em main, DNS ou Vercel. Sem dados reais ou contratação de serviços pagos.
- Não promover para produção: autenticação externa isolada e fluxos restantes ainda não estão validados.
