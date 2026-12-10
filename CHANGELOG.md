# Changelog

## [Unreleased]

### #523 — DEV Retrieve calendar (candidate; automatic execution disabled)

- ADMIN calendar supports weekdays and local times using the existing global scheduler tables. A dormant internal tick claims the latest eligible slot, reuses the bounded global Refresh planner and preserves scheduler history separately from manual runs. Activation remains hard-disabled; no Cloud Scheduler, external control endpoint, IAM, schema migration or live execution is included.

### ADR-009 — Cloud Run Admin API v2-only (PR #603, candidate)

- Owner approved v2 as the sole Cloud Run Admin REST/SDK integration contract for JSCC; pre-merge guard and fixture tests were added. Legacy Google CLI output-schema dependencies remain tracked separately in #604; no runtime or IAM deployment is implied.

### DEV ADMIN source activation — #585 (candidate, NOT deployed)

- **SA-B01/B02 R2 corrections:** Explicitly empty signed source IDs no longer authorize unbounded Python collection; USER/ADMIN dispatch is refused when the active source set is empty. GCS source catalog generation is included in the canonical Retrieve signature, refreshed before final dispatch, bound to the Job start, and read via version-specific GCS media. The new packaged Job helper checks the same generation and signed source IDs, fails on intervening ADMIN edits and first-create races, and enforces matching exact service/Job SHA before any collector call. TEST/PROD/legacy unscoped source behavior preserved.


- DEV-only GCS operational `seed/sources.json` source registry, bootstrapped from immutable candidate on first ADMIN mutation and updated with generation compare-and-swap. ADMIN validation / approval / activation / disable actions now affect the next shared Cloud Run collection snapshot, without manual code changes per public Zoho board. All sources remain inactive until explicit ADMIN actions; URL/name identity edits reset existing approvals. TEST/PROD and other candidate-managed files remain immutable.
- Public-only Zoho `https://<tenant>.zohorecruit.com/careers` routes are derived from source identity, with origin validation and the existing bounded collector. No private APIs, secrets, automatic activation, anti-bot bypass, DEV traffic change, or migration. Existing OSF pilot flag remains compatible. New GCP service + **search job** image deployment and DEV UI E2E validation are separate acceptance requirements.


### Sources / JSCC #544

- **R6 / independent R5 defect R5-01:** Reject short standalone login/access/consent calls-to-action (`Sign in to continue.`, `Log in to continue.`, `Login required.` and analogous short variants), including repeated prompts. The bounded, whole-message detector supplements rather than replaces targeted access-gateway patterns; legitimate security job descriptions mentioning SSO, login and cookie-consent engineering are permitted. Shared validation still applies to Zoho HTML partial, embedded full, meta summaries and modern public list descriptions. Added parser, collector and orchestration-to-corpus negative/positive regressions; failed sources produce no projected postings and no opaque token in diagnostics. Owner-approved OSF-only DEV scope, source governance and careers-board fallback controls remain unchanged.

- **R5 (independent R4 finding R4-01):** Gate authentication/consent content **before admitting any Zoho job description**, including public `jobDescriptionDetails` payloads, visible HTML sections, HTML meta summaries and modern `/jobs/Careers` listing descriptions. Explicit provider access prompts cause a source failure rather than a persisted vacancy or false successful-empty result. Narrow, action-oriented access patterns avoid rejecting legitimate security roles that mention SSO/login/cookie-consent skills. Added negative parser, collector and orchestrator-to-corpus tests and positive security-role controls. R3-02/03/04 closure remains unchanged; owner-approved OSF-only DEV scope, labeled board fallback, and no merge/deploy remain in force.

- **R4 / Option A enforcement (DEV OSF only):** Zoho job detail meta summaries are accepted only with a matching visible h1/h2 job title and no login, access-denied or consent markers; generic provider/auth pages fail the source instead of contaminating the corpus. The formerly broad `JSCC_DEV_ZOHO_ENABLED` flag is inert, and only the exact OSF Digital registry identity can opt in with `APP_ENV=dev` and `JSCC_DEV_OSF_ENABLED=1`. HR Plus, MADIFF, Matritel and MyEmployment remain explicitly outside pilot authorization.
- Every retained Zoho record now carries `source_url_kind="careers_board_fallback"`, `source_url_label="Careers board (not a direct job link)"` and `missing_fields`, in addition to `description_completeness` and `description_provenance`. These fields survive `SharedPosting.payload` projection and mocked persistence. UI consumers **must show the fallback label rather than presenting the board URL as a direct application link**; actual deployed UI treatment remains an acceptance test, not a completed implementation claim.
- R4 regression tests cover blocked/consent/changed-widget detail pages, safe job-specific summary admission, double-sided empty listing hints, OSF-only opt-in against broad-flag and identity spoofing, and persisted fallback metadata. No merge/deploy/activation or TEST/PROD changes are implied.

