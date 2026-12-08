# Ambiente di sviluppo locale (`npm run dev`)

Tutto Playfusion sulla tua macchina: backend completo (tutti i BC), eventi di dominio, front-end
E1/E3/E4 con hot reload e login Auth0 reale (tenant di dev `dev-c6din8ya`, lo stesso di stg).

```
Browser ──► Vite E1 :5173/e1/  E3 :5174/e3/  E4 :5175/e4/      (HMR)
              │  VITE_API_BASE_URL=http://localhost:3000
              ▼
            dev-api :3000   /o1 /o2 /o3 /o4 /o5 /o7 /o9 /o11 /o12 /o13   (tsx watch)
              │  stessi path di API Gateway; ogni BC = la sua app Hono
              ▼
            LocalStack :4566  DynamoDB (tabelle *-dev) · EventBridge · SQS
              ▲
              └─ event pump: bus ─rule─► SQS ─► consumer o5 / o12 / o11
```

## Prerequisiti

- Docker in esecuzione (LocalStack).
- Node 20 (`engines`); funziona anche con Node 22.
- `npm install` fatto.
- **Una tantum, Auth0** — nell'app SPA `65atFepkIh2jiMeaDqZlqgD63ccd2Gw1` del tenant `dev-c6din8ya`
  (Applications → Applications → Settings) assicurati che ci siano gli URL locali:

  | Campo | Valori da aggiungere |
  |---|---|
  | Allowed Callback URLs | `http://localhost:5173/e1/`, `http://localhost:5175/e4/` |
  | Allowed Logout URLs | `http://localhost:5173/e1/`, `http://localhost:5175/e4/` |
  | Allowed Web Origins | `http://localhost:5173`, `http://localhost:5175` |

  Senza questi, il login fallisce con *Callback URL mismatch* (vedi `auth0-spa-e1.md`).

## Uso quotidiano

```bash
npm run dev                 # LocalStack + tabelle + API + E1/E3/E4   (Ctrl-C per fermare)
npm run dev -- --no-fe      # solo backend
npm run dev -- --site       # anche il sito marketing su :5176
npm run dev:seed            # dati demo (vedi sotto) — con `npm run dev` già avviato
npm run stack:down          # ferma LocalStack
```

`npm run dev` è idempotente: avvia LocalStack se serve, crea le tabelle mancanti, poi lancia API e
Vite. Le modifiche a `services/*` e `libs/*` riavviano l'API in automatico; quelle ai front-end vanno
in HMR.

## Login e organizzazione

Il login è quello vero di Auth0 (stessi utenti, ruoli e org di stg). I **dati** invece sono locali:
la tua org parte vuota.

- Al primo accesso il dev-api stampa `org <org_id>: local Club subscription ensured`: in locale ogni
  org riceve in automatico un piano **Club attivo** (Stripe è sostituito da uno stub, vedi
  `scripts/lib/dev-stripe.ts`), quindi tutte le funzionalità sono sbloccate.
- Per avere un torneo demo nella tua org: `npm run dev:seed -- --org <org_id>` (l'`org_id` è quello
  stampato sopra). Senza `--org` il seed usa `org-pilot`.

Il seed crea il catalogo sport (Calcio, Rugby, Pallavolo) se manca e, a ogni esecuzione, un nuovo
evento PB-2 con 2 categorie × 8 squadre, 2 gironi e calendario generato.

## Cosa è uguale a stg e cosa no

| Aspetto | Locale |
|---|---|
| Codice BC, validazioni, auth middleware | identico (stesse app Hono) |
| Tabelle DynamoDB | identiche: `provision.ts` sintetizza il `DataStack` CDK e ne replica le tabelle |
| Eventi di dominio | EventBridge reale (LocalStack) → SQS → consumer; latenza ~1 s invece di ms |
| Auth0 | tenant reale; config letta da `infra/cdk/env/stg.json` |
| Membership (inviti, ruoli — o2) | `503` finché non metti il secret M2M (vedi sotto) |
| Stripe (o11) | stub: piano Club attivo, niente webhook |
| AI assistant (o13) | nascosto nel FE (`AI_ASSISTANT_ENABLED=false`); Bedrock non chiamato |
| Persistenza | i dati restano finché vive il container LocalStack; si perdono se lo ricrei (la persistenza è nella versione Pro di LocalStack) → `npm run dev:seed` |

Le tabelle locali usano `PF_ENV=dev` (`playfusion2-*-dev`), separate da quelle dei test di
integrazione (`*-local`) sullo stesso LocalStack.

### Secret opzionali

Crea `.env.dev.local` nella root (è in `.gitignore`):

```bash
AUTH0_MGMT_CLIENT_SECRET=...   # abilita la membership o2 (inviti, ruoli) contro Auth0
```

Qualsiasi variabile già presente nella shell ha la precedenza (es. `PF_ENV=foo npm run dev`).

## Test e2e contro l'ambiente locale

La suite e2e (scritta per stg) gira anche in locale, senza toccare stg:

```bash
npm run dev:test:e2e
```

Stato al 2026-12-08: 15/23 file verdi. I rossi sono test non aggiornati rispetto al codice (s10;
s25/s26 usano ancora il token direttore per `field` invece che per `category`; s18/s19 richiedono
un JWT Auth0 owner / la membership Auth0) più quelli toccati dalla race `EventPublished` descritta
sotto.

**Race nota (preesistente, anche su stg):** `onEventPublished` in o5 fa *get-then-put* della
finestra iscrizioni senza condizione. Se l'organizzatore apre la finestra prima che il consumer
finisca, il consumer la sovrascrive come `Closed`. In locale il consumer arriva ~1 s dopo, quindi i
test che aprono la finestra subito dopo aver creato l'evento falliscono con `WINDOW_CLOSED`. Dalla
UI non succede in pratica (tra creazione e apertura passano secondi).

## Troubleshooting

- **`Callback URL mismatch`** → mancano gli URL localhost in Auth0 (prerequisiti).
- **`401` su tutte le chiamate dopo il login** → l'API non vede la config Auth0: controlla
  `infra/cdk/env/stg.json` e che non ci siano `AUTH0_*` sbagliate nella shell.
- **`Port 517x is in use`** → un altro Vite è aperto; le porte sono fisse (`--strictPort`) perché
  Auth0 accetta solo quelle registrate.
- **`event pump error (is LocalStack up?)`** → Docker/LocalStack fermo; `npm run stack:up`.
