# Pool Admin Skill — Dokumentace v1.5.0

Tento dokument popisuje **Pool Admin Skill** pro systém Dual AI Admin IPC. Skill umoznuje spravovat AI agentove pooly vzdalene pres Telegram, Discord, Web nebo CLI prostrednictvim platformy OpenClaw.

---

## 1. Pool Admin Skill — Prehled

Pool Admin Skill je OpenClaw skill, ktery prijima prikazy v prirozene reci a prevadi je na operace nad AI agentovymi pooly. Uzivatel (admin) posila zpravy z libovolneho kanalu (Telegram, Discord, webove rozhrani, CLI) a skill:

- Parsuje zpravy a rozpoznava cilovy pool, node nebo agenta
- Vola prislusne nastroje z `pool-admin-tool.json`
- Spravuje frontu ukolu (task queue) s podporou retezeni a zavislosti
- Formatuje odpovedi a notifikace zpet uzivateli

### Registrace v OpenClaw

Skill se registruje nahranim dvou souboru do OpenClaw:

1. **`pool-admin-skill.md`** — systemovy prompt definujici chovani skillu
2. **`pool-admin-tool.json`** — definice nastroju, ktere skill muze pouzit

Po nahrani OpenClaw automaticky zpristupni skill pro vsechny pripojene kanaly.

---

## 2. Dostupne nastroje

Skill disponuje 6 nastroji definovanymi v `pool-admin-tool.json`:

| Nastroj | Popis | Povinne parametry | Volitelne parametry |
|---------|-------|--------------------|---------------------|
| `pool_status` | Zjisteni stavu poolu nebo vsech poolu | — | `pool` (nazev), `node` (nazev uzlu) |
| `pool_start` | Spusteni poolu na uzlu | `node`, `project`, `name` | — |
| `pool_stop` | Zastaveni beziciho poolu | `pool` | `node` |
| `agent_send` | Odeslani zpravy agentovi CC/CX v poolu | `pool`, `target` (CC/CX), `message` | — |
| `agent_task` | Prirazeni ukolu s urovni autonomie | `pool`, `target` (CC/CX), `task` | `autonomy` (0-3, vychozi 2), `chain` (CC/CX) |
| `agent_inbox` | Precteni schranky agenta | `pool`, `who` (CC/CX) | — |

### Podrobnosti parametru

**`pool_start`** — startuje novy pool na konkretnim uzlu:
- `node`: identifikator uzlu (napr. `wsl2-niksa`, `vps-1`)
- `project`: absolutni cesta k projektovemu adresari na uzlu
- `name`: nazev poolu (napr. `ss`, `web-app`)

**`agent_task`** — prirazuje ukol s volitelnym retezenim:
- `autonomy`: uroven autonomie 0-3 (viz sekce 4)
- `chain`: po dokonceni ukolu automaticky preposlat vysledek tomuto agentovi

---

## 3. Smerovani zprav (Message Routing)

Pool Router parsuje prefixy zprav a urcuje cilovy pool, uzel nebo agenta. Logika je implementovana v `pool-router.js`.

### Vsechny vzory prefixu

| Prefix | Typ | Priklad | Kam smeruje |
|--------|-----|---------|-------------|
| `nazev-poolu:` | pool | `ss: proved review` | Konkretni pool `ss` |
| `@nazev-uzlu:` | node | `@vps-1: status` | Vsechny pooly na uzlu `vps-1` |
| `CC:` nebo `CX:` | agent | `CC: oprav ten bug` | Agent CC v poslednim aktivnim poolu |
| `all:` | broadcast | `all: restart` | Vsechny pooly na vsech uzlech |
| `status` | globalni status | `status` | Prehled vsech poolu a uzlu |
| bez prefixu | default | `proved testy` | Posledni aktivni pool |

### Pamet posledniho aktivniho poolu

Router si pamatuje posledni aktivni pool a uzel. Kdyz poslete zpravu s prefixem `ss:`, dalsi zpravy bez prefixu automaticky smeruji do poolu `ss`, dokud nezvolite jiny.

### Rezervovana slova

Nasledujici slova NEJSOU interpretovana jako nazvy poolu: `status`, `all`, `cc`, `cx`, `help`, `version`.

### Priklady smerovani

```
# Cileny na konkretni pool
ss: proved review kodu        → pool=ss, zprava="proved review kodu"

# Cileny na uzel
@vps-1: kolik poolu bezi?     → node=vps-1, zprava="kolik poolu bezi?"

# Cileny na agenta v poslednim aktivnim poolu
CC: oprav chybu v auth modulu → target=CC, pool=posledni aktivni

# Broadcast vsem poolum
all: aktualizujte zavislosti  → broadcast vsem poolum

# Globalni status
status                         → prehled vsech poolu

# Bez prefixu — posledni aktivni pool
proved testy                   → pool=posledni aktivni
```

---

## 4. Urovne autonomie