- R3: Fail-closed validation for public Zoho board responses. Unsupported/login-like public HTML can no longer be counted as `success_empty` without explicit empty-board evidence; contradictory portal and modern metadata that omit an in-scope portal posting now fail the source rather than silently dropping the job. Synthetic collector and orchestration regressions added. OSF Digital pilot DEV-only board-link fallback accepted by owner; no merge/deploy/source activation implied.


- DEV-staged Zoho Recruit sources: OSF Digital, HR Plus, MADIFF, Matritel and MyEmployment registered with public career routes. Shared defaults remain inactive; the runtime opt-in `APP_ENV=dev` plus `JSCC_DEV_ZOHO_ENABLED=1` allows only DEV collection. TEST/PROD cannot enable these routes through that override. Listing checks pass for all five; full-detail verification and deployed DEV persistence remain outstanding for newly added tenants.

- OSF Digital Zoho Recruit public-only HTTP collector staged under ATC-542-01: public tenant-bound detail pages, embedded job description field extraction, explicit summary/partial provenance, ISO publication dates, stable job identity and bounded HTTP requests. OSF source and route remain **inactive** until independent review and separately authorized activation. CollectionResult orchestration and corpus projection tests added; runtime PostgreSQL evidence remains pending.


> App version: `0.10.0` — bounded Coverage per Jobs Family with selective corpus refresh.

### Guvernanta

- #623 / GOV-85: owner activated GOV85-DEV administrative mode on 2026-11-13 for new and active DEV feature work; 3 phases / 9 statuses. Existing issue histories remain immutable; explicit ATC, independent review, security, EFA/G1-G5 and DEV→TEST→PROD approvals remain unchanged. This is a governance deployment to repository documentation, not an application runtime deployment. Administrative efficiency target remains unmeasured.

- #623 / GOV-85: proposed DEV-only M0-M2 administrative simplification (3 phases / 9 states) documented as a **non-authoritative shadow pilot** with exact 62-status crosswalk and M0/M2 comparison examples. Existing AgentFlow status/approval/release gates unchanged; M3 activation, merge, build, deploy and TEST/PROD not authorized.

- #545: adoptata regula `Feature-led closure / Return-to-root` si modelul hibrid de urmarire: observatii locale prin puncte si comentarii in root Issue, Issues separate doar pentru obiective independente/dependinte transversale/controale distincte; se pastreaza ATC, review, Functional Acceptance si gate-urile de release.
- Aplicare operationala §2.9 (2026-10-12): preflight root-first obligatoriu in `.ai-instructions.md` inainte de orice creare Issue; template-ul `executable-task.yml` cere motivul unei exceptii. Nu schimba procesul, aprobarile, rolurile sau conectorul GitHub API.

### Security

- #250 / R1.5: protected `/data/*` reads now use the current isolated runtime repository instead of the immutable deploy Static Assets snapshot, so Source Registry/config/nomenclature mutations persist visibly across reload.
- #242 / Release 1 Wave 3: migrateaza toate action-urile GitHub externe active la full commit SHA verificat, actualizeaza runtime-urile la Node 24 si adauga un guard CI permanent impotriva referintelor mutable.
- #234 / Release 1 Wave 3: documentata procedura de rotire a credentialelor compromise si adoptata decizia de pinning a tuturor action-urilor externe la full commit SHA; implementarea este separata in #242.
- #233 / Release 1 Wave 3: adaugat gate CI Gitleaks fail-closed, cu binar versionat si verificat SHA-256, scan range PR/push, self-test cu secret sintetic temporar si politica de allowlist scoped.
- #232 / Release 1 Wave 3: extinsa suita negativa pentru identity authorization, protected data fara sesiune, CORS interzis, payload config invalid si forced reauthentication la protected 401.

### Functionalitati

- #535 / #531 QA remediation: migrated profiles selecting >2 Jobs Families no longer silently truncate USER Refresh; it fails closed with actionable 409 until the user resolves selections. Added canonical ambiguity corpus for cross-family conflicts and same-family multi-member titles; DEV E2E acceptance stays separately gated by #534.

