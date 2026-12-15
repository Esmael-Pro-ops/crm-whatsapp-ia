# Recepcionista telefónica IA (GPT-Live SIP)

Módulo separado e removível do CRM: atende **só as chamadas encaminhadas
quando o dono não atende**, em português, com o catálogo/zonas/preços reais do
CRM. Recolhe nome, produto, quantidade, local, dia e hora, lê o resumo em voz
alta e só depois de o cliente confirmar é que marca a entrega no CRM.
Regateio, reclamação, local desconhecido, pedido de pessoa ou falha passam a
pessoa, com aviso push para ligar de volta.

**Desligada por defeito.** Interruptor e tetos em Definições → O teu assistente
→ «Recepcionista telefónica IA». Desligada, o CRM recusa cada chamada (SIP
486) e não há custo de voz.

## Arquitetura

```
Cliente → número Africell do dono ──(não atende)──▶ encaminhamento
        → número SIP do provedor → trunk TLS/SRTP
        → sip:$PROJECT_ID@sip.api.openai.com;transport=tls   (GPT-Live)
        → webhook live.transport.incoming → POST /api/recepcionista/webhook
        → CRM decide: reject 486 (desligada/teto) ou accept
          (gpt-live-1.1 + instruções PT + delegação Responses + ferramentas)
        → sideband wss://api.openai.com/v1/live/sessions/{id}/attach
          (transcrição, uso, fim, ferramentas executadas no CRM)
```

- As regras do negócio decidem-se no código (`lib/recepcionista.ts` +
  `lib/entregas.ts`): preços, taxas, zonas, horário seg–sáb 09:00–17:00,
  hora já passada recusada, local desconhecido nunca inventa taxa.
- Ferramentas do backend: `calcular_entrega`, `agendar_entrega` (exige
  `confirmado=true` depois do resumo lido em voz alta e taxa aceite) e
  `passar_a_pessoa`. A entrega é criada pela mesma via manual do painel
  (`crearEntregaManual`), com a mesma validação e taxa.
- Cada chamada fica registada em `chamadas_recepcionista` (sessão, chamador,
  início/duração, estado, resumo/transcrição, entrega criada ou motivo) e
  aparece em Definições. Webhook repetido e replay do sideband não duplicam
  registo nem entrega.
- Tetos: minutos/mês (defeito 100) e duração máxima por chamada (defeito
  5 min, desligamento automático). Ao atingir o teto do mês, as chamadas
  novas são recusadas e chega um aviso push (uma vez por mês). O contador usa
  os segundos de uso reportados pela OpenAI (`session.usage.updated` /
  `session.closed`); uma chamada em curso pode passar o teto no máximo pela
  sua duração máxima.

Referências oficiais (verificadas em 2026-12-15):
<https://developers.openai.com/api/docs/guides/voice-sip>,
<https://developers.openai.com/api/docs/guides/live-delegation>,
<https://developers.openai.com/api/docs/guides/live-conversations>,
<https://developers.openai.com/api/docs/guides/webhooks>,
<https://developers.openai.com/api/docs/guides/voice-server-controls>.

## Variáveis do servidor (só no `.env` do servidor, nunca no chat/repo)

```bash
# Chave NOVA e separada, de um projeto OpenAI próprio para a recepcionista,
# com limite de gasto mensal definido na conta. Não reutilizar a chave antiga
# do CRM — e tratar primeiro da rotação de segredos pendente do servidor.
RECEPCIONISTA_OPENAI_API_KEY=
# Segredo de assinatura do webhook (whsec_…), mostrado ao criar o webhook.
RECEPCIONISTA_WEBHOOK_SECRET=
# Opcionais:
RECEPCIONISTA_MODELO_VOZ=gpt-live-1.1
RECEPCIONISTA_MODELO_BACKEND=gpt-6-luna
RECEPCIONISTA_VOZ=bossa
```

Sem chave ou sem segredo, nenhuma chamada é aceite.

## O que falta fora do código (por esta ordem)

### 1. Africell — confirmar por escrito (o dono envia)