Kazdy ukol (agent_task) muze mit uroven autonomie 0-3, ktera urcuje, jak samostatne agent pracuje:

| Uroven | Alias | Chovani | Typicke pouziti |
|--------|-------|---------|-----------------|
| **0** | `--manual` | Agent se pta pred kazdym krokem | Citlive operace (deploy, mazani dat) |
| **1** | `--confirm` | Agent pracuje samostatne, pta se u rozhodnuti | Vetsi refaktoringy, architekturalni zmeny |
| **2** | `--auto` | Agent pracuje plne autonomne (vychozi) | Bezny vyvoj, implementace, review |
| **3** | `--silent` | Agent notifikuje pouze pri chybach | Rutinni ulohy (linting, formatovani, testy) |

### Priklady pouziti

```
# Manualni rezim — deploy do produkce
ss: CC proved deploy --manual

# Potvrzovaci rezim — refaktoring
ss: CC refaktoruj auth modul --confirm

# Automaticky rezim (vychozi) — implementace funkce
ss: CC implementuj login stranku

# Tichy rezim — spust testy
ss: CC spust vsechny testy --silent
```

---

## 5. Retezeni ukolu (Task Chaining)

System podporuje dva mechanismy pro navazovani ukolu: `chain` a `depends_on`.

### Chain — automaticke preposlani vysledku

Kdyz ukol ma parametr `chain`, po jeho dokonceni se automaticky vytvori novy ukol pro ciloveho agenta s vysledky:

```
Uzivatel: ss: CC proved review auth.ts, vysledky posli CX

→ agent_task(pool="ss", target="CC", task="review auth.ts", chain="CX")
→ CC dokonci review
→ Automaticky se vytvori novy ukol:
  agent_task(pool="ss", target="CX", task="Results from CC: 5 issues found...")
```

### Depends_on — zavislost mezi ukoly

Ukol muze mit `depends_on` odkazujici na ID jineho ukolu. Takovy ukol zustava ve stavu `CREATED` a teprve po dokonceni zavislosti se presune do `ROUTED` a `ASSIGNED`:

```
t-1: CC proved security audit     (status: ASSIGNED)
t-2: CX implementuj opravy        (status: CREATED, depends_on: t-1)

→ t-1 se dokonci (DONE)
→ t-2 se automaticky aktivuje (ROUTED → ASSIGNED)
```

### Stavy ukolu

| Stav | Popis |
|------|-------|
| `CREATED` | Vytvoren, ceka na zavislost |
| `ROUTED` | Smerovan, pripraveny k prirazeni |
| `ASSIGNED` | Prirazen agentovi, bezi |
| `WORKING` | Agent hlasi prubeh |
| `DONE` | Dokoncen |
| `BLOCKED` | Agent nemoze pokracovat |
| `ESCALATED` | Eskalovano (timeout nebo blokace) |

### Timeout

Ukoly ve stavu `ASSIGNED` maji vychozi timeout 5 minut. Po vyprseni se automaticky eskaluji administratorovi.

---

## 6. Typy notifikaci

System generuje notifikace pro ruzne udalosti. Formatovani zajistuje `notification-formatter.js`.

| Udalost | Format | Priklad |
|---------|--------|---------|
| **Status poolu** | `[pool@node] CC: stav \| CX: stav` | `[ss@wsl2] CC: idle \| CX: working` |
| **Ukol dokoncen** | `[pool] Task #id DONE` + shrnuti | `[ss] Task #t-1 DONE\n  CC: code-review — 5 issues` |
| **Ukol zablokovan** | `[pool] Task #id BLOCKED` + duvod | `[ss] Task #t-3 BLOCKED\n  CX: Cannot resolve X` |
| **Ukol eskalovan** | `[pool] Task #id ESCALATED` | `[ss] Task #t-3 ESCALATED\n  CX: stuck >5 min` |
| **Ukol probiha** | `[pool] Task #id WORKING` | `[ss] Task #t-2 WORKING\n  CC: implementing...` |
| **Node offline** | `Node X offline` | `Node vps-1 offline — 3 missed heartbeats` |
| **Node online** | `Node X online` | `Node vps-1 online — 2 pools registered` |
| **Pool spusten** | `Pool X started` | `Pool ss started on wsl2, CC+CX ready` |
| **Pool zastaven** | `Pool X stopped` | `Pool ss stopped on wsl2` |
| **Chyba** | `Error: prikaz — popis` | `Error: pool_start — node unreachable` |

### Auto-forward pri chain

Kdyz ukol s `chain` skonci, notifikace obsahuje radek `→ Auto-forwarded to CX`, aby admin vedel, ze vysledek byl automaticky predan dalsimu agentovi.

---

## 7. Ukazkove konverzace

### Priklad 1: Zakladni sprava poolu (Telegram)