- #521 / R2: Coverage global/system este evaluat per bounded scope (Jobs Family + geografie/work mode/contract), cu observatii persistente, stari dinamice `SUFFICIENT/INSUFFICIENT/STALE`, threshold-uri in Collection Policy, planner selectiv care reia doar scope-urile stale/insufficient si inspector ADMIN `Administrare -> Coverage`.
- #522 / R3: Administrare -> Utilizatori expune exclusiv metadata de cont privacy-safe si actiuni deactivate/reactivate/delete; self-service `DELETE /me/account` foloseste acelasi Account Lifecycle Gateway, revoca toate sesiunile, sterge datele personale tenant-aware, pastreaza corpusul shared si cere confirmare ireversibila `STERGE` in UI.
- #520 / R1: Retrieve USER/ADMIN foloseste acum scope bounded derivat server-side, semnatura determinista scope+surse+freshness, coalescing numai pentru cereri echivalente, `run_id` stabilit inainte de provider work si propagat in GCP status/PostgreSQL/history; targeted runs filtreaza rezultatele inainte de shared persistence si nu avanseaza lifecycle-ul joburilor din afara scope-ului.

- #486: outcome-ul web `blocked` expune acum un motiv structurat stabil pentru robots, HTTP 401/403/429, bot challenge, pagina de autentificare, URL/DNS nesigur si redirect blocat; toate guardrail-urile fail-closed raman neschimbate si nu se activeaza rute noi.

- #484: collectorul web nu mai marcheaza `partial` doar pentru atingerea guardrail-ului intentionat de pagini/timp; acoperirea neexhaustiva ramane explicita separat, iar erorile reale continua sa produca `partial`. Linkurile de tracking `/job/track_click` nu mai sunt crawl-uite ca pagini de discovery.
- #515: responsive application shell, header global cu environment permanent, mobile KPI strip, sticky search + filter bottom sheet, JobCards compacte alternante, bottom navigation Jobs/Review/Applications/More, full-screen mobile Details cu scroll restoration si PASS promotion compact.

- #13 / ATC-13-01: progres live ADMIN-only pentru Retrieve: active-run GCP status, checkpoint dupa fiecare sursa terminala, X/Y, procent real si GOOD/FAIL/SKIP/PARTIAL plus rezumat final; fara estimare temporala si fara schimbari de connectori.

- #489 / ATC-489-07: retrase aliasurile browser/API legacy `/data/jobs.json`, `/data/search-config.json`, `/data/applications.json`, `/config` si `/commands/run`; authority ramane `/me/jobs`, `/me/preferences`, `/applications`, `/me/refresh` si `/admin/refresh`, iar runtime seed/bootstrap JSON poate ramane intern fara a redeveni API browser.

- #489 / ATC-489-06 + #476: frontend-ul foloseste acum lista bounded `GET /me/jobs`, refresh USER/ADMIN prin `/me/refresh` si `/admin/refresh`, onboarding fara Retrieve fortat, paginare profile-scoped si stare tranzitorie de return context in `sessionStorage`; aceeasi aplicatie React devine PWA-first full responsive, cu bottom navigation compact, detalii full-screen pe mobil si actiuni touch explicite.
- #384/#385/#386: Administrare -> Surse afiseaza validarea obligatorie a categoriei, serializeaza create-category + save-source prin single-fire guard si transforma cardurile summary in quick filters cu predicate identice count/filter; Logs are prezentare compacta fara tabel lat ca interactiune primara.

- #489 / ATC-489-01: adaugata fundatia persistenta tenant-aware pentru Search Profile si Candidate Profile, cu ID-uri distincte de Nile tenant/workspace, provisioning/backfill idempotent si referinta logica fail-closed Search Profile -> Candidate Profile compatibila cu tenant hard-delete Nile; comportamentul UI/API existent ramane neschimbat in acest slice.
- #483: promovarea GCP DEV/TEST include DB migration Job environment-scoped din exact Service digest-ul candidatului, verifica manifestul/checksum-urile/schema inainte de rollout, mentine checklist operational `promotion-status.json` si il afiseaza ADMIN-only in UI.


- #265 / Multiuser work package: implementat corpusul shared PostgreSQL, identity/profile + FORCE RLS, preferinte/FIT/state/aplicatii per profil, sesiuni JSCC opace Google-first, lifecycle ADMIN, collection/scheduler global, operational history PostgreSQL, separare runtime/migration DB credentials, capacity guard si tooling backup/restore non-PROD; profile changes nu declanseaza provider retrieval.

