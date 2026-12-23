# SciSell - Simulador de Vendas

Treino de vendas por voz. Um comprador fictício conversa com você ao vivo, com segredos que só conta se você perguntar bem. Depois, um avaliador ouve a reunião, dá notas e sugere falas melhores. App web instalável (PWA), sem servidor próprio.

**Abrir:** https://robertsousasantos.github.io/tatame/

## Usar
1. Em **Oferta**, conte o que você vende, preço e provas.
2. Em **Treinar**, escolha a reunião, o comprador e a dificuldade, e toque em **Chamar o comprador**.
3. Em **Reuniões**, veja a avaliação. **Refazer este momento** volta ao ponto em que você travou.

## Modelos
`gemini-live-1` é o comprador, `gemini-3.8-flash` avalia o áudio e o texto, `gemini-3.5-flash-lite` cria os compradores e as dicas. As instruções estão em `js/engine.js`.

## Privacidade
- A chave e a oferta ficam no aparelho; durante o treino, a oferta e a conversa vão para o Google.
- No nível gratuito da API, o Google pode usar o conteúdo para melhorar os produtos dele. No pago, não.
- O áudio da sua voz é apagado do aparelho depois da avaliação.
- Sincronização opcional por um repositório privado do GitHub.

As notas são estimativas de um modelo. Servem para comparar treinos parecidos, não como verdade absoluta.

Testes: `npm test`.
