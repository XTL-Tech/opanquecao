# M67 — leitura pública independente da gestão

Falha reproduzida no Worker M66: o login real do cliente funcionava, mas
cardápio e horário retornavam 503 porque a leitura dependia da flag de
backoffice. A configuração da homologação foi corrigida sem habilitar painel
ou checkout. Esta alteração elimina a dependência no perfil de cliente:
apenas a credencial de leitura restrita, com o banco e host de homologação
validados, pode consultar o catálogo e horários. A autorização do cliente não
habilita rastreio nem acesso ao painel. O comportamento dos outros ambientes
não muda. O SQL do catálogo e horários permanece o mesmo.

A validação real do perfil de leitura confirmou linhas de catálogo/horários
disponíveis e ausência de INSERT/UPDATE. As rotinas do perfil de cliente foram
testadas com identidades fictícias e rollback: cadastro, CPF imutável,
criação/alteração/exclusão de endereços, conflito de revisão, negativa de
alterações entre contas e histórico sem pedidos indevidos.