- #93 / Release 1 Wave 3: materializate campurile canonice de guvernanta pentru toate sursele non-Monster din `data/sources.json`; eliminata dependenta de metadata implicita la citire, cu Monster pastrat explicit ca exceptie legacy in #237.
- #231 / Release 1 Wave 3: Loguri consuma outcome/error_code/failure_stage structurat, publica agregate in run-status/run-history si separa `success_empty`/starile asteptate de neexecutie de runtime failures.
- #230 / Release 1 Wave 3: adaugate diagnostic events JSON pentru run/source lifecycle, corelare prin `run_id`/`source_execution_id` si sanitizare centrala a secretelor/upstream exception messages, inclusiv in run-status/run-history.
- #229 / Release 1 Wave 3: introdus contractul structurat per source execution (`outcome`, `source_execution_id`, `error_code`, `failure_stage`, `http_status`) cu compatibilitate pentru statusurile legacy; `success_empty` si starile operationale asteptate nu mai trebuie interpretate ca erori din text liber.
- #227: simplificat outputul sanity la cinci campuri: ultima interactiune, ultima actiune materiala, subiect, actualitate (DA/PARTIAL/NU/INCHIS) si verdict; statusul general de proiect este ascuns implicit, iar `Schimbat intre timp` apare doar pentru diferente materiale.
- #222: sanity devine chat-first: raporteaza mai intai ultima actiune materiala, subiectul si actualitatea lui (CURRENT/PARTIALLY_CURRENT/SUPERSEDED/CLOSED), apoi doar starea GitHub relevanta; verdictul de continuare/stergere ramane fail-closed pentru informatia UNIQUE nepersistata.
- #211: adaugat snapshot automat read-only pentru project sanity, derivat din checkpoint/FRC PR, defecte/QA si evidence artifacts DEV/TEST/PROD; la reluarea unui chat JSCC contextul este comparat cu snapshot-ul, iar LEGACY si mediile aplicatiei nu sunt mutate de sanity.
- #204: automatizarea release-ului permite ChatGPT sa porneasca DEV/TEST printr-un comentariu GitHub owner `/jscc-deploy ...`; workflow-ul GitHub-native valideaza strict owner-ul, SHA-ul si evidence-ul, apoi dispatch-uieste doar `deploy-environment.yml` din `main`. PROD ramane exclus. Extensia ai-github-bridge DEV/TEST este pastrata optional pentru integrari viitoare.
- #198: implementat fluxul fail-closed de promovare a aceluiasi `CANDIDATE_SHA` DEV -> TEST -> PROD, cu evidence artifacts separate pentru DEV PASS, TEST deploy, TEST PASS independent si PROD release record; PROD necesita candidate reachability din `main`, rollback pregatit si `PROD_GO` explicit.
- #161 / Phase 3: adaugat manifestul canonic `config/environments.json`, CLI unic `env:*`, guard-uri fail-closed, dry-run plans pentru bootstrap/deploy/status/isolation si workflow generic manual-only; Phase 3 nu provision-eaza resurse si nu modifica PROD.
- #161 / Phase 2: introdus contract environment-aware fail-closed (`APP_ENV`, runtime repo/ref, immutable `SOURCE_SHA`, `RUNTIME_DATA_SHA`, `SEARCH_MODE`, `FRONTEND_ORIGIN`), `/health` identity, dispatch cu `source_sha` si marker UI DEV/TEST; fara provisioning DEV/TEST si fara schimbarea functionala a PROD.
- #136: Remote MCP Claude este deployat si validat live pe `ai-github-bridge`, cu OAuth 2.1, `read_file`, `get_issue`, `create_issue` si `update_issue` sub identitatea `jobsearch-claude-agent[bot]`; validarea operationala a fost finalizata prin issue #143.
- #132: adaugat MVP `ai-github-bridge`, Worker Cloudflare separat pentru operatii GitHub issues allowlisted sub identitati GitHub App distincte ChatGPT/Claude; actorul este derivat din credential, repository-ul este fix, iar `ai-generated` este impus automat.
- #120 / Pachetul 2A8: `Administrare -> Nomenclatoare` este functional; domeniile system si extensible au operatii diferentiate, iar deactivate/delete pe valori referentiate este blocat cu `409 Conflict` si lista referintelor, fara modificarea silent a configuratiei.
- #119 / Pachetul 2A8: modurile de lucru canonice sunt `Remote/Hibrid/Onsite`, iar tipurile de contract `Permanent/Temporar/Contract/Freelance`; joburile publica `contract_type` si `employment_type_raw`, cu `unknown` pentru cazurile nedeterminate.
- #118 / Pachetul 2A8: geografia foloseste acelasi contract canonic in React, Command API si Python pentru tari, regiuni si membership; `EU` ramane Uniunea Europeana, iar divergenta legacy ASIA/PK din frontend a fost eliminata.
- #117 / Pachetul 2A8: adaugat `data/nomenclatures.json` schema 1.0 ca sursa canonica pentru `regions`, `countries`, `work_modes`, `contract_types`, `application_statuses` si infrastructura `seniority`; domeniile sunt clasificate explicit `system` sau `extensible`, cu coduri tehnice stabile separate de label-uri.
- #85 / Pachetul 2A: adaugata zona `Administrare` cu Overview, Actualizare date, Surse, Nomenclatoare si Loguri; vechile pagini Surse/Loguri sunt integrate sub o singura intrare de administrare.
- #90/#91: Source Registry foloseste stari distincte pentru validare, aprobare si activare; sursele noi sunt create `pending` si inactive, iar aprobarea nu activeaza automat sursa.
- #76/#90: adaugat `source-categories.json` schema 1.0 si CRUD controlat pentru categorii; formularul de sursa foloseste selectie din taxonomie, cu actiune explicita pentru categorie noua.
- #25/#92: `applications.json` este versionat la schema 1.0 si validat de frontend/CI.

