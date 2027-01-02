# M52 — pedido de qualificação pela interface (somente HML)

A prévia usa o checkout Rust existente, valor recalculado no servidor e o banco isolado de homologação. M52 habilita somente retirada e mesa com identidade fixa fictícia, mediante autenticação da prévia, origem exata, verificação Turnstile legítima e função PostgreSQL de privilégio mínimo. O botão exibe "pedido de teste"; o recibo não aciona WhatsApp, pagamento ou rastreamento real. A entrega, conta do cliente, mensagens, cobrança e rotinas permanecem desativadas. A configuração não pode ser usada em produção.

A montagem HML insere aviso e controles de teste sem alterar a fonte da vitrine de produção. A ativação precisa de catálogo de testes compatível, credencial isolada e widget exclusivo do host HML. Se faltar qualquer condição ou houver integração externa ativa, o checkout fica fechado. A janela de abertura da loja de testes deve expirar automaticamente.

Critérios: validar build, CI, autenticação negativa e origem, captcha real, recálculo e persistência do pedido sintético, tentativa repetida, indisponibilidade/encerramento e ausência de efeitos externos. Prova do fluxo de retirada não prova entrega, autenticação, gestão ou paridade de produção. Versão da produção permanece intacta até qualificação independente e corte seguro.
