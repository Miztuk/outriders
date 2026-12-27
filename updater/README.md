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

## Nova coleta — TibiaData v5

A fonte do histórico original continua sendo GuildStats. A migração da coleta usa o endpoint público de guilda (`https://api.tibiadata.com/v5/guild/Outriders`) e os rankings de experiência no ambiente de desenvolvimento do TibiaData (`https://dev.tibiadata.com/v5/highscores/Inabra/experience/{vocation}/{page}`), autorizado para este projeto pelo mantenedor. Sem tokens, browser ou dependências externas. Node.js 22+.

- Uma consulta à guilda e até 100 requisições de rankings das cinco vocações, incluindo eventuais sondagens da primeira página. Ritmo de no máximo uma requisição por segundo, com intervalo mínimo de 1,25 s; não repetir em caso de erro/quota. Para cada vocação, para quando todos os membros daquela vocação forem encontrados, ou quando a última página válida confirmar a ausência. A lista de membros e a cobertura são verificadas antes da geração do snapshot.
- A XP de um intervalo é `value` atual menos `totalXP` do snapshot anterior, somente com duas observações consecutivas. XP negativa e zero são reais. Personagem fora do top 1.000 da vocação, sem baseline consecutiva ou sem entrada comprovada: XP diária `null`. Rank da vocação e level vêm do ranking; tempo online e XP/h ficam `null`, pois a API não os fornece neste snapshot. 7/30 dias são calculados pelo validador a partir da janela completa; nunca estimados.
- Highscores são snapshots atuais, não uma API de histórico diário. A agenda começa às 06h30 BRT (início antecipado da execução permitido a partir de 06h25; início da coleta a partir de 06h30; última verificação às 07h50; conclusão até 08h00). A coleta completa precisa ser feita uma vez ao dia; diferenças entre snapshots matinais não são necessariamente o fechamento exato do server save. A janela da coleta, a idade dos rankings e os timestamps vêm validados. Uma execução à tarde serve somente como diagnóstico, não como XP de ontem.
- Antes de consultar a guilda ou executar a coleta completa, valide o mundo Inabra online com timestamp fresco via API pública do TibiaData. Confira a primeira página do ranking para comprovar atualização após o server save das 10h em Europe/Berlin (CET/CEST; horário BRT varia). Se status offline ou ranking anterior ao save, aguarde 5 minutos e verifique novamente até 07h50; reutilize a primeira página válida. Erros de acesso e quotas interrompem sem retry. O site oficial não é consultado diretamente: o runner recebeu HTTP 403, e o usuário aprovou a troca da verificação pela API. As 100 consultas incluem sondagens de ranking.
- A base publicada deve terminar no dia imediatamente anterior ao alvo. Se houver uma lacuna, a rotina não inventa valores nem distribui XP acumulada entre datas. Recuperar os dados exatos ou aprovar uma migração de baseline separada antes de retomar a publicação.

```sh
# Testes, sem rede:
node --test updater/tests/*.test.cjs
# Disponibilidade do site e do mundo (sem consulta a rankings)
node updater/collect-tibiadata.cjs status
# Diagnóstico de cobertura: somente leitura, sem publicar (em outro horário).
node updater/collect-tibiadata.cjs probe --previous report-data.json
# Apenas na janela matinal, se não houver datas pendentes e a definição de XP
# entre snapshots matinais tiver sido aprovada:
node updater/collect-tibiadata.cjs snapshot --previous report-data.json --out snapshot.json --expected-date YYYY-MM-DD
node updater/archive.cjs advance --previous report-data.json --snapshot snapshot.json --out candidate --expected-date YYYY-MM-DD
```

O modo `probe` não gera dados publicáveis. O modo `snapshot` apenas gera o input do validador, e nunca comita. A publicação diária continua limitada a `report-data.json` e às novas partições de `history/`, em um único commit atômico, com SHA esperado e sem force.

### Recuperação manual da lacuna na troca de fonte

A agenda começa às 06h30 BRT, com a pré-verificação descrita acima e conclusão até 08h00. A referência observada do GuildStats em 22/12/2026 foi 07h23 BRT, mas seu instante de coleta não comprova equivalência exata com o highscore da CipSoft. A rotina não roda fora da janela nem inventa um fechamento.

A base original terminou em 20/12/2026; 21/12/2026 foi recuperado com a tabela confirmada fornecida pelo usuário. Para recuperar qualquer outro dia pendente, obter registros reais da data e a lista de membros correspondente; nome, data, level, XP total, mudança líquida de XP e, quando disponível, rank vocacional, tempo online e XP/h. Registrar `null` somente para valores cuja ausência tenha sido comprovada, nunca transformar falha de coleta em zero. A recuperação manual é uma tarefa separada, com revisão e validação pelo `archive.cjs advance`; não preencher lacunas por extrapolação. Após a recuperação, a agenda volta a avançar datas consecutivas automaticamente. O rodapé do site passa a identificar as duas fontes ao receber a primeira publicação TibiaData.