Perguntas exatas para a Africell empresarial:

1. O meu número atual pode **encaminhar automaticamente quando não atendo**
   (por ausência de atendimento, depois de X segundos) para outro número
   nacional/internacional ou para um trunk SIP? Como se ativa/desativa?
2. O encaminhamento **preserva o número de quem liga** (caller ID original)
   ou mostra o meu número?
3. **Custo** do encaminhamento por minuto e eventuais mensalidades, no meu
   plano atual. Há pacote empresarial/PABX com SIP que faça isto melhor?
4. O encaminhamento funciona com o telemóvel desligado/sem rede também?

Sem encaminhamento confirmado, a recepcionista não recebe chamadas do número
atual — o módulo fica pronto e desligado.

### 2. Número SIP + trunk

- Contratar (em nome do dono) um provedor SIP com número que receba chamadas
  de Angola, trunk com **TLS + SDES-SRTP**, apontado para
  `sip:$PROJECT_ID@sip.api.openai.com;transport=tls`
  (`$PROJECT_ID` = ID do projeto OpenAI da recepcionista, `proj_…`).
- Confirmar preços: mensalidade do número, minutos de entrada e custo do
  encaminhamento Africell → esse número.

### 3. Projeto OpenAI

1. Criar projeto próprio para a recepcionista, com **limite de gasto mensal**
   baixo (ex.: equivalente ao teto de minutos × US$0,05 + margem).
2. Confirmar que o **GPT-Live SIP está ativado** nesse projeto.
3. Criar a chave API desse projeto → `RECEPCIONISTA_OPENAI_API_KEY` no
   servidor (nunca no chat).
4. Em Project → Webhooks, criar endpoint para
   `https://<dominio-do-crm>/api/recepcionista/webhook`, subscrever
   `live.transport.incoming` e guardar o segredo →
   `RECEPCIONISTA_WEBHOOK_SECRET` no servidor.
5. Reiniciar o CRM e só então ligar o interruptor nas Definições.

### 4. Chamada real de teste (prova obrigatória)

1. Com a recepcionista ligada e teto baixo, ligar para o número do dono de
   outro telemóvel e **não atender**: a IA deve atender em português.
2. Fazer um pedido completo (produto, local conhecido, dia/hora válidos),
   confirmar o resumo e verificar a entrega criada no CRM com taxa/total
   certos. Apagar/corrigir a entrega de teste a seguir.
3. Testar um local desconhecido e um regateio: deve passar a pessoa e chegar
   o aviso push com o número para ligar de volta.
4. Desligar o interruptor e repetir: a chamada deve ser recusada sem a IA
   falar.
5. Confirmar na lista de chamadas (Definições) duração, estado e minutos do
   mês, e na conta OpenAI o custo real por minuto.

Só depois disto se pode dizer que está a funcionar no telefone.

## Custos

- Voz GPT-Live SIP: **US$0,05/minuto ativo** (a confirmar na conta/projeto
  antes de ligar) + modelo backend da delegação + número SIP/minutos do
  provedor + encaminhamento Africell.
- Com o teto por defeito (100 min/mês, 5 min/chamada), a voz fica no máximo
  em cerca de US$5/mês mais backend/telefonia. Subir o teto é decisão do dono
  nas Definições, com o contador de minutos à vista.

## Desligar e remover

- **Desligar:** interruptor nas Definições (efeito imediato na chamada
  seguinte; chamadas em curso terminam normalmente).
- **Remover o módulo:** apagar `lib/recepcionista.ts`,
  `lib/recepcionista.test.ts`, `app/api/recepcionista/`, o bloco
  «Recepcionista» em `cliente/configuracion/asistente.tsx`, a configuração
  `sistema.recepcionista` em `lib/configuracion.ts`, a rota pública em
  `lib/acceso.ts`, as tabelas/funções `chamadas_recepcionista` e
  `recepcionista_avisos` em `lib/bd.ts` e as variáveis `RECEPCIONISTA_*` do
  servidor. Nada do WhatsApp, entregas ou tracking depende deste módulo.