### Conectori

- #313-#320 / Package 2C: pregatit batch-ul Remote-first cu 29 surse fail-closed; 23 reutilizeaza Greenhouse/Ashby, Whereby reutilizeaza Lever, Slite reutilizeaza BambooHR, Cal.com foloseste noul connector generic BreezyHR, SafetyWing noul connector generic Pinpoint, Traefik Labs un collector bounded peste transportul web securizat, iar Float pastreaza semantica `success_empty`. Nicio sursa noua nu este activata implicit.
- #315: connectorul Lever existent este cablat in dispatch-ul ATS canonic.
- #58: adaugat connector SmartRecruiters Public Posting API cu paginare, detalii complete, normalizare in `CollectionResult` si teste izolate; nu este rutat sau activat in Source Registry pana la validarea live.

### Remedieri

- #483: eliminat false-SUCCESS-ul in care `/health/db` confirma doar conectivitatea iar schema TEST putea lipsi complet; promotion PASS necesita acum migration/schema readiness si checklist terminal fara pasi incompleti.


- #266: health/readiness PROD valideaza acum accesul real la `data/search-config.json` prin GitHub Contents API, eliminand false-PASS-ul produs de verificarea doar a metadata repo.

- #207: normalizat `FRONTEND_ORIGIN` in etapa de capturare a evidence-ului DEV/TEST, evitand esecul `curl` produs de whitespace in GitHub Environment variable dupa un deploy reusit.
- #154: badge-ul `De evaluat` foloseste aceeasi eligibilitate de freshness si mod de lucru ca lista; resetarea filtrelor produce un contor coerent cu randurile eligibile.
- #153: reload-ul poate reobtine un Google ID token prin Google Identity Services folosind numai emailul contului autorizat ca `login_hint`; tokenul nu este persistat, iar `/auth/session` continua sa valideze server-side `ALLOWED_GOOGLE_SUB`. Logout explicit dezactiveaza auto-select.
- #140: eliminat self-call-ul intern MCP -> REST pentru `get_issue`, `create_issue` si `update_issue`; issue tools folosesc acum direct GitHub App Claude -> installation token -> GitHub API, rezolvand `Unexpected bridge error` observat live.
- #121 / Pachetul 2A8: build-ul Static Assets, allowlist-ul `/data/*` si testele de securitate folosesc manifestul comun `shared/runtime-data.mjs`; `nomenclatures.json` este protejat coerent, iar `search-state.json` ramane intern.
- #114: adaugat `source-categories.json` in allowlist-ul protected data al Worker-ului; eliminat 404-ul care bloca incarcarea tuturor paginilor dupa deploy-ul Package 2A si adaugat test de regresie pentru toate asset-urile protejate.
- #83 / Pachetul 2A0: UI urmareste rularea manuala pana la un status terminal real, cu backoff controlat, recuperare a starii active dupa reload si tratament distinct pentru `completed_with_errors`; eliminata limita fixa de aproximativ 5 minute.
- #79 / Pachetul 1: full search este manual-only; eliminate trigger-ele `push` si `schedule`, iar `PUT /config` nu mai porneste cautarea.
- #79 / Pachetul 1: `POST /commands/run` foloseste criteriile curente, blocheaza concurenta si produce un singur dispatch `manual-ui`.
- #79 / Pachetul 1: geografia devine fail-safe: target explicit obligatoriu, RO/BE/LU restaurat, iar Hybrid/Onsite cu geografie necunoscuta nu este presupus eligibil.
- #79 / Pachetul 1: adaugate teste de regresie, securitate si guard CI pentru a preveni reintroducerea trigger-elor automate.
- #33 / Pachetul 1: publicarea rezultatelor pastreaza commit-urile concurente non-data prin retry si opreste explicit publicarea daca fisierele canonice de rezultate au fost modificate concurent; acoperit prin test Git real, fara force push.
- #81: documentata configuratia Cloudflare Workers Builds: root-ul proiectului trebuie sa fie `command-api`; rularea Wrangler din repository root fara config produce `Missing entry-point to Worker script or to assets directory`.