## Discord — compartilhamento automático
O site e o envio Discord usam `ranking-share.js` para as mesmas linhas de ganhos (XP > 0) e perdas (XP < 0), sem omitir ganhos/perdas nem mostrar zeros e indisponíveis. Os limites do Discord são respeitados dividindo somente entre linhas, quando necessário.

Configure o secret do GitHub Actions `DISCORD_WEBHOOK_URL` com o webhook do canal pretendido. Nunca grave a URL nos arquivos ou logs. O workflow `Enviar ranking ao Discord` roda em push da main com mudanças em history/ e só envia o último dia se sua partição foi **adicionada** naquele push, após conferir a projeção com a partição confirmada. Na primeira instalação faz um único envio identificado como TESTE; alterações posteriores de código não disparam mensagens. Há opção manual de teste confirmada. Reexecuções do mesmo workflow não reenviam; em falha/timeout confira o canal antes de decidir por um novo teste manual. Nenhuma alteração no agendamento de coleta ou na base de XP.

## Coleta autônoma no GitHub Actions
O workflow `Atualizar XP Outriders` tem disparo principal às 09:30 UTC (06h30 BRT) e reservas às 06h43, 07h13 e 07h33 BRT caso o GitHub não inicie o primeiro disparo. A exclusão mútua serializa as execuções; antes de consultar TibiaData, o guard consulta o histórico dos jobs do próprio workflow e só permite a coleta quando nenhuma execução daquele dia já iniciou a etapa de coleta. Se houve tentativa, inclusive com falha, os horários de reserva não repetem consultas nem mensagens. Falha ao consultar o histórico interrompe por segurança. A coleta usa apenas APIs públicas TibiaData. Executa a coleta e o validador do mesmo commit, em diretório temporário. Se o dia já estiver publicado, não coleta; se houver lacuna, erro de rede, ranking anterior ao save, inconsistências ou fim da janela, interrompe sem alterar a base. O commit diário contém exclusivamente `report-data.json` e a partição nova, sem force e com verificação do HEAD antes de coletar e antes do push. O token automático do GitHub tem permissões limitadas ao repositório; o pipeline solicita explicitamente a publicação do Pages, valida o site público e chama o mesmo envio ao Discord após a publicação do commit. A notificação Discord não depende do sucesso do deploy do site. Não há consumo de cota do ChatGPT para a execução diária. O workflow pode ser acionado manualmente dentro da janela; o modo de publicar site novamente não coleta nem manda Discord. O horário do GitHub Actions pode sofrer atraso de fila; a janela do coletor continua obrigatória. Reexecuções do mesmo run não repetem a coleta ou o envio; uma recuperação de lacuna continua exigindo revisão explícita.

## Tracker de Bounty Points (somente histórico)

O mesmo disparo diário das 07h00 BRT executa o job `bounty` depois de `daily`,
inclusive se a atualização de XP falhar ou for ignorada. A primeira coleta é
habilitada em 28/12/2026 (snapshot referente a 27/12). O job consulta apenas
`https://api.tibiadata.com/v5/highscores/Inabra/bountypoints/all/{page}` e a
lista da guilda, valida até 20 páginas de 50 registros, aguarda ranking
pós-server save dentro da janela matinal e respeita o intervalo mínimo de
1,25 segundo entre requisições; sondagens de prontidão podem acrescentar
consultas. Falhas HTTP interrompem sem retry.

Os dados são gravados exclusivamente na branch independente `bounty-data`,
criada como um commit raiz na primeira coleta válida. Não alterar o source
do GitHub Pages para essa branch. A branch contém apenas:

- `bounty-data.json`: projeção atual, histórico móvel de 30 dias, índice
  permanente de datas e contadores acumulados.
- `bounty-history/AAAA/MM/AAAA-MM-DD.json`: partições imutáveis, com total,
  rank geral, delta diário e rank interno de cada membro.

A primeira carga registra totais e posições (delta desconhecido, não zero).
Somente snapshots consecutivos com total observado nos dois dias e entrada
anterior confirmada permitem um delta. Lacunas não são inventadas; totais
decrescentes ficam marcados para revisão, sem ganho atribuído. As somas de
7/30 dias exigem todos os deltas correspondentes. Membros fora do top 1000
têm total, delta e posição nulos; saídas não apagam arquivos ou conquistas.
O commit é atômico na própria branch, sem force, sem tocar na main/XP. Uma
data já publicada não é coletada novamente. Não há aba, envio Discord ou
deploy de Bounty nesta etapa. A branch é pública no GitHub como o repositório,
mas não é a fonte do site.
