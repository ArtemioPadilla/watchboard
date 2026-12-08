# Plan de issues y PRs — revisión 2026-12

**Fuente única:** el backlog de [README.md](README.md). [issues.json](issues.json) se genera a partir de él (98 issues: 107 items menos 9 fusionados) y [file-issues.sh](file-issues.sh) los crea en GitHub. **El script es un dry run por defecto**: no crea nada hasta que lo corras con `APPLY=1`.

## Cómo está organizado

- **Un issue por problema**, con título `[ID] …`, para que un PR pueda cerrarlo con `Closes #n`. El cuerpo trae contexto, qué hacer, criterio "Hecho cuando", archivos, la evidencia y el PR planeado.
- **Un PR por grupo de archivos**, no por issue. Dos agentes nunca tocan el mismo archivo en la misma oleada, así que los PRs de una oleada se pueden hacer en paralelo.
- **Milestones:** `M1 · Camino rápido y deploy` (P0), `M2 · Confianza y calidad` (P1), `M3 · Crecimiento` (P2), `M4 · Higiene` (P3).
- **Labels:**
  - `review-2026-12`: todos los issues del plan.
  - `prio:P0…P3`: prioridad.
  - `area:*`: área de trabajo.
  - `effort:XS|S|M|L`: tamaño estimado.
  - `agent-ready`: lo puede tomar un subagente sin preguntar nada.
  - `needs-decision`: espera una de tus decisiones D1–D9 del README §4.
  - `owner-task`: trabajo humano, sin PR.
- **Rama:** `claude/pr-NN-<tipo>`. El cuerpo del PR lleva `Closes #…` y la evidencia de verificación (comandos y capturas).
- **Merge:** a mano, y solo después de `gh pr checks <n> --watch --fail-fast` en verde. `main` no tiene branch protection y el auto-merge se dispara al instante (CLAUDE.md, "Merging").

## Ruta crítica

```
PR-01 ──▶ PR-12 ──▶ PR-22 ──▶ PR-34 (scan unificado)
  │          ▲
PR-02 ──▶ PR-25
PR-11 (D1) ─┴──▶ PR-21 (alerts en vivo)
PR-04 ──▶ (todo deploy confiable)
PR-09 ──▶ PR-14 ──▶ PR-13 ──▶ PR-37
PR-07 + PR-08 ──▶ PR-28
```

**Conflictos de archivos a vigilar en la oleada 1:** solo PR-01 toca `scripts/hourly-scan.ts`, así que la URL de Reuters de `hourly-scan.ts:49` (parte de P-06) se quita ahí y no en PR-03. Solo PR-02 toca `hourly-scan.yml`. PR-09 toca el finalize de `update-data.yml`, y PR-14 (oleada 2) reescribe su prompt después.

Con las oleadas 1 y 2 terminadas, la latencia de alertas debería pasar de horas a ~20–30 min, los deploys dejarían de depender de la tolerancia de GitHub y `/es/` dejaría de mostrar datos de abril.


## Oleada 1 — P0 sin decisiones (en paralelo, hoy mismo)

| PR | Título | Cierra | Prioridad | Esfuerzo | Decisión | Rama |
|---|---|---|---|---|---|---|
| **PR-01** | fix(scan): conservar el state del light scan y ventana desde lastScan | P-01, P-04 | P0 | XS + S | — | `claude/pr-01-fix-scan` |
| **PR-02** | fix(hourly-scan): renderizar prompts antes de Claude y validar suggestedSlug | AI-01, S-01 | P0 | XS + XS | — | `claude/pr-02-fix-hourly-scan` |
| **PR-03** | fix(light-scan): fecha real de publicación, sin ítems zombi, timeouts | P-06, P-07 | P0 | S + XS | — | `claude/pr-03-fix-light-scan` |
| **PR-04** | fix(build): OG sin descargas remotas, artefacto < 1 GB, reintento ante exit 134 | BX-01, B-01, B-02, B-04 | P0 | S + S + S + XS | — | `claude/pr-04-fix-build` |
| **PR-05** | fix(csp): permitir push.watchboard.dev + test | C-01 | P0 | XS | — | `claude/pr-05-fix-csp` |
| **PR-06** | fix(home): error de hidratación #418 en móvil | F-02 | P1 | XS | — | `claude/pr-06-fix-home` |
| **PR-07** | fix(i18n): no servir traducciones más viejas que el inglés | T-01 | P0 | S | — | `claude/pr-07-fix-i18n` |
| **PR-08** | fix(translate): validar y publicar por tracker, hashes por idioma | T-02 | P0 | S | — | `claude/pr-08-fix-translate` |
| **PR-09** | feat(meta): dayCount/dateline deterministas; lastUpdated y digest solo con cambios reales | E4-01, AI-04 | P0 | S + S | — | `claude/pr-09-feat-meta` |
| **PR-10** | fix(pages): /videos y /vote leen su JSON desde la ruta correcta | V-02 | P1 | XS | — | `claude/pr-10-fix-pages` |
| **PR-43** | fix(data): IDs de evento duplicados hacen fallar el build | BX-02 | P0 | S | — | `claude/pr-43-fix-data` |