- #54: providerii generici LinkedIn, Indeed, Workday, Greenhouse, Workable, SmartRecruiters, Ashby si Lever nu mai sunt trimisi crawlerului web cat timp ruta dedicata este amanata; JobsPipe ramane dezactivat.
- #54: adaugat fallback Chromium/Playwright pentru prima pagina dinamica accesibila fara `JobPosting`, fara bypass robots/login/CAPTCHA si cu maximum 2 sesiuni browser simultan.
- #54: restransa descoperirea linkurilor non-job (`pricing`, `products`, `resources`, `webinars`, `status`, `demo`, `career-advice` etc.) si extins diagnosticul per sursa cu metoda, URL final, HTTP/robots, browser si motivul esecului.

- Validare live #49: 128 surse web incercate, 56 anunturi extrase din 12 site-uri. Corectate atribute HTML nule, adrese JSON-LD in liste si detectarea eronata a login-ului; Loguri separa rezultatele partiale si blocajele.

- #49 redeschis: colectare web reala pentru surse fara API, prin pagini de cariere/anunturi/paginare si JobPosting JSON-LD. Rezultate si limite per pagina/sursa, transport public protejat, teste izolate; fara dependinte noi.

- #49: colectare din catalog pentru toate sursele active suportate; JobsPipe si Jobicy independente, fara modificarea scoring-ului.
- Loguri: acoperire reala, surse nesuportate si omiteri motivate, erori/query si records/sursa.
- Deduplicare intre provideri si protectie pentru ID-uri locale identice; pastrarea rezultatelor la esec total.
- Rutare comuna Python/Worker/UI; cooldown Jobicy de o ora si teste izolate in CI. E2E de confirmat dupa merge.

### Documentatie

- #450 / ADR-007: aprobat si documentat target-ul Multiuser Google-first: `user_identity -> app_user -> profile`, sesiuni JSCC opace/revocabile, `AuthContext`, RLS transaction-local, lifecycle/ADMIN privacy, authority matrix JSON->PostgreSQL si pregatirea extensiei viitoare email/parola fara redesign de tenancy. Implementarea ramane neautorizata si fara mutatii DEV/TEST/PROD.

- 2026-09-27: standardizata evaluarea surselor noi in `docs/source-strategy.md`: acoperire geografica reala, roluri tinta, remote/eligibilitate, volum relevant dupa filtre, calitate/duplicate, contract, acces tehnic, ToS si canonical company-site resolution. `.ai-instructions.md` v1.16 adauga triggerul `JSCC + URL` care obliga consultarea acestei reguli inainte de verdict, fara a reintroduce `priority` in Source Registry.

- #288: `docs/agentflow.md` -> v1.1; aliniat contractul canonic cu modelul DTP din Discovery: DTP devine handoff formal Discovery -> Development, Discovery ramane sursa de adevar pentru intentia de business, Development pentru implementare, iar boundary-ul intre etape/chaturi si stop conditions sunt explicite; template-ul Discovery este versionat separat la v2.0 si foloseste taxonomia canonica Phase/Status.

- #285: documentatia AgentFlow este consolidata in `docs/agentflow.md` v1.0, aliniata cu `GOVERNANCE.md` v1.11 si taxonomia canonica Phase/Status; sunt definite routing-ul AGENTFLOW/LEGACY-ADAPTED, control tokens `APPROVE_TRANSFER`, `APPROVE_TASK_CONTRACT`, `PROD_GO`, architecture delta check si handoff-ul catre lifecycle-ul DEV -> TEST -> PROD.

- Adaugat contractul canonic `docs/testing/qa-testability-ui-contract.md`: fluxurile UI automatizabile sunt DOM-first, dialogurile browser-native nu sunt acceptate in nominal DEV/TEST, iar blocajele de acest tip devin `BLOCKED-TESTABILITY`; #257 urmareste violarea curenta din stergerea Surse/Nomenclatoare.
- #224: adaugat enforcement lightweight pentru politica de documentatie: CI verifica doar Markdown-ul schimbat, runbook-urile active esueaza peste 200 de linii si primesc warning peste 150, iar template-ul de executable task cere context minim explicit.
- #220: introdusa politica de documentatie cu progressive disclosure si context budget; AI nu mai incarca implicit toate documentele canonice, Issues/runbook-urile au limite de marime, iar analiza nu mai este sincronizata ca documentatie live dupa fiecare implementare.
- #216: clarificat lifecycle-ul release-urilor multi-wave: checkpoint-urile intermediare pot valida DEV -> TEST si se opresc inainte de PROD; dupa finalizarea tuturor wave-urilor se ingheata un singur Final Release Candidate care parcurge integral DEV -> TEST -> PROD si produce Release Record.

