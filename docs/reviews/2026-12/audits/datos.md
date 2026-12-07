# Auditoría — datos de los trackers (2026-12-07)

Read-only. Historial vía clon blobless (el checkout local solo tiene 50 commits). Cada afirmación marcada [verified] (fuente) o [inferred].

## Problemas principales
1. **KPIs congelados.** 868 de 1,183 KPIs de trackers live (73%) con `lastUpdated` > 90 días; solo 18 actualizados en 30 días. 79 de 89 `kpis.json` live sin commit en > 30 días (ukraine-war, gaza-war, sudan-conflict, israel-palestine: 25–27 sep). [verified]
2. **El volumen de actualización cayó fuerte.** Eventos −72% en 8 semanas. Commits hourly/semana 209 → 64; candidatos de triage/semana 2,887 (W35) → 1,440 (W48). [verified] Causa probable: feeds silenciosos o falla de dedupe/scoring, no un ciclo de noticias más tranquilo. [inferred] (Coincide con el colapso del cron de GitHub — ver auditoría de latencia.)
3. **Muchas "actualizaciones" no traen noticias.** 20 trackers con digest en 14 días pero sin evento en 30. 317 de 827 digests en 30 días (38%) solo cambiaron `meta` o nada. Datelines atrasados vs `lastUpdated`: ukraine-war 72 días, nato-us-tensions 84, world-cup-2026 137, iran-conflict 27. [verified]
4. **Las fuentes son más débiles de lo que dicen los tiers y el validador no lo ve.** 30 d: 120 de 523 eventos (23%) solo con fuentes tier 4 (sobre todo "Google News (aggregated)"). En todos los datos, 1,067 fuentes tier 1–2 son agregadores (263 se llaman literalmente "Google News"); 982 URLs son redirects de `news.google.com`; 4,758 eventos (22%) sin URL. `check-source-tiers.ts` reporta 8 hallazgos porque **nunca lee `data/events/` ni eventos anidados en eras**. [verified]
5. **35% de thumbnails rotos:** 3,690 de 10,581 apuntan a la página del artículo, no a una imagen. [verified]
6. **Scout + Prune no cierran el ciclo.** Ningún tracker archivado jamás (134/134 activos); Prune nunca abrió un issue; ningún tracker creado desde el 7 nov. [verified]
7. **Español y portugués muertos:** los 57 trackers en cada uno ~234 días detrás del inglés. [verified]
8. **Archivos de triage públicos crecen sin límite:** ~2 MB/semana, 27 MB acumulados. [verified]

## 1. Frescura
- 134 activos (89 live, 45 históricos), 0 archivados, 0 draft. (CLAUDE.md dice 125.)
- Cadencia en `ai.updateIntervalDays`: 1 d ×41, 3 ×17, 7 ×33, 30 ×24, 90 ×5, 180 ×8, 2 ×3, 14 ×3. 126 trackers con escalera `updatePolicy`; intervalo efectivo ≥ 30 d para 76.
- **Atrasados vs intervalo efectivo: 0** — engañoso: hourly-scan también actualiza `update-log.lastRun` y `meta.lastUpdated`, y la escalera estira trackers quietos a 30–180 d. (Por eso el Data Freshness Alarm siempre sale verde.)

| Grupo | n | sin evento 7 d | 14 d | 30 d | sin particiones |
|---|---|---|---|---|---|
| Live | 89 | 69 | 54 | 35 | 12 |
| Conflicto + seguridad | 37 | 26 | 20 | 16 | 2 |
| Todos | 134 | 110 | 94 | 61 | 14 |

Live sin evento 47–85 d: brics 85, bad-bunny 71, ai-for-good 70, digital-inclusion 69, climate-solutions/fusion-energy/kenya-genz-protests/ocean-cleanup 68, reforestation 66, syria 61, russia-biolab-incident-2026 58, artemis-2 54, mencho-cjng 54, india-youth-uprising 51, ethiopia-conflict 50, sahel-insurgency 49, india-pakistan-conflict 47.

