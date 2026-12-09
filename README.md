# claude-statusline

Status line para o [Claude Code](https://claude.com/claude-code), em duas linhas.

```
Opus 5.5 ⚡high │ meu-projeto ⎇ main ████████░░ 83% (660.0k/800.0k) │ ⏰ 1h12m
▸ 130 tok/s │ 5h ▰▱▱▱▱▱▱▱▱▱ 3% (↺ 4h18m) │ 7d ▰▰▰▰▰▱▱▱▱▱ 55% (↺ 22h18m)
```

**Linha 1:** modelo, effort, tarefa em andamento, pasta, branch, contexto e tempo de trabalho.
**Linha 2:** velocidade da última resposta e os limites de uso (5h, 7 dias e gasto).

## Contexto contado até a compactação

O total do contexto é o ponto em que o Claude Code compacta a conversa, não o tamanho da janela.
O valor vem do `~/.claude/settings.json`: primeiro o `autoCompactWindow` do modelo em uso
(`modelSettings.<modelo>.autoCompactWindow`), depois o geral, ou `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`. Com a compactação automática desligada, o total volta a ser a
janela inteira. A cor da barra muda com a proximidade: verde, amarelo a partir de 60%, laranja a
partir de 80% e vermelho a partir de 95%.

Os tokens somam o que entrou novo e o que veio do cache, que é o contexto carregado de fato.

## Tempo de trabalho

O ⏰ soma só o tempo em que o Claude está trabalhando: da sua mensagem até o fim da resposta. O tempo
parado esperando você não conta. Uma resposta interrompida sem registro novo há 10 minutos é dada
por encerrada no último registro. O transcript é lido de forma incremental, com o progresso guardado
num arquivo temporário por sessão.

## Instalação

Requer Node.js.

1. Copie `statusline.js` para `~/.claude/hooks/statusline.js`.
2. No `~/.claude/settings.json`:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"~/.claude/hooks/statusline.js\"",
    "refreshInterval": 15
  }
}
```

No Windows, use o caminho absoluto, por exemplo `node "C:/Users/<você>/.claude/hooks/statusline.js"`.

Em servidor Linux com Node só pelo nvm (fora do PATH), use um comando que acha o `node` sozinho:

```json
"command": "sh -c 'N=$(command -v node || ls -d ~/.nvm/versions/node/*/bin/node | sort -V | tail -1); exec \"$N\" ~/.claude/hooks/statusline.js'"
```