## Oleada 2 — desbloqueos (algunos esperan D1, D3, D5, D6)

| PR | Título | Cierra | Prioridad | Esfuerzo | Decisión | Rama |
|---|---|---|---|---|---|---|
| **PR-11** | feat(worker): scheduler externo vía workflow_dispatch, /cron autenticado, deploy desde CI | P-02, C-03 | P0 | S + S | D1 | `claude/pr-11-feat-worker` |
| **PR-12** | fix(scan): traspaso real light → heavy (#376) | P-03 | P0 | S | — | `claude/pr-12-fix-scan` |
| **PR-13** | feat(lint): linter de eventos nuevos y tabla fija de tiers | AI-05, AI-06, E4-03 | P1 | M + S + S | — | `claude/pr-13-feat-lint` |
| **PR-14** | fix(prompts): nightly reescrito (búsqueda mínima, KPIs, salida estructurada) | AI-02, E4-02, AI-08, AI-09 | P1 | M + M + XS + XS | — | `claude/pr-14-fix-prompts` |
| **PR-15** | fix(media): thumbnails que sean imágenes y del tamaño correcto | E4-05 | P1 | S | — | `claude/pr-15-fix-media` |
| **PR-16** | chore(telegram): recablear o retirar telegram-notify | P-12 | P0 | S | — | `claude/pr-16-chore-telegram` |
| **PR-17** | fix(deploy): seed e init disparan deploy | B-03 | P0 | XS | — | `claude/pr-17-fix-deploy` |
| **PR-18** | chore(self-review): rotación que avanza y dedupe por fingerprint | O-04 | P1 | XS | — | `claude/pr-18-chore-self-review` |
| **PR-19** | chore(triage): podar particiones semanales | H-02 | P3 | ? | — | `claude/pr-19-chore-triage` |
| **PR-20** | fix(video): sin titulares repetidos/viejos, volumen normalizado, pista es | V-01, V-03, V-04 | P1 | S + XS + S | — | `claude/pr-20-fix-video` |
| **PR-41** | chore(trackers): archivar trackers terminados | E7-01 | P1 | S | D6 | `claude/pr-41-chore-trackers` |
| **PR-42** | fix(newsletter): proveedor real o retirar /newsletter | C-02 | P2 | S | D3 | `claude/pr-42-fix-newsletter` |
| **PR-44** | test(ci): gates que corren, e2e estable, tests live y e2e contra dist | BX-04, BX-05, BX-06, BX-07 | P1 | XS + S + XS + S | — | `claude/pr-44-test-ci` |
| **PR-45** | fix(docker): imagen ligera y compose que arranca | BX-03 | P1 | XS | — | `claude/pr-45-fix-docker` |

## Oleada 3 — calidad visible

| PR | Título | Cierra | Prioridad | Esfuerzo | Decisión | Rama |
|---|---|---|---|---|---|---|
| **PR-21** | feat(alerts): alerts.json en vivo desde el Worker | P-08 | P0 | S | D1 | `claude/pr-21-feat-alerts` |
| **PR-22** | fix(scan): logging honesto y decisiones del heavy en el triage log | P-09 | P0 | XS | — | `claude/pr-22-fix-scan` |
| **PR-23** | feat(scan): fixture etiquetado para scoring y ruteo | P-11 | P0 | S | — | `claude/pr-23-feat-scan` |
| **PR-24** | feat(alerts): texto público con fuente y tier, también a Bluesky | C-05, P-10 | P0 | S + S | — | `claude/pr-24-feat-alerts` |
| **PR-25** | fix(prompts): hourly act y triage reescritos | AI-03 | P1 | S | — | `claude/pr-25-fix-prompts` |
| **PR-26** | perf(tracker): HTML < 300 KB gz y páginas de idioma con Loader | F-01 | P1 | M | — | `claude/pr-26-perf-tracker` |
| **PR-27** | fix(seo): canonical/hreflang por idioma, sitemap con lastmod, 404, noindex de delgados | F-03, F-09, E6-03 | P1 | S + S + XS | — | `claude/pr-27-fix-seo` |
| **PR-28** | fix(i18n): idioma desde la URL, literales a t(), español consistente, purga | T-03, T-04, T-05, T-06 | P1 | S + XS + M + XS | — | `claude/pr-28-fix-i18n` |
| **PR-29** | fix(a11y): tour, paneles y reduced-motion | A11Y-01, A11Y-02, A11Y-03 | P1 | S + S + S | — | `claude/pr-29-fix-a11y` |
| **PR-30** | fix(a11y): feed, contraste, nombres accesibles, skip link y gate de axe | A11Y-04, A11Y-05, A11Y-06, A11Y-07 | P1 | XS + XS + S + S | — | `claude/pr-30-fix-a11y` |
| **PR-31** | fix(social): aprobación segura, presupuesto por plataforma, juez, recuperar slots | SC-01, SC-02, SC-03, SC-04, C-08, C-06, AI-10 | P1 | S + XS + XS + S + S + XS + S | — | `claude/pr-31-fix-social` |
| **PR-32** | fix(mcp): ruta de datos en producción, smoke test, respuestas acotadas | M-01, M-02 | P1 | S + S | — | `claude/pr-32-fix-mcp` |
| **PR-33** | feat(lifecycle): Prune que funciona y new_tracker como borrador | E7-02, E7-04 | P1 | S + S | D9 | `claude/pr-33-feat-lifecycle` |

## Oleada 4 — estructura y confianza

| PR | Título | Cierra | Prioridad | Esfuerzo | Decisión | Rama |
|---|---|---|---|---|---|---|
| **PR-34** | refactor(scan): un solo workflow de scan (ADR) | P-05 | P0 | M | — | `claude/pr-34-refactor-scan` |
| **PR-35** | feat(trust): metodología, correcciones y etiqueta de IA en todas las superficies | E6-01, E6-02 | P1 | S + S | D4 | `claude/pr-35-feat-trust` |
| **PR-36** | feat(metrics): SLO de latencia, audiencia, canary de entrega y guardia de cuota | O-01, AUD-03, O-03, AI-07 | P1 | S + S + S + S | — | `claude/pr-36-feat-metrics` |
| **PR-37** | fix(data): corregir tiers históricos y verificar afirmaciones de alto impacto | E4-04, E4-09 | P1 | M + M | — | `claude/pr-37-fix-data` |
| **PR-38** | security: sin skip-permissions, inputs vía env, dependencias | S-02, S-03, S-04 | P1 | S + XS + S | — | `claude/pr-38-security` |
| **PR-39** | fix(frontend): globo con geografía, LCP, analytics respetuoso, detalles de UI | F-06, F-07, F-08, F-10 | P1 | S + S + XS + XS | D8 | `claude/pr-39-fix-frontend` |
| **PR-40** | chore: higiene, docs y conflictos de métricas | H-01, H-03, H-05, H-04 | P3 | ? + ? + ? + ? | — | `claude/pr-40-chore` |

## Tareas tuyas (sin PR)

| Issue | Qué | Decisión |
|---|---|---|
| **C-04** | Decidir X | D2 |
| **E7-03** | Crear trackers para historias grandes ausentes | D9 |
| **VT-01** | Decidir si se mantiene `/vote` (T-a) | VT |
| **AUD-01** | Revisar PostHog y Cloudflare Web Analytics: visitantes únicos semanales sin bots, referrers del 19–26 de noviembre y retención a 7 y 30 días | — |
| **AUD-02** | Dar de alta Search Console y Bing Webmaster y enviar los sitemaps (fusiona D-06) | — |
| **D-01** | Posicionamiento | D7 |
| **D-02** | Apostar por el español y LatAm: trackers de México (seguridad, Sheinbaum, cárteles) y LatAm al día, en español real. Canales de la región: **WhatsApp Channels, YouTube Shorts y TikTok** (Telegram, Bluesky y X apenas pesan ahí). Los posts de video ya se generan; falta publicarlos en esos canales (los adaptadores de Meta e Instagram ya existen como stub). | — |
| **D-03** | Preparar el "momento shock": tener plantillas listas para abrir un tracker en menos de 6 h cuando estalle algo grande, porque así despegaron Flightradar24, Liveuamap, OWID y World Monitor. Requiere E7-04 y P-05. | — |
| **D-04** | Lanzamiento en comunidades con texto **escrito a mano**: r/OSINT exige código público y prohíbe textos de IA y marketing, y los borradores de `docs/launch-posts.md` (emoji, "AI-powered") son justo lo que esas reglas eliminan. Show HN con una demo concreta (por ejemplo, la página de latencia de O-01) y no un listado de features. | — |
| **D-05** | Embeds para periodistas y bloggers (ya existe `embed/[tracker]`): documentarlos y ofrecerlos a medios en español. | — |

Además están las decisiones **D1–D9** del README §4. Las que desbloquean más trabajo son **D1** (el token del scheduler: PR-11 y PR-21), **D5** (es/pt: PR-08) y **D4** (etiquetado de IA y editor: PR-35).

## Catálogo completo de issues

| ID | Título | Prio | Milestone | PR | Labels clave |
|---|---|---|---|---|---|
| P-01 | Dejar de borrar el state del light scan | P0 | M1 | PR-01 | `area:pipeline` `agent-ready` |
| P-02 | Scheduler externo: el Worker llama a `workflow_dispatch` | P0 | M1 | PR-11 | `area:pipeline` `needs-decision` |
| P-03 | Traspaso real light → heavy (#376) | P0 | M1 | PR-12 | `area:pipeline` `agent-ready` |
| P-04 | Ventana del heavy scan: desde `lastScan`, no 2 h fijas | P0 | M1 | PR-01 | `area:pipeline` `agent-ready` |
| P-05 | Unificar light y heavy en un solo workflow | P0 | M1 | PR-34 | `area:pipeline` `agent-ready` |
| P-06 | Fecha real de publicación y fin de los ítems zombi | P0 | M1 | PR-03 | `area:pipeline` `agent-ready` |
| P-07 | Timeouts en todos los fetch del scan | P0 | M1 | PR-03 | `area:pipeline` `agent-ready` |
| P-08 | `alerts.json` en vivo sin rebuild | P0 | M1 | PR-21 | `area:pipeline` `needs-decision` |
| P-09 | Logging honesto en el scan | P0 | M1 | PR-22 | `area:pipeline` `agent-ready` |
| P-10 | Alerta del light scan también a Bluesky | P0 | M1 | PR-24 | `area:pipeline` `agent-ready` |
| P-11 | Revisar el scoring y el ruteo | P0 | M1 | PR-23 | `area:pipeline` `agent-ready` |
| P-12 | Quitar o recablear `telegram-notify.yml` | P0 | M1 | PR-16 | `area:pipeline` `agent-ready` |
| B-01 | Bajar el artefacto de Pages por debajo de 1 GB | P0 | M1 | PR-04 | `area:build-deploy` `agent-ready` |
| B-02 | Renderizar OG en un proceso hijo | P0 | M1 | PR-04 | `area:build-deploy` `agent-ready` |
| B-03 | Disparar el deploy desde `seed-tracker.yml` e `init-tracker.yml` | P0 | M1 | PR-17 | `area:build-deploy` `agent-ready` |
| B-04 | Reintentar el build una vez ante exit 134 | P0 | M1 | PR-04 | `area:build-deploy` `agent-ready` |
| C-01 | Permitir `push.watchboard.dev` en la CSP | P0 | M1 | PR-05 | `area:canales` `agent-ready` |
| C-02 | Newsletter: integrar o retirar | P2 | M3 | PR-42 | `area:canales` `needs-decision` |
| C-03 | Autenticar `POST /cron` del Worker y desplegarlo desde CI | P1 | M2 | PR-11 | `area:canales` `agent-ready` |
| C-04 | Decidir X | P2 | M3 | humano | `area:canales` `needs-decision` `owner-task` |
| C-05 | Texto público de alertas | P1 | M2 | PR-24 | `area:canales` `agent-ready` |
| C-06 | Perfil y posts de Bluesky | P2 | M3 | PR-31 | `area:canales` `agent-ready` |
| C-08 | Posters que recuperen slots perdidos | P1 | M2 | PR-31 | `area:canales` `agent-ready` |
| E4-01 | Calcular `dayCount`, `dateline` y "Days of Conflict" en build | P0 | M1 | PR-09 | `area:datos` `agent-ready` |
| E4-02 | Los KPIs se re-verifican o se marcan como viejos | P1 | M2 | PR-14 | `area:datos` `agent-ready` |
| E4-03 | Que `check-source-tiers.ts` revise de verdad | P1 | M2 | PR-13 | `area:datos` `agent-ready` |
| E4-04 | Corregir los tiers y resolver los redirects de Google News | P1 | M2 | PR-37 | `area:datos` `agent-ready` |
| E4-05 | Thumbnails que sean imágenes | P1 | M2 | PR-15 | `area:datos` `agent-ready` |
| E4-09 | Verificación de afirmaciones de alto impacto | P1 | M2 | PR-37 | `area:datos` `agent-ready` |
| F-01 | HTML del tracker < 300 KB gz | P1 | M2 | PR-26 | `area:frontend` `agent-ready` |
| F-02 | Arreglar React #418 en el home móvil | P1 | M2 | PR-06 | `area:frontend` `agent-ready` |
| F-03 | Canonical y hreflang con locale | P1 | M2 | PR-27 | `area:frontend` `agent-ready` |
| F-06 | El globo del tracker con geografía | P1 | M2 | PR-39 | `area:frontend` `agent-ready` |
| F-07 | LCP del home < 2.5 s en desktop | P1 | M2 | PR-39 | `area:frontend` `agent-ready` |
| F-08 | Analytics con respeto al usuario | P1 | M2 | PR-39 | `area:frontend` `needs-decision` |
| F-09 | Sitemap y SEO técnico | P1 | M2 | PR-27 | `area:frontend` `agent-ready` |
| F-10 | Detalles de UI pendientes de junio | P1 | M2 | PR-39 | `area:frontend` `agent-ready` |
| E6-01 | Etiqueta de IA en cada superficie | P1 | M2 | PR-35 | `area:confianza-ia` `needs-decision` |
| E6-02 | Páginas de metodología y de correcciones | P1 | M2 | PR-35 | `area:confianza-ia` `needs-decision` |
| E6-03 | `noindex` para trackers delgados | P1 | M2 | PR-27 | `area:confianza-ia` `agent-ready` |
| E7-01 | Archivar trackers muertos | P1 | M2 | PR-41 | `area:cartera` `needs-decision` |
| E7-02 | Arreglar Prune | P1 | M2 | PR-33 | `area:cartera` `agent-ready` |
| E7-03 | Crear trackers para historias grandes ausentes | P1 | M2 | humano | `area:cartera` `needs-decision` `owner-task` |
| E7-04 | `new_tracker` como borrador con compuerta humana | P1 | M2 | PR-33 | `area:cartera` `needs-decision` |
| S-01 | Validar `suggestedSlug` y no interpolarlo en el shell | P0 | M1 | PR-02 | `area:seguridad` `agent-ready` |
| S-02 | Quitar `--dangerously-skip-permissions` del triage | P1 | M2 | PR-38 | `area:seguridad` `agent-ready` |
| S-03 | Inputs de `workflow_dispatch` vía `env` | P3 | M4 | PR-38 | `area:seguridad` `agent-ready` |
| S-04 | Dependencias | P3 | M4 | PR-38 | `area:seguridad` `agent-ready` |
| O-01 | Medir la latencia y la ventaja de detección | P1 | M2 | PR-36 | `area:observabilidad` `agent-ready` |
| O-03 | Canary de entrega real, no solo de credenciales | P1 | M2 | PR-36 | `area:observabilidad` `agent-ready` |
| O-04 | Self-review que avance y que alguien lea | P1 | M2 | PR-18 | `area:observabilidad` `agent-ready` |
| D-01 | Posicionamiento | P2 | M3 | humano | `area:crecimiento` `needs-decision` `owner-task` |
| D-02 | Apostar por el español y LatAm: trackers de México (seguridad, Sheinbaum, cárteles) y LatAm al día, en español real. Canales de la región: **WhatsApp Channels, YouTube Shorts y TikTok** (Telegram, Bluesky y X apenas pesan ahí). Los posts de video ya se generan; falta publicarlos en esos canales (los adaptadores de Meta e Instagram ya existen como stub). | P2 | M3 | humano | `area:crecimiento` `needs-decision` `owner-task` |
| D-03 | Preparar el "momento shock": tener plantillas listas para abrir un tracker en menos de 6 h cuando estalle algo grande, porque así despegaron Flightradar24, Liveuamap, OWID y World Monitor. Requiere E7-04 y P-05. | P2 | M3 | humano | `area:crecimiento` `needs-decision` `owner-task` |
| D-04 | Lanzamiento en comunidades con texto **escrito a mano**: r/OSINT exige código público y prohíbe textos de IA y marketing, y los borradores de `docs/launch-posts.md` (emoji, "AI-powered") son justo lo que esas reglas eliminan. Show HN con una demo concreta (por ejemplo, la página de latencia de O-01) y no un listado de features. | P2 | M3 | humano | `area:crecimiento` `needs-decision` `owner-task` |
| D-05 | Embeds para periodistas y bloggers (ya existe `embed/[tracker]`): documentarlos y ofrecerlos a medios en español. | P2 | M3 | humano | `area:crecimiento` `needs-decision` `owner-task` |
| H-01 | Borrar los archivos sueltos de la raíz (`probe*.ts`, `repro*.mjs`, `test-{collision-scan,geoparse,uk}.ts`, `*-simulation-*.txt`) y los scripts sin uso: `post-social.ts`, `generate-social-drafts.ts`, `generate-social-preview.ts`, `generate-header-image.ts`, `generate-profile-image.ts`, `cleanup-trash-thumbnails.ts` y `generate-artemis-trajectory.ts`. `generate-hook.ts` y `generate-stat-card.ts` hay que cablearlos o dejar de describirlos como vivos. Hecho cuando el grep de referencias sale vacío y los tests pasan. | P3 | M4 | PR-40 | `area:higiene` `agent-ready` |
| H-02 | Podar las particiones del triage-log a 8 semanas (`src/lib/triage-log.ts`) y no servir `state.json` (470 KB) públicamente. Hoy pesan 28 MB y crecen unos 2 MB por semana. | P3 | M4 | PR-19 | `area:higiene` `agent-ready` |
| H-03 | Actualizar la documentación. En CLAUDE.md: 125 → 134 trackers, "Astro 5" → 7, y las descripciones de `generate-stat-card`/`generate-hook`. En TECH_DEBT.md: TD-014. | P3 | M4 | PR-40 | `area:higiene` `agent-ready` |
| H-04 | Escribir un ADR sobre la historia del repo: 556 MiB de los 775 MiB son `public/_hourly`, más 139 MiB de MP4. Decidir si mover los logs fuera de git (artefactos, R2 o una rama huérfana). **No reescribir historia sin una decisión explícita.** | P3 | M4 | PR-40 | `area:higiene` `agent-ready` |
| H-05 | `public/_metrics/index.json` provoca el 70% de los conflictos de push en la matriz act. Hacer que cada job escriba su propio archivo y que el finalize los agregue. | P3 | M4 | PR-40 | `area:higiene` `agent-ready` |
| AI-01 | Los prompts reciben `$(…)` literal | P0 | M1 | PR-02 | `area:prompts-ia` `agent-ready` |
| AI-02 | Reescribir el prompt del nightly | P1 | M2 | PR-14 | `area:prompts-ia` `agent-ready` |
| AI-03 | Reescribir los prompts del hourly act y del triage | P1 | M2 | PR-25 | `area:prompts-ia` `agent-ready` |
| AI-04 | Sacar del modelo lo determinista (R1 y R3) | P1 | M2 | PR-09 | `area:prompts-ia` `agent-ready` |
| AI-05 | Linter de eventos nuevos (R4) | P1 | M2 | PR-13 | `area:prompts-ia` `agent-ready` |
| AI-06 | Tabla fija medio → tier | P1 | M2 | PR-13 | `area:prompts-ia` `agent-ready` |
| AI-07 | Guardia de cuota (R9) | P1 | M2 | PR-36 | `area:prompts-ia` `agent-ready` |
| AI-08 | Extender el normalizador de enums a `timeline.json` (R5) y prohibir agentes en background en todos los prompts (R10) | P1 | M2 | PR-14 | `area:prompts-ia` `agent-ready` |
| AI-09 | Un solo `vars.CLAUDE_MODEL` en los 9 workflows (R8) | P1 | M2 | PR-14 | `area:prompts-ia` `agent-ready` |
| AI-10 | Cola social: prompt de 90 KB con reglas muertas (memes, fr/pt), un juez que se califica a sí mismo y digests huecos (R11 + subsistemas S-d) | P1 | M2 | PR-31 | `area:prompts-ia` `agent-ready` |
| T-01 | Dejar de servir traducciones viejas (T1) | P0 | M1 | PR-07 | `area:i18n` `agent-ready` |
| T-02 | Desbloquear `translate-data.yml` (T2 + T3) | P0 | M1 | PR-08 | `area:i18n` `agent-ready` |
| T-03 | Purgar las copias inglesas disfrazadas de traducción y añadir un check en CI (T4 + T5) | P1 | M2 | PR-28 | `area:i18n` `agent-ready` |
| T-04 | Prompt de traducción con glosario, sentence case, datelines y formato numérico (T6) | P1 | M2 | PR-28 | `area:i18n` `agent-ready` |
| T-05 | Idioma de la UI desde la URL y literales a `t()` (T7 + T8; fusiona F-04) | P1 | M2 | PR-28 | `area:i18n` `agent-ready` |
| T-06 | Español neutro/mexicano consistente en la UI (T9) | P1 | M2 | PR-28 | `area:i18n` `agent-ready` |
| A11Y-01 | Un solo diálogo en el tour con trampa de foco correcta y fondo `inert` (A1; fusiona F-05) | P1 | M2 | PR-29 | `area:a11y` `agent-ready` |
| A11Y-02 | Foco en los paneles de alertas y dossier, y dossier abrible desde el teclado (A2) | P1 | M2 | PR-29 | `area:a11y` `agent-ready` |
| A11Y-03 | Respetar `prefers-reduced-motion` y añadir un botón de pausa (A3) | P1 | M2 | PR-29 | `area:a11y` `agent-ready` |
| A11Y-04 | Quitar el `nested-interactive` del feed: 134 casos (A4) | P1 | M2 | PR-30 | `area:a11y` `agent-ready` |
| A11Y-05 | Contraste (A5) | P1 | M2 | PR-30 | `area:a11y` `agent-ready` |
| A11Y-06 | Nombres accesibles, `<h1>` en el globo y objetivos táctiles (A6 + A8) | P1 | M2 | PR-30 | `area:a11y` `agent-ready` |
| A11Y-07 | Skip link funcional (A7) y gate de axe en CI con baseline (A9) | P1 | M2 | PR-30 | `area:a11y` `agent-ready` |
| V-01 | Deduplicar titulares en una ventana ≥ 14 días y basar `noveltyBonus` en el titular (V-a); excluir titulares viejos o negativos del progress (V-b) | P1 | M2 | PR-20 | `area:video` `agent-ready` |
| V-02 | `/videos/` y `/vote/` están vacíos en producción por la ruta del JSON (V-c + T-c) | P1 | M2 | PR-10 | `area:video` `agent-ready` |
| V-03 | Normalizar el volumen a −14 LUFS (hoy −25) (V-d) | P1 | M2 | PR-20 | `area:video` `agent-ready` |
| V-04 | Publicar la narración en español o dejar de generarla (V-e + T10) y decidir Meta/YouTube (V-f) | P1 | M2 | PR-20 | `area:video` `needs-decision` |
| SC-01 | Que "Approve" deje de sobrescribir la cola (S-a) | P1 | M2 | PR-31 | `area:social` `agent-ready` |
| SC-02 | Pedir un PAT con scopes mínimos en la UI y `noindex` en `/social/` (S-b) | P1 | M2 | PR-31 | `area:social` `agent-ready` |
| SC-03 | Presupuesto por plataforma: Bluesky gasta hoy el presupuesto de X (S-c) | P1 | M2 | PR-31 | `area:social` `agent-ready` |
| SC-04 | Juez independiente o quitar el score (S-d); weekly digest publicable (S-e) | P1 | M2 | PR-31 | `area:social` `agent-ready` |
| VT-01 | Decidir si se mantiene `/vote` (T-a) | P2 | M3 | humano | `area:votacion` `needs-decision` `owner-task` |
| BX-01 | Quitar la descarga remota de miniaturas del OG por tracker | P0 | M1 | PR-04 | `area:build-deploy` `agent-ready` |
| BX-02 | Fallar el build ante IDs de evento duplicados y deduplicar los 196 actuales | P0 | M1 | PR-43 | `area:build-deploy` `agent-ready` |
| BX-03 | Imagen Docker usable: `COPY --chown`, tmpfs con `uid=101,gid=101` y smoke test en modo read-only | P1 | M2 | PR-45 | `area:build-deploy` `agent-ready` |
| BX-04 | Volver a ejecutar los gates de CI | P1 | M2 | PR-44 | `area:build-deploy` `agent-ready` |
| BX-05 | Estabilizar `dossier.spec.ts:50` | P2 | M3 | PR-44 | `area:build-deploy` `agent-ready` |
| BX-06 | Tests live con `User-Agent` identificable y ejecución semanal no bloqueante | P2 | M3 | PR-44 | `area:build-deploy` `agent-ready` |
| BX-07 | Playwright contra el `dist` construido, con su CSP de hashes | P2 | M3 | PR-44 | `area:build-deploy` `agent-ready` |
| M-01 | La ruta de producción (`npm run build && npm start`) devuelve vacío porque busca los datos en otro directorio; añadir un smoke test en CI (M-a + M-b) | P1 | M2 | PR-32 | `area:mcp` `agent-ready` |
| M-02 | Respuestas acotadas (`get_breaking_news` devuelve 305k caracteres y `list_trackers` llega truncado a mitad del JSON), `search_events` ordenado por fecha y README correcto (M-c, M-d, M-e) | P1 | M2 | PR-32 | `area:mcp` `agent-ready` |
| AUD-01 | Revisar PostHog y Cloudflare Web Analytics: visitantes únicos semanales sin bots, referrers del 19–26 de noviembre y retención a 7 y 30 días | P2 | M3 | humano | `area:audiencia` `needs-decision` `owner-task` |
| AUD-02 | Dar de alta Search Console y Bing Webmaster y enviar los sitemaps (fusiona D-06) | P2 | M3 | humano | `area:audiencia` `needs-decision` `owner-task` |
| AUD-03 | Guardar a diario el tráfico de GitHub (se pierde a los 14 días) y publicar `audience.json` con totales (fusiona O-02); llenar `utmClicks` o eliminarlo | P2 | M3 | PR-36 | `area:audiencia` `agent-ready` |

## Cómo crear los issues

```bash
# 1. Ver qué haría (no crea nada)
bash docs/reviews/2026-12/file-issues.sh
# 2. Crear milestones, labels e issues (idempotente: salta los [ID] ya existentes)
APPLY=1 bash docs/reviews/2026-12/file-issues.sh
```

Si cambias el backlog del README, regenera `issues.json` antes de volver a correrlo. Regenerar: `python3 docs/reviews/2026-12/tools/gen-issues.py && python3 docs/reviews/2026-12/tools/gen-plan.py`.

## Cómo lanzar una oleada con subagentes

1. Asigna cada PR de la oleada a un agente con la plantilla del README §6.2. Pégale el cuerpo de sus issues y la lista de archivos.
2. Cada agente trabaja en su propia rama o worktree (`isolation: worktree`) y abre su PR.
3. Una revisión independiente (`/code-review` o `/security-review` si toca workflows, el Worker o contenido de feeds) antes del merge.
4. Después del merge hay que verificar en producción el "Hecho cuando" de cada issue, y solo entonces cerrarlo. El patrón dominante de este repo es el verde que no hace nada.
