# M31 — Registro do saldo de tesouraria
- POST /api/backoffice, ação treasury_snapshot: UUID, CNPJ normalizado, saldo assinado em centavos e reserva não negativa, ambos limitados a 10 bilhões de centavos. Reserva ausente ou nula equivale a zero.
- SQL 140: autorização de gestão/owner com lock compartilhado do staff, SECURITY DEFINER com search_path vazio, EXECUTE exclusivo. INSERT sem sobrescrita e releitura do mesmo ID; replay idêntico retorna 200, divergente 409. Datas geradas no banco.
- Leitura M27 distingue saldo recente e saldo desatualizado após baixa; testes de limites, autorização, concorrência, projeção, preservação das datas e isolamento.
- Flag XTL_PANEL_TREASURY_SNAPSHOT_ENABLED=false, conexão dedicada XTL_PANEL_TREASURY_SNAPSHOT_DATABASE_URL. Nenhuma DDL remota ou publicação.
