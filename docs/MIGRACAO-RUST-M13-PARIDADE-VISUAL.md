# M13 — Paridade com o storefront de produção

A versão M12 ainda usava o ref visual d1a4c75; o domínio principal estava
servindo a revisão 6c93217883a6fadf74f1e25789213916ea37443b em 01/01/2027
(deploy Vercel dpl_9PKBABdUYp93wzpkEZvLhHjPtY8L). O pacote HML anterior
reintroduzia o crédito XTL, publicidade permanente e TV com marca XTL.

- Congela a fonte pública na revisão publicada, sem mesclar a main nem
  modificar a produção. O benchmark anterior permanece histórico; a
  nova comparação usa a mesma interface de produção como referência.
- Reaplica somente os arquivos de painel e TV de produção que mudaram
  desde a revisão anterior. Nenhuma rota JS nova é ativada.
- A playlist Rust não injeta anunciante fictício/permanente; preserva
  apenas vagas comerciais 2/3 validadas, sem campos privados. Teste de
  playlist vazia e teste integrado da projeção protegem a regressão.
- A montagem edge inclui um contrato independente de marca; ajuste
  srcset da fachada para 1000 pixels, dimensões reais do novo arquivo.
- A funcionalidade de avisos / integração Telegram e exceções da loja
  permanece uma lacuna a revisar no backend Rust; não ativar integrações,
  dados reais, cobranças, flags comerciais nem trocar DNS/Vercel.

O M12 teve ambas as CIs verdes (53137396130, 53137396095); o ZIP
18401061380 foi conferido com SHA-256 a95175ced3cabc8d1d1f82e5f6ae1beb45187c1c08ae827ca65f188590e06567.
A homologação remota continua M11 até que o novo candidato seja testado.