```
Admin:  status
Bot:    [ss@wsl2] CC: idle | CX: idle
        [web@vps-1] CC: working | CX: idle

Admin:  ss: CC proved review souboru src/auth.ts
Bot:    [ss] Task #t-1 ASSIGNED
        CC: review src/auth.ts (autonomy: auto)

        ... za 3 minuty ...

Bot:    [ss] Task #t-1 DONE
        CC: code-review — nalezeny 3 problemy (SQL injection, chybejici validace, memory leak)

Admin:  ss: CX oprav ty 3 problemy co CC nasel
Bot:    [ss] Task #t-2 ASSIGNED
        CX: oprava 3 nalezenych problemu (autonomy: auto)
```

### Priklad 2: Retezeni ukolu (Discord)

```
Admin:  ss: CC analyzuj performance API endpointu /users, vysledky posli CX at optimalizuje
Bot:    [ss] Task #t-3 ASSIGNED
        CC: analyze performance /users (autonomy: auto, chain → CX)

        ... za 5 minut ...

Bot:    [ss] Task #t-3 DONE
        CC: P95 latency 850ms, N+1 query problem, missing index on users.email
        → Auto-forwarded to CX

Bot:    [ss] Task #t-4 ASSIGNED
        CX: Results from CC: optimize based on findings (autonomy: auto)

        ... za 8 minut ...

Bot:    [ss] Task #t-4 DONE
        CX: Added index, fixed N+1 with eager loading. P95 latency 120ms.
```

### Priklad 3: Eskalace a blokace (Telegram)

```
Admin:  web: CX implementuj platebni branu --confirm
Bot:    [web] Task #t-5 ASSIGNED
        CX: implement payment gateway (autonomy: confirm)

        ... za 2 minuty ...

Bot:    [web] Task #t-5 BLOCKED
        CX: "Chybi mi Stripe API klic. Kde ho najdu?"
        Reply to unblock or reassign

Admin:  CX: klic je v .env.production, promenna STRIPE_SECRET_KEY
Bot:    Message sent to CX in pool web.

        ... za 6 minut ...

Bot:    [web] Task #t-5 DONE
        CX: Payment gateway implemented. Stripe checkout, webhooks, refund support.
```

### Priklad 4: Multi-node operace (Discord)

```
Admin:  @vps-1: kolik poolu bezi?
Bot:    Node vps-1: 2 pools
        [api@vps-1] CC: idle | CX: idle
        [worker@vps-1] CC: working | CX: idle

Admin:  all: aktualizujte zavislosti a spustte testy
Bot:    Broadcasting to 3 pools...
        [ss@wsl2] Task #t-6 ASSIGNED — CC: update deps + run tests
        [api@vps-1] Task #t-7 ASSIGNED — CC: update deps + run tests
        [worker@vps-1] Task #t-8 ASSIGNED — CC: update deps + run tests
```

---

## 8. Integrace s OpenClaw

### Struktura souboru

```
openclaw/
├── pool-admin-skill.md         # Systemovy prompt skillu
├── pool-admin-tool.json        # Definice 6 nastroju
├── pool-router.js              # Logika smerovani zprav
├── task-queue.js               # Fronta ukolu s retezenim
└── notification-formatter.js   # Formatovani notifikaci
```

### Nasazeni skillu

1. **Nahrajte skill do OpenClaw:**
   - Nahrajte `pool-admin-skill.md` jako systemovy prompt
   - Nahrajte `pool-admin-tool.json` jako definici nastroju

2. **Nasadte backend moduly na Pool Node:**
   - `pool-router.js`, `task-queue.js`, `notification-formatter.js` bezi na kazdem Pool Node
   - Pool Node se pripoji k OpenClaw pres WebSocket (`wss://`)

3. **Pripojte kanaly:**
   - Telegram: nakonfigurujte bot token v OpenClaw dashboardu
   - Discord: pridejte OpenClaw bota na vas server
   - Web: pouzijte embed widget
   - CLI: `openclaw chat pool-admin`

### Konfigurace Pool Node

Kazdy Pool Node potrebuje konfiguraci pro pripojeni k OpenClaw:

```json
{
  "node_name": "wsl2-niksa",
  "openclaw_url": "wss://api.openclaw.dev/nodes",
  "token": "oc_node_xxx...",
  "pools_dir": "/root/projekty",
  "heartbeat_interval": 30
}
```

### Bezpecnost

- Komunikace mezi Pool Node a OpenClaw probiha pres `wss://` (sifrovany WebSocket)
- Kazdy node se autentizuje tokenem (`oc_node_xxx`)
- Tokeny se nikdy neposilaji pres chatove kanaly
- Admin pristup je rizen pres OpenClaw dashboard (role, opravneni)

---

## Souvisejici dokumentace

- [IPC Setup Guide](./DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md) — kompletni pruvodce nastavenim IPC
- [CLAUDE.md](../CLAUDE.md) — instrukce pro Claude Code
- [README.md](../README.md) — prehled projektu
- [CHANGELOG.md](../CHANGELOG.md) — historie zmen