- #198: documentat lantul permanent de artifacts `promotion-dev-pass -> promotion-test-deployed -> promotion-test-pass -> release-record`, gate-urile automate, concurenta per mediu si cerintele conditionale de rollback/config/DB.
- Clarificata capabilitatea Claude de testare web/browser: `ARCHITECTURE.md` -> v1.11 si `.ai-instructions.md` -> v1.8. Browser/UI testing este mod QA suportat atunci cand sesiunea Claude il expune si preflight-ul confirma accesul; DevTools/Network, shell/CLI/Playwright, GitHub Actions si Cloudflare raman capabilitati separate. Toate testele Claude viitoare trebuie sa declare conditiile de browser, autentificare, evidence, rollback si owner gate.
- #145: revizuite si aliniate documentele proiectului afectate de configuratia finala AI GitHub; `ARCHITECTURE.md` -> v1.9, `GOVERNANCE.md` -> v1.5, `.ai-instructions.md` -> v1.6; README, CONTRIBUTING, ADR-002 si analizele bridge/MCP descriu acum starea operationala reala.
- #141/#144: documentate `Branch Target Safety Rule` si `Issue Metadata Preservation Rule`; operatiile de continut nu folosesc direct `main`, iar titlul/label-urile unui Issue existent se pastreaza implicit.
- #136: actualizate analiza si documentatia operationala pentru Remote MCP Claude; adaugate dependintele MCP/OAuth si pasii de configurare `OAUTH_KV` + `MCP_OWNER_ACCESS_CODE`.
- Governance: introdus baseline obligatoriu pe starea GitHub, `Implementation Preservation Rule`, interdictia refactorizarii oportuniste si `Deploy Immutability Rule`; conversatia/memoria/copii locale raman context, nu adevar tehnic.
- #132: adaugate ADR-002, analiza/runtime docs pentru `ai-github-bridge`; `ARCHITECTURE.md` actualizat la v1.7 si v1.6 arhivat.
- Pachetul 2A8: documentat contractul canonic pentru nomenclatoare, distinctia `system/semantic` vs `extensible`, geografia canonica, tipurile de lucru/contract si regulile de integritate referentiala.
- Pachetul 2A: `ARCHITECTURE.md` actualizat la v1.5, v1.4 arhivat; documentate contractele `sources`, `source-categories` si `applications`, plus statusul livrarii Package 2.
- Definit fluxul formal `Ideas / Requirements -> Analiza -> cerinta/decizie aprobata explicit -> Development -> implementare` si interzisa trecerea directa din idei sau analiza in Development.
- Adaugate criteriile de maturitate pentru transferul unei idei in `Analiza` si formatul scurt de sumar pentru transfer.
- Aliniate `GOVERNANCE.md`, `.ai-instructions.md`, `CONTRIBUTING.md` si `README.md` cu noul flux de lucru.
- Aliniate `GOVERNANCE.md`, `.ai-instructions.md`, `CONTRIBUTING.md`, `README.md` si documentele tehnice cu `ARCHITECTURE.md` v1.0.
- Clarificata precedenta intre arhitectura, guvernanta si instructiunile AI.
- Documentat taskul programat ChatGPT `Actualizare documentatie proiect` pentru review periodic la 2 ore.
- Restructurat `docs/requirements.md` conform structurii oficiale a documentului de cerinte.
- Eliminata documentatia backend legacy care contrazice arhitectura curenta.
- Clarificat faptul ca autorizarea curenta este single-user, iar arhitectura multi-user este `UNDER ANALYSIS`.

## 0.05 - 2026-09-06

### Interfata

- KPI-urile din `Joburi noi` devin filtre rapide single-select.
- Tara este afisata separat in Joburi noi, De evaluat si Aplicari.
- Joburile multi-country folosesc `prima tara + N` in lista si toate tarile in detalii.
- Detaliile jobului includ campuri separate pentru locatie, tari, remote scope si sursa.
- `Criterii de selectie` include regiuni `EU`, `US`, `Asia` si tari individuale.
- Adaugate excluderi teritoriale pe regiuni si tari.
- Cardul `Excluderi` este compactat.
- `Ultima rulare` afiseaza numarul surselor procesate.
- Adaugata pagina `Loguri` cu ultimele 10 rulari.

### Surse

- Pagina `Surse` permite adaugare, editare, activare/dezactivare si stergere.
- Modificarile sunt persistate canonic prin Command API si GitHub Contents API.
- URL-urile duplicate sunt blocate.
- UI separa starea din catalog de disponibilitatea connectorului.
- Catalogul legacy este normalizat la schema 1.0 la prima modificare persistenta.

### Geografie

- Adaugate campurile canonice `countries`, `country_codes`, `remote_scope`.
- Remote fara teritoriu explicit este tratat ca Worldwide.
- Remote cu tari explicite necesita Romania intre tarile acceptate.
- Remote EU/EMEA foloseste restrictia declarata.
- Remote Worldwide ramane eligibil la excluderi regionale.
- Conflictele includere/excludere sunt blocate in UI, Command API si configuratia motorului.

