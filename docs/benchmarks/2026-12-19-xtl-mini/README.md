# XTL Performance Gate — OPANQUECAO

Data: 2026-12-19
Ambiente: XTL Mini Lab
Branch: migration/rust-cloudflare

## Objetivo

Comparar JavaScript, Rust nativo e Rust WASM antes da
migracao funcional para Cloudflare Workers.

## Ambiente

- Intel Celeron N4020, 2 nucleos e 2 threads.
- RAM utilizavel: 3,6 GiB.
- Linux x86_64.
- Node.js 26.15.1.
- Rust 1.100.1.
- Rust compilado em modo release.
- WASM compilado para wasm32-wasip1 e executado no Node.js.

Versoes completas e hashes SHA-256 em environment.json.

## Metodologia

- Mesmo catalogo e mesmas entradas sinteticas.
- 15 carrinhos e 113 linhas de pedidos.
- 9 rodadas independentes por implementacao.
- Ordem de execucao alternada entre rodadas.
- 5000 operacoes medidas por funcao em cada processo.
- 1500 operacoes de aquecimento por funcao.
- Comparacao por medianas.
- Equivalencia dos resultados JSON e dos acumuladores.
- Recursos medidos por os.wait4 no Linux.
- Dois benchmarks com 27 processos cada.
- Total: 54 processos, 540000 operacoes cronometradas
  e 162000 operacoes de aquecimento.

## Resultados computacionais

| Operacao | JavaScript | Rust nativo | Rust WASM |
|---|---:|---:|---:|
| Catalogo (us/op) | 213.910 | 73.222 | 49.195 |
| Precificacao (us/op) | 36.438 | 6.142 | 7.198 |

## Resultados de recursos

| Metrica | JavaScript | Rust nativo | Rust WASM |
|---|---:|---:|---:|
| Tempo total (ms) | 1696.85 | 519.97 | 479.17 |
| Tempo CPU (ms) | 1802.33 | 517.71 | 515.49 |
| Pico RSS (MiB) | 72.04 | 14.49 | 64.83 |

## Evidencias

- core-benchmark-report.json
- core-benchmark-resources-report.json
- environment.json

Os dois relatorios foram copiados e comparados byte a byte.
As 54 execucoes foram contabilizadas nas amostras arquivadas.

## Limitacoes

- Benchmark local, sequencial e em memoria.
- Equivalencia restrita aos casos exercitados.
- Rust utiliza estruturas tipadas antes da medicao do nucleo.
- WASI experimental no Node.js.
- RSS inclui o runtime completo.
- Ambiente e hashes registrados apos os testes.
- Frequencia dinamica da CPU e carga externa nao controladas.
- Benchmark de recursos nao repete a comparacao dos JSONs.
- Sem medicao isolada de cold start.
- Sem percentis individuais de requisicoes.
- Sem validacao HTTP, banco, concorrencia ou interface.
- Sem execucao na infraestrutura Cloudflare Workers.
- Resultados nao representam capacidade de producao.

## Decisao

Gate computacional local aprovado para o escopo testado.
Gate de migracao integral permanece pendente.
Nenhuma alteracao em producao autorizada por este relatorio.

## Principios XTL

SECURE > STABLE > SIMPLE > SCALABLE
