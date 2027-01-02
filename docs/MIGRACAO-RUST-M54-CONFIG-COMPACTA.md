# M54 — orçamento de configuração sem custo adicional

A inspeção do código M53 encontrou 44 nomes de conexões de banco e 62 identificadores de configuração/funcionalidade (106 nomes na união bruta, incluindo recursos incompatíveis e rotas exclusivas de testes). Não é a quantidade de bindings que um único ambiente realmente precisa. É um sinal de que habilitar indiscriminadamente todas as opções será inadequado ao limite de 64 variáveis/bindings do Workers Free.

M54 agrega somente flags booleanas não secretas em XTL_RELEASE_FEATURES, uma lista JSON canônica, versionada e limitada. Exemplo:

    {"version":1,"flags":[["XTL_HML_STAFF_TEST",true],["XTL_PANEL_ENABLED",true],["XTL_CHECKOUT_ENABLED",false]]}

As credenciais, endpoint, origem e identidade permanecem bindings separados. A configuração não pode substituir segredos, alterar a origem ou aceitar flags desconhecidas, duplicadas, valores não booleanos ou conflito com a configuração individual. Por enquanto só é permitida no Worker de homologação, com exatamente um dos modos de teste e integrações externas desativadas. Produção continua bloqueada até o contrato real de lançamento estar qualificado.

Testes incluem expansão, preservação de segredos e assets, conflitos, entradas inválidas, modo de produção e provedores externos. Sem o binding compactado, o comportamento anterior é preservado. A próxima confirmação é o runtime Worker e a medição de consumo dentro do plano gratuito.