1,377 eventos de timeline fechados solo "2026" (indatables): indonesia-flores-earthquake 107, colombia-earthquake-2026 95, philippines-disasters-2026 87…

Diarios/3-días con muchos runs quietos y sin `updatePolicy`: russia-biolab-incident-2026 (70, historia terminó 10 oct), pakistan-kp-emergency-2026 (34), paraguay-pena-impeachment (17), horn-of-africa-drought (12, 3 d), pope-leo-health-crisis (11), quebec-independence (10).

## 2. Volumen
- 1,479 eventos en 60 d en 96 trackers (38 sin ninguno); ~24/día.
- Por semana desde 8 oct: 349, 218, 187, 141, 184, 151, 107, 96, (46 parcial).
- Top 60 d: ukraine-war 169, yemen-conflict 142, israel-palestine 86, iran-conflict 85, trump-presidencies 70, hormuz-food-security-crisis 63, gaza-war 52, ukraine 49, france 41, ebola-outbreak 37. Top 5 = 37%, top 10 = 54%.
- Mix de commits: 931 hourly vs 64 nightly. El nightly toca 11–33 trackers por run pero agrega 0–10 archivos de eventos nuevos. Sin commit nightly de datos 23 nov, 30 nov, 5 dic.
- Duplicación entre trackers baja (sibling brief funciona).

## 3. Calidad
- `validate-tracker-data.ts`: 9,875 archivos válidos. `check-source-tiers.ts`: 8 hallazgos. Fechas futuras: 0 de 21,349.
- IDs duplicados: 3. Casi-duplicados (±2 d, similitud ≥ 0.6, 60 d): 37 pares; confirmados: Peña 7 y 8 nov; Ébola 4,100 muertes 8 y 10 oct; Araghchi "plan de dos días" 30 nov repetido el 6 dic desde tier 4 y marcado breaking; F-16 en Hormuz ×3 en 2 días.
- Muestra de 30 eventos: 8 solo con tier 4 "Google News"; 1 "Haaretz (via Google News)" tier 2 con URL redirect; 8 con media.
- 15 media Nov–Dic: 5 imagen real, 5 HTML, 4 × 403, 1 × 404 (CDN de Telegram expirado).
- Verificación web de 5 afirmaciones: 3 confirmadas (Bolton 6 meses; F-16 cerca de Hormuz; Ébola RDC > 6,000). **"Trump warns of 300% tariffs" fechado 5 dic → fue el 5 nov** (noticia vieja registrada como nueva, de agregador tier 4). **"Strike kills Hamas military wing chief Nafez Sabih" → no corroborado**; el rango parece inflado.

## 4. Relevancia
Historias grandes sin tracker [verified triage log + web]:
- **Susto de cifrado por IA + crash cripto (2–5 dic):** aviso NSA, divulgaciones de Anthropic/OpenAI, Bitcoin en mínimo de 2 años. Candidatos con score 0.00–0.32 → descartados.
- **España:** Sánchez perdió la elección y dimitió como líder del partido (29–30 nov).
- **Filipinas:** juicio de Duterte en la CPI e impeachment de Sara Duterte.
- **Nvidia:** testimonio de Huang en el Congreso + desvío de chips.
- **Economía EE. UU.:** posible alza de la Fed, empleo de noviembre −6k.
- **Francia:** recesión (el tracker france es histórico).

Defectos del light scan:
- Los mismos posts de BNONews ("US captured Maduro", "airstrikes on Venezuela") re-triados el 21, 26, 30 nov y 4 dic → **dedupe de Telegram falla**.
- Esos posts se asignaron a `venezuela-earthquake-2026` y `sheinbaum-presidency` por un solo token en vez de `venezuela`.
- **0 decisiones `new_tracker` y 0 entradas del heavy scan** en 34,733 entradas del triage log → la página de auditoría solo muestra el light scan.