### Rulare si loguri

- `run-status.json` include `sources_processed` si `failed_sources`.
- JobsPipe este numarat ca o singura sursa indiferent de transportul Apify/Direct.
- Adaugat `data/run-history.json`, maximum 10 rulari.
- Publicarea rezultatelor reincearca de maximum 3 ori daca `main` se modifica in timpul push-ului.

### CI

- CI valideaza si Python/search configuration.
- Adaugate teste de regresie pentru geografie si normalizarea sursei JobsPipe.
- Raman active validarile React/Vite si Cloudflare Worker dry-run.

### Stare operationala

- JobsPipe transport: `apify`.
- Plafon Apify: 100 joburi brute/rulare.
- Validarea CI este finalizata; validarea E2E live pentru 0.05 ramane de confirmat.

## 0.04 - 2026-09-05

### JobsPipe transport

- Adaugat `jobspipe_mode`: `disabled`, `apify`, `direct`.
- Apify devine transportul recomandat dupa stabilizare.
- JobsPipe Direct ramane fallback cu quota guards.
- UI permite selectarea transportului si configurarea limitelor specifice.
- Adaugat suport pentru secretul GitHub Actions `APIFY_TOKEN`.
- Plafon Apify implicit: 5.000 joburi brute/rulare; configurabil 100-20.000.
- La introducerea functionalitatii transportul a ramas initial dezactivat pentru stabilizare.

## 0.03 - 2026-09-05

### Frontend

- #194 / R1.5: dupa un genuine HTTP 409, UI confirma o singura data run-status; polling continua numai daca exista un run activ, altfel butonul revine imediat la idle.
- #35 / R1.5: canonicalizeaza aliasurile de tara dupa codul canonic si elimina duplicate lingvistice precum `Belgium` + `Belgia` din output si afisare.
- Migrare completa la React 18 + Tailwind CSS + Vite.
- Layout principal centrat, maximum 1400 px.
- Fundal slate deschis si carduri albe cu border/shadow discret.
- Profil discret cu dropdown si logout.
- Albastru rezervat actiunii primare `Ruleaza verificarea`.
- Verde folosit pentru stari active/succes.
- KPI-uri afisate numai in `Joburi noi`.
- Filtre impartite pe doua randuri.
- Filtru vechime: 24h / 36h / 48h / 5 zile.
- Multiselect Remote / Hibrid / Onsite / N/A.
- FIT descrescator implicit + optiune crescator.
- `Reseteaza filtrele`.
- Tabel compact cu actiuni la hover.
- Badge-uri sidebar cu contrast ridicat.
- `Criterii de selectie` in grid responsive 1/2 coloane.

### Autentificare si securitate

- Google Sign-In integrat in React.
- Separare explicita intre login si incarcarea datelor.
- Eroarea de date nu mai invalideaza sesiunea Google.
- Retry explicit pentru incarcarea datelor protejate.
- Token Google pastrat numai in memoria paginii.
- `/data/*` protejat prin Cloudflare Worker.
- Logout-ul goleste datele clientului.

### Command API

- `GET /auth/config`.
- `POST /auth/session`.
- `POST /commands/run`.
- `PUT /config`.
- Protectie duplicate run.
- Persistenta configuratie prin GitHub Contents API.

### Search engine

- Colectare maxima 5 zile pentru filtrare locala 24h/36h/48h/5 zile.
- JobsPipe polling incremental.
- Preview gratuit.
- Cursor backlog.
- Buget 14 credite/rulare.
- Guard lunar 950.
- Circuit breaker quota.
- JobsPipe a fost dezactivat in perioada initiala de stabilizare.

### Build si hosting

- GitHub Pages eliminat din arhitectura.
- Hosting prin Cloudflare Worker Static Assets.
- Build React/Vite integrat in build-ul Worker.
- CI valideaza frontend-ul si `wrangler deploy --dry-run`.

### Documentatie

- Cerinte sincronizate cu implementarea React.
- Arhitectura actualizata.
- Command API actualizat.
- Contractele JSON actualizate.
- Strategia surselor actualizata.
- Adaugat inventar functional separat.

## 0.02 - 2026-09-03

### Functionalitati

- Previzualizare dinamica a rezultatelor in Criterii de selectie.
- Redenumirea aplicatiei in Job Search.

### Buguri rezolvate

- Separarea continutului intre Joburi noi, De evaluat, Aplicari, Criterii de selectie si Surse.
- Ascunderea controalelor care apartin altor pagini.
- Ascunderea actiunii Ruleaza verificarea in Criterii de selectie.

## 0.01 - 2026-09-03

### Functionalitati

- Criterii de selectie salvate local.
- Excluderi dinamice.
- Afisarea versiunii aplicatiei.