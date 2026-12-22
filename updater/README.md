# Outriders — arquivo incremental (v2)

Fonte: GuildStats, fuso America/Sao_Paulo. O arquivo `report-data.json` é a projeção para o site: membros atuais, janela móvel de 30 dias, índice `archive.dates` e conquistas cumulativas `achievements`. Os arquivos `history/AAAA/MM/AAAA-MM-DD.json` guardam a experiência líquida e a posição diária `daily_rank` independentemente da projeção; os ex-membros continuam no arquivo.

- Cada partição corresponde a uma data civil. Ranking decrescente de XP, empate com mesma posição (1,1,3), sem rank para XP indisponível. Vitórias/top 3 exigem XP positiva.
- `confirmed`: composição observada no snapshot daquele dia. `reconstructed`: cálculo a partir do conjunto histórico disponível, sem afirmar composição completa da guilda; não é classificação oficial retrospectiva.
- O primeiro arquivo foi migrado dos dados existentes entre 21/11 e 20/12/2026; 20/12 tem roster confirmado; as datas anteriores foram reconstruídas.
- A rotina diária deve criar apenas partições ainda não existentes e a nova projeção em um commit atômico. As partições publicadas não são sobrescritas automaticamente. O arquivo preserva XP negativo e zero e diferencia ausência (null).
- Em atrasos, as datas pendentes são reconstruídas com registros reais de membros em ambos os snapshots delimitadores; não atribuir ranking a novos membros antes de observá-los no roster.
- Contadores são derivados das partições: top1, top3, XP líquida somada, melhor XP diária/posição, recorde de sequência de vitórias; o número de vitórias e pódios reconstruídos é identificado. Uma vitória exige XP positiva.

## Validação
Em uma pasta de trabalho, copie o report atual e os scripts do mesmo commit:

```sh
node --test updater/tests/archive.test.cjs
node updater/archive.cjs advance --previous report-data.json --snapshot snapshot.json --out candidate --expected-date YYYY-MM-DD
# Auditoria integral quando todos os arquivos históricos estiverem disponíveis:
node updater/archive.cjs audit --previous report-data.json --out .
```

O candidato não altera a base de entrada; publica-se exclusivamente após a validação. Correções retroativas exigem revisão explícita e reconstrução auditada de toda a projeção de conquistas.