Scout: corre semanal, siempre verde. 56 issues abiertos; 9 se volvieron trackers, ninguno desde 15 oct; 25 cerrados "not planned"; 20 abiertos (más viejos #317, #318 del 11 oct).
Prune: 0 issues "Archive candidate" jamás. Salta trackers sin `updatePolicy` (los 6 más quietos) y su umbral (largo de escalera + 4) nunca se alcanza (`tracker-lifecycle.yml` L363-381).

## 5. Traducciones (`check-translation-freshness.ts`)

| Locale | Trackers | > 7 d atrás | Lag mediano | Peor |
|---|---|---|---|---|
| es | 57 | 57 | 234 d | 251 d |
| pt | 57 | 57 | 234 d | 251 d |
| fr | 134 | 23 | 0 d | 60 d |

Solo se traducen `meta`, `kpis`, `digests` (no eventos ni timelines). 77 trackers sin es/pt. `gaza-war/data-es/meta.json` heroHeadline en inglés (abril). **Ironía: el español —el idioma del dueño y el ángulo LatAm— es el más abandonado.**

## 6. Peso del repo

| Ruta | Tamaño | Crecimiento |
|---|---|---|
| `trackers/` | 84 MB (eventos 27.5, timelines 10.1) | ~0.4 MB/mes |
| `public/_hourly` | 29 MB | ~1.2–2.3 MB/semana, sin límite |
| `public/_metrics` | 7.8 MB | estable (retención 90 d) |
| `public/_social` | 2.1 MB | |

15 archivos semanales `triage-log-2026-W34…W48.json` (1.2–2.3 MB c/u) + `triage-log.json` (1.1 MB) commiteados y servidos; 16 archivos > 1 MB. `state.json` (470 KB) servido. `search-index.json` (4.2 MB) gitignored pero servido.

## Action items propuestos
1. **Archivar:** russia-biolab-incident-2026, pakistan-kp-emergency-2026, venezuela-earthquake-2026, indonesia-flores-earthquake, nepal-china-flash-floods, canada-wildfires-2026, georgia-crisis, shield-of-the-americas, bolivia-crisis-2026, kenya-genz-protests, brics. Fusionar o ralentizar los 6 trackers de "progreso" científico.
2. **Arreglar Prune** (`tracker-lifecycle.yml`): incluir trackers sin `updatePolicy`, umbral ~10 runs quietos o "sin evento en 45 d"; `updatePolicy` obligatorio en trackers que crea hourly-scan.
3. **Crear trackers:** ai-crypto-encryption-shock, spain-political-crisis-2026, Duterte CPI/impeachment (#396), nvidia/AI-chip (#397/#349). Triar los 20 issues abiertos de Scout.
4. **Extender `check-source-tiers.ts`:** recorrer `data/events/*.json` y `events[].sources[]` de timeline; marcar `news.google.com` y "Google News"/Yahoo en tier ≤ 2; `--strict` en eventos nuevos.
5. **Thumbnails:** regla de validador + fix en `backfill-media.ts` que rechace thumbnail == URL fuente o no `image/*`.
6. **KPIs:** el prompt nightly (`update-data.yml` ~L279/293) debe exigir re-verificar KPIs; alertar si un KPI live tiene > 30 d (`check-data-freshness.ts`).
7. **No más updates huecos:** no escribir digest ni subir `lastUpdated` si solo cambió `meta`; dateline/dayCount derivados.
8. **Hourly scan:** dedupe por URL contra eventos recientes antes de promover; arreglar dedupe de re-polling de Telegram en el light scan.
9. **Eventos indatables:** exigir fecha completa en `year` de timeline para trackers live.
10. **Traducciones:** reactivar es/pt en `translate-data.yml` o retirar esos locales.
11. **Archivos de triage:** podar semanales > 8 semanas o sacarlos de `public/`.
12. **CLAUDE.md:** 125 → 134 trackers.
