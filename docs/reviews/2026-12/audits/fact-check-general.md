# Auditoría — fact-check de eventos, trackers no conflictivos (2026-12-07)

Read-only. Muestra B (la mitad complementaria de la muestra A, que cubre conflicto/seguridad/desastres/derechos humanos).
Cada afirmación marcada [verified] (fuente consultada) o [inferred].

## Método

- **Población:** todos los eventos de `trackers/*/data/events/*.json` con partición entre 2026-10-08 y 2026-12-07 (inclusive), de trackers cuyo `tracker.json` tiene `domain` ∉ {conflict, security, disaster, human-rights}. **680 eventos** (governance 493, economy 97, science 34, history 24, culture 18, space 14). [verified]
- **Muestra:** orden `(slug, fecha de partición, id)`, `random.Random(20261207).sample(lista, 50)`. Resultado: governance 34, economy 7, science 4, history 3, space 1, culture 1. Script y muestra en el scratchpad (`sample.py`, `sample.json`). [verified]
- **Verificación:** descarga directa de cada URL citada (título, fecha `article:published_time`, texto) + búsqueda web para las URLs con muro de pago, bloqueo anti-bot o redirección de Google News. Tolerancia de fecha ±1 día respecto al hecho (no a la publicación).
- **Pipeline de origen:** el clon es shallow (57 commits), así que se usó `gh api repos/ArtemioPadilla/watchboard/commits?path=<partición>` y se buscó el primer commit cuyo contenido ya contenía el `id` del evento. `chore(hourly): …` → hourly; `chore(data): nightly AI update …` → nightly. [verified]
- **Limitaciones:** las URLs `news.google.com/rss/articles/…` no se pudieron resolver al artículo original (la decodificación automática fue bloqueada por el entorno); esos eventos se verificaron por búsqueda del titular. Le Monde (402), SCMP, Washington Times, Invezz, Border Report, Mexico News Daily, France 24, The Guardian y Pronto bloquean `curl`; se verificaron por búsqueda o WebFetch. "Correcto" no excluye glosas editoriales menores, anotadas en la nota.

Veredictos: Correcto / Fecha errónea / Cifra errónea / Exagerado / No corroborado / Falso / Fuente mal etiquetada / Duplicado. Un evento con varios problemas lleva el más grave como veredicto principal y los demás en la nota. "Error" = cualquier veredicto distinto de Correcto.

## Resultado principal

| Métrica | k/n | Tasa | IC 95 % (Wilson) |
|---|---|---|---|
| Eventos con algún problema | 11/50 | 22 % | 12.8–35.2 % |
| Errores de contenido (excluye solo-etiqueta) | 9/50 | 18 % | 9.8–30.8 % |
| Eventos con una fuente mal etiquetada (como veredicto o etiqueta secundaria) | 5/50 | 10 % | 4.3–21.4 % |
| Eventos falsos o que no ocurrieron | 0/50 | 0 % | 0–7.1 % |

Ningún evento de la muestra es inventado: los 50 hechos de fondo existen. Los errores son de **fecha, cifra, marco y atribución**, no de invención. [verified]

Distribución de veredictos: Correcto 39 · Exagerado 3 · Fecha errónea 3 · Cifra errónea 2 · Fuente mal etiquetada 2 · Falso (atribución) 1 · Duplicado 0 como principal (1 como secundario, #29) · No corroborado 0.

## Tabla por evento

Pipeline: H = hourly, N = nightly. Tier = el mejor tier declarado entre sus fuentes. Relevancia: A alta / M media / B baja (relleno).

| # | slug | fecha | título corto | veredicto | evidencia | pipe | tier | rel. | nota |
|---|---|---|---|---|---|---|---|---|---|
| 1 | global-recession-risk | 10-09 | China explora usar brecha de rendimientos para el yuan | **Exagerado** | [The Star (reproduce SCMP)](https://www.thestar.com.my/aseanplus/aseanplus-news/2026/10/10/can-china-use-its-widening-us-yield-gap-to-boost-the-yuans-global-role) | H | 2 | B | Es una columna de análisis ("Can China use…?"); el evento la presenta como política de Pekín ("Beijing sees an opportunity"). El artículo habla del yuan como moneda de *financiación* barata, no como "portfolio diversifier". |
| 2 | crispr-gene-therapy | 11-09 | CRISPR Tx reporta resultados de CTX310 | Correcto | [Nota de prensa CRISPR Tx](https://ir.crisprtx.com/news-releases/news-release-details/crispr-therapeutics-presents-phase-1b-data-ctx310r-demonstrating) | H | 3 (Google News) | M | Hecho y fecha correctos (AHA 2026, 9 nov). El evento dice "sin cifras disponibles" cuando la nota primaria (tier 1) da −65 % ANGPTL3 / −63 % TG; se citó el agregador en vez de la fuente primaria. |
| 3 | france | 10-31 | Interior cuenta 320 000 manifestantes | Correcto | [interieur.gouv.fr](https://www.interieur.gouv.fr/actualites/communiques-de-presse/bilan-de-journee-de-mobilisation-du-31-octobre-2026-et-de-soiree-dhalloween) | H | 2 | A | Cifra oficial confirmada. |
| 4 | france | 10-27 | Diputado RN Beaurain investigado por malversación | Correcto | [AFP vía DH](https://www.dhnet.be/dernieres-depeches/2026/10/27/france-un-depute-rn-vise-par-une-enquete-pour-detournement-de-fonds-publics-HSFXGGZHBRAU7ATANS3X6DS3GI/) | H | 2 | M | Enquête préliminaire, parquet de Laon. |
| 5 | usmca-trade-rupture | 11-16 | Carney: Canadá podría recurrir a automotrices chinas | Correcto | [The Hindu (AP)](https://www.thehindu.com/news/international/carney-says-canada-could-turn-to-chinese-automakers-if-trump-trade-talks-fail/article71706703.ece) | H | 2 | A | |
| 6 | north-korea | 11-26 | Kim promete más armas nucleares | Correcto | [Euronews/AP](https://www.euronews.com/2026/11/26/north-koreas-kim-vows-to-build-more-nuclear-weapons-after-ignoring-trumps-overture) | H | 3 (Google News) | A | Correcto; agregador como única fuente. |
| 7 | north-korea | 10-22 | Kim Yo Jong: altavoces listos en días | Correcto | [Japan Times (Reuters)](https://www.japantimes.co.jp/news/2026/10/22/asia-pacific/north-korea-kim-yo-jong/) | H | 2 | A | |
| 8 | nigeria | 10-14 | Se inaugura el consejo de campaña de Tinubu | Correcto* | [Premium Times](https://www.premiumtimesng.com/news/headlines/917137-2027-tinubu-inaugurates-campaign-council-says-governance-wont-take-back-seat.html) | N | 2 | A | Hecho y fecha correctos. Pero las dos fuentes citadas son **anuncios previos del 9 oct** que no documentan la inauguración; la sala fue el Conference Centre, no el Banquet Hall anunciado; "Uzodimma secretario" no se pudo verificar. |
| 9 | china | 11-01 | Taiwán: China acosa al tráfico marítimo en la costa este | Correcto | [Japan Times (Reuters)](https://www.japantimes.co.jp/news/2026/11/01/asia-pacific/taiwan-china-harassing-shipping/) | H | 2 | M | Tracker `china` es de dominio history. |
| 10 | brazil | 10-09 | Datafolha DF: Flávio 49 %, Lula 43 % | Correcto | [g1](https://g1.globo.com/df/distrito-federal/eleicoes/2026/noticia/2026/10/09/datafolha-df-presidente-segundo-turno-8-outubro.ghtml) | H | 2 | M | Cifras exactas. "Más ajustado que las encuestas nacionales" es glosa no respaldada por la fuente. |
| 11 | china | 10-22 | Xi advierte de una "nueva Larga Marcha" | Correcto | [SCMP](https://www.scmp.com/news/china/politics/article/3371796/ahead-communist-party-plenum-xi-jinping-warns-china-faces-new-long-march) | H | 2 | A | Discurso del jueves 22 oct. |
| 12 | ukraine | 11-07 | "Misiles rusos y 149 drones impactan Ucrania" | **Cifra errónea** | [Ukrinform](https://www.ukrinform.net/rubric-ato/4182349-air-defense-downs-four-missiles-149-drones-used-by-russia-to-attack-ukraine-overnight.html) | N | 2 | A | El título invierte el dato: 149 drones fueron **derribados** de 172 lanzados (impactos en 24 puntos). El detalle sí lo dice bien; el título, que es lo que se muestra en tarjetas, no. |
| 13 | ukraine | 10-14 | Zelensky en Reino Unido por inteligencia compartida | **Fuente mal etiquetada** | [The National](https://www.thenationalnews.com/news/uk/2026/10/14/zelenskyy-in-london-as-burnham-promises-delicate-trump-diplomacy/) | H | 2 (Google News) | A | Hecho correcto (reunión con Burnham, 14 oct). "Google News" etiquetado tier 2. |
| 14 | north-korea | 10-30 | Binance intenta recuperar 6 300 M$ robados | Correcto | [BBC](https://www.bbc.co.uk/news/articles/cwe8lp7zy07zo) | H | 2 | A | |
| 15 | united-states | 11-13 | FAA ordena ground stop nacional | Correcto | [Al Jazeera](https://www.aljazeera.com/news/liveblog/2026/11/13/groundling-live) | H | 2 | M | |
| 16 | france | 11-04 | Ciberataque a frigoríficos del EFS | **Fecha errónea** | [Le Quotidien du Médecin](https://www.lequotidiendumedecin.fr/sante-societe/des-chambres-froides-de-letablissement-francais-du-sang-victimes-dune-cyberattaque-dun-prestataire) | H | 2 | M | El ataque fue la noche del 1–2 nov y el EFS lo confirmó el 3; el evento se fecha el 4 (día del artículo de Le Monde). |
| 17 | trump-presidencies | 11-06 | Trump evalúa orden para calificar ONG de terroristas | Correcto | [Yahoo/The Hill](https://www.yahoo.com/news/politics/articles/trump-weighs-order-label-nonprofits-220441794.html) | H | 4 (Google News) | A | Informe del WSJ; tier 4 coherente con la cautela del texto. |
| 18 | united-states | 10-30 | Tribunal de apelaciones rechaza de nuevo a Trump sobre votos de California | Correcto | [Al Jazeera](https://www.aljazeera.com/news/2026/10/30/us-appeals-court-again-rejects-trump-bid-to-set-aside-california-ballots) | H | 2 | A | |
| 19 | hormuz-food-security-crisis | 12-03 | Irán dice que más petroleros chocaron con minas | Correcto | [Intellinews](https://www.intellinews.com/irans-army-says-another-tanker-hit-mine-east-of-strait-of-hormuz/) | H | 3 (Google News) | M | Afirmación iraní del 3 dic, correctamente marcada como no verificada. Es la 5.ª afirmación casi idéntica en 7 días en el tracker. |
| 20 | artemis-2 | 10-08 | Video de reentrada y amerizaje desde dentro de Orion | **Fecha errónea** | [Wikimedia Commons (GOPR1149, 10 abr)](https://commons.wikimedia.org/wiki/File:Orion_Camera_View_of_Artemis_II_During_Re-Entry_(GOPR1149).webm) | H | 3 (Google News) | B | Grabación del 10 abr 2026, publicada por NASA/CSA en abril–mayo. El evento la presenta como hito del 8 oct ("unprecedented"); es un refrito de un sitio de videos. |
| 21 | hormuz-food-security-crisis | 10-22 | Trump rechaza afirmaciones iraníes; Brent supera 113 $ | Correcto | [CBS News](https://www.cbsnews.com/live-updates/iran-war-trump-us-ceasefire-talks-ongoing/) | N | 2 | A | 4 buques atacados + 3 minas, Brent ~113 $ el jueves 22. |
| 22 | russia | 10-10 | Putin "comprende" propuestas de desescalada de Trump | **Exagerado** | [The Star (Reuters)](https://www.thestar.com.my/news/world/2026/10/10/kremlin-says-putin-in-phone-call-with-trump-downplays-immediate-ukraine-talks-resumption) | H | 3 (Google News) | A | La frase del Kremlin es real, pero "marca un giro respecto a que las conversaciones eran improbables" contradice la misma llamada: Ushakov rebajó una reanudación inmediata de conversaciones. |
| 23 | russian-fuel-crisis | 10-10 | Rusia levanta parcialmente la prohibición de exportar diésel | Correcto | [Kyiv Independent](https://kyivindependent.com/russia-partially-lifts-ban-on-diesel-exports-after-trump-putin-deal/) | N | 2 | A | 500 000 t, efecto inmediato. |
| 24 | france | 10-13 | "Acto V" del movimiento estudiantil | **Exagerado** | [DH/AFP "nette décélération"](https://www.dhnet.be/dernieres-depeches/2026/10/09/avant-lacte-v-lincertitude-plane-sur-la-suite-du-mouvement-lyceen-IEHROHGPCJATJPZOWI3U3BNYXM/) | H | 1 (Le Monde) | A | El Acto V existió, pero "escalada significativa" va contra la cobertura (desaceleración, último día antes de vacaciones). Además Le Monde etiquetado **tier 1** (es tier 2). |
| 25 | hormuz-food-security-crisis | 11-06 | "Brent vuelve a superar 100 $" | **Cifra errónea** | [Invezz: "Brent nears $100"](https://invezz.com/news/2026/11/06/oil-prices-today-brent-weekly-slump/) | N | 3 | A | La fuente citada dice "nears $100" (~99,4 $); cierre del 5 nov 98,29 $. Título y detalle afirman que cruzó 100 $. Los "dos petroleros y un remolcador" son la afirmación del 5 nov, no del 6. Segunda fuente (houseofsaud.com, blog anónimo) etiquetada tier 3. |
| 26 | hormuz-food-security-crisis | 10-28 | Erdoğan a Trump: Turquía hace gestiones sobre Ormuz y Yemen | Correcto | [Middle East Eye](https://www.middleeasteye.net/live-blog/live-blog-update/erdogan-tells-trump-turkey-making-diplomatic-efforts-strait-hormuz-yemen) | H | 2 | M | |
| 27 | hungary-transition | 11-04 | Hungría abre base de datos de informantes comunistas | Correcto | [Telex](https://telex.hu/english/2026/11/04/hungary-opens-database-of-communist-era-informer-files) | N | 2 | A | 55–60 mil nombres, más archivos el 25 feb. Bien sintetizado de dos fuentes. |
| 28 | pope-leo-health-crisis | 10-14 | "Fuentes vaticanas: la recuperación podría tardar más" | **Falso (atribución)** | [ABC7 (AP)](https://abc7.com/story/pope-leo-slept-lung-cancer-recovery-continues-vatican-says/19940223/) | H | 2 (Google News) | A | El "más de lo esperado" lo dijo la presidenta de Perú en TV (titular de NBC); el Vaticano decía que la recuperación iba "según lo previsto". Atribuir lo contrario al Vaticano es falso. "Google News" etiquetado tier 2. |
| 29 | ukraine | 10-16 | Rusia dice haber atacado un puente de Kyiv y dos buques | **Fecha errónea** (+ Duplicado) | [The Hindu (Reuters)](https://www.thehindu.com/news/international/russia-says-it-hit-kyiv-bridge-two-vessels-in-black-sea/article71544840.ece) | H | 2 | B | Hecho del **4 oct**; artículo publicado el 5 y *actualizado* el 16. El hourly usó la fecha de actualización del RSS. El mismo ataque ya existe como `kyiv-northern-bridge-strike-oct-3-2026`. |
| 30 | united-states | 11-18 | Gobierno pide al Supremo intervenir sobre TPS venezolano | Correcto | [SCOTUSblog](https://scotusblog.com/2026/11/trump-administration-asks-supreme-court-to-block-lower-court-ruling-keeping-protected-status-in-/) | H | 2 | M | |
| 31 | ukraine | 11-12 | Witkoff y Kushner ven a Putin y luego a Zelensky en Dublín | Correcto | [Kyiv Independent](https://kyivindependent.com/zelensky-meets-with-trumps-envoys-in-dublin-after-their-summit-with-putin/) | N | 2 | A | La URL de Moscow Times redirige a otro artículo (13 nov). |
| 32 | sheinbaum-presidency | 11-18 | Sheinbaum se reúne con Trump en Shenzhen | Correcto | [Mexico News Daily](https://mexiconewsdaily.com/politics/sheinbaum-leaves-china-apec-bilateral-meetings/) | N | 2 | A | "Very far along" confirmado; los nombres Velasco/Ebrard no aparecen en la fuente (solo los cargos). |
| 33 | venezuela | 10-09 | Machado exige levantar su inhabilitación | Correcto | [NTN24](https://www.ntn24.com/noticias-actualidad/vente-venezuela-pide-levantar-de-inmediato-inhabilitacion-contra-maria-corina-machado-tras-denuncia-de-exmagistrada-del-tsj-657078) | H | 2 | A | |
| 34 | south-korea | 11-16 | Lee en la cumbre Corea-ASEAN de Manila | Correcto | [Korea Herald](https://www.koreaherald.com/article/10938948) | N | 2 | M | |
| 35 | indonesia | 12-03 | Grupo de DD. HH. pide moderación tras disturbios en Papúa | Correcto | [Malay Mail](https://www.malaymail.com/news/world/2026/12/03/indonesia-rights-body-calls-for-calm-after-riots-linked-to-papua-independence-leave-11-dead/245799) | H | 2 | A | Escueto (omite los 11 muertos que ya daba la fuente). |
| 36 | quebec-independence | 11-27 | El Supremo de Canadá avala en gran parte la Ley 21 | Correcto | [CBC](https://www.cbc.ca/news/politics/supreme-court-decison-bill-21-9.7437512) | H | 2 | A | La cita de St-Pierre Plamondon no figura en BBC ni CBC (las fuentes citadas); el sentido coincide con [Noovo](https://www.noovo.info/videos/2026/11/27/loi-21-une-victoire-pour-la-laicite-mais-un-recul-de-la-clause-derogatoire-selon-st-pierre-plamondon/). |
| 37 | france | 10-13 | Oxfam demanda al Estado por desigualdad fiscal | **Fuente mal etiquetada** | [Le Club des Juristes](https://www.leclubdesjuristes.com/en-bref/oxfam-france-recours-gracieux-contre-letat-pour-inegalite-devant-limpot-17801/) | H | 1 (Le Monde) | M | Le Monde como tier 1. Además: es un *recurso gracioso* previo (12 oct), no una demanda; "inconstitucionalmente" es glosa. |
| 38 | united-states | 11-04 | Midterms: demócratas ganan la Cámara, Carolinas del Norte y del Sur | Correcto | [WSB-TV/Cox](https://www.wsbtv.com/news/trending/election-2026-democrats-capture-both-houses-congress/5ILOWTVABVDPZFYP7VBBCX4EWE/) | H | 2 | A | |
| 39 | israel | 11-22 | Likud y Yashar terminan conversaciones sin acuerdo | Correcto | [Al Jazeera](https://www.aljazeera.com/news/2026/11/22/netanyahus-likud-eisenkots-yashar-end-coalition-talks-without-deal) | H | 2 | A | |
| 40 | united-kingdom | 11-05 | BoE sube tipos a 4 % (8–1) | Correcto | [Bank of England](https://www.bankofengland.co.uk/monetary-policy-report/2026/November-2026) | N | 1 | A | Todas las cifras exactas (3,5 % sep, 2,6 % jun, ~5 % 2T-2027). |
| 41 | mrna-revolution | 10-09 | Everest Medicines ficha dos científicos de vacunas ARNm | Correcto | [Contract Pharma](https://www.contractpharma.com/breaking-news/everest-medicines-appoints-two-to-strengthen-global-mrna-rd-capabilities/) | H | 3 (Google News) | B | Nota de prensa corporativa; relleno para un tracker de "revolución ARNm". |
| 42 | venezuela | 10-25 | Machado regresa a Venezuela | Correcto | [Al Jazeera](https://www.aljazeera.com/news/2026/10/25/venezuelas-opposition-leader-maria-corina-machado-returns-from-exile) | H | 2 | A | |
| 43 | india-youth-uprising | 10-10 | Kejriwal detenido en Delhi | Correcto | [Times of India](https://timesofindia.indiatimes.com/india/youth-has-awakened-kejriwal-shares-video-message-following-detention-during-delhi-protests/articleshow/134851863.cms) | H | 2 | A | "Primera detención de un líder nacional" es glosa no sostenida (Sanjay Singh y Sisodia también fueron detenidos). |
| 44 | vera-rubin-lsst | 11-15 | LSSTCam apagada por pérdida de refrigeración | Correcto | [Foro Rubin](https://www.rubin.community/t/rubin-status-november-17-2026/12959) | N | 1 | A | Fuente oficial, tier 1 correcto. Añadido 12 días después. |
| 45 | bts | 10-21 | Debut de BTS en Argentina (La Plata) | Correcto | [La Nación](https://www.lanacion.com.ar/espectaculos/musica/fenomeno-k-pop-asi-es-el-furor-por-bts-en-su-primer-show-en-la-argentina-nid21102026/) | N | 2 | A | 23 canciones, 250,6 M streams, puesto 14→8: exacto. |
| 46 | vera-rubin-lsst | 11-30 | Vista previa del catálogo PPDB | Correcto | [Foro Rubin](https://www.rubin.community/t/2026-11-30-rsp-data-lsst-cloud-ppdb-preview-now-live/13022) | N | 1 | M | |
| 47 | united-states | 10-29 | PIB +3,4 %, inflación 3,6 % | Correcto | [BEA](https://www.bea.gov/news/2026/gdp-advance-estimate-3rd-quarter-2026/) | H | 2 | A | 3,4 % confirmado (BEA). El 3,6 % viene del titular de Le Monde; no se halló cifra independiente (PCE subyacente oct = 3,3 %). |
| 48 | colombia | 10-10 | De la Espriella ordena investigar vuelos de la FAC | Correcto | [Infobae](https://www.infobae.com/colombia/2026/10/10/de-la-espriella-ordeno-investigar-denuncias-en-la-fuerza-aerea-tras-revelaciones-de-eva-ferrer-sobre-presuntos-vuelos-con-droga-a-venezuela/) | N | 2 | A | |
| 49 | ukraine | 11-25 | Ucrania busca 115 000 M€ para 2027 | Correcto | [Censor.net](https://censor.net/en/news/4035364/ukraine-will-need-at-least-115-billion-euros-by-2027-to-survive-zelenskyy) | H | 2 | A | Cifra repetida por Zelensky entre el 19 y el 25 nov. |
| 50 | egypt | 10-27 | Egipto ordena el cierre de Mada Masr | Correcto | [Al Jazeera](https://www.aljazeera.com/news/2026/10/27/egypt-orders-closure-of-leading-independent-news-site-mada-masr) | H | 2 | A | Fue un tribunal; además multa de 3 M EGP a Lina Attalah, omitida. |

## Desglose

### Por pipeline

| Pipeline | n | errores | tasa | IC 95 % |
|---|---|---|---|---|
| hourly | 36 | 9 | 25 % | 13.8–41.1 % |
| nightly | 14 | 2 | 14 % | 4.0–39.9 % |

Los intervalos se solapan: con n = 50 la diferencia no es significativa. Pero el *tipo* de error sí difiere [verified]:

- **Hourly** (9 errores): fecha tomada de la publicación/actualización del RSS (#16, #20, #29), marco o titular inflado a partir de un único titular (#1, #22, #24), atribución equivocada (#28) y etiquetas de tier (#13, #24, #28, #37). El 100 % de los eventos hourly tiene fecha "Mon DD, YYYY", el 89 % (32/36) una sola fuente.
- **Nightly** (2 errores): cifras mal leídas (#12, #25). A cambio, cita 2 fuentes en 9/14 eventos y escribe detalles más ricos y precisos (#27, #40, #45). Pero **11/14 eventos nightly tienen `year: "2026"`** (sin día ni mes), así que la fecha solo vive en el nombre de la partición; y llegan tarde: latencia mediana de 4 días entre el hecho y el commit (máx. 12, #40 y #44). [verified]

### Por tier declarado (mejor fuente del evento)

| Tier | n | errores | tasa | IC 95 % |
|---|---|---|---|---|
| 1 | 5 | 2 | 40 % | 11.8–76.9 % |
| 2 | 37 | 6 | 16 % | 7.7–31.1 % |
| 3 | 7 | 3 | 43 % | 15.8–75.0 % |
| 4 | 1 | 0 | 0 % | 0–79.3 % |

| Tipo de fuente | n | errores | tasa | IC 95 % |
|---|---|---|---|---|
| Google News como única fuente | 9 | 4 | 44 % | 18.9–73.3 % |
| Resto | 41 | 7 | 17 % | 8.5–31.3 % |

- Los dos errores de tier 1 son el propio problema de etiqueta: **Le Monde marcado tier 1** (#24, #37). Los tres tier 1 legítimos (BoE, foro de Rubin ×2) son correctos y precisos.
- Los 9 eventos con Google News como única fuente son todos hourly; 2 están etiquetados **tier 2** (#13, #28), 6 tier 3 y 1 tier 4. Ninguno nombra el medio original, así que el tier no describe nada verificable. En #2 existía una nota de prensa primaria (tier 1) que el pipeline no usó.
- `houseofsaud.com` (#25), un sitio sin autoría identificable, figura como tier 3 ("institucional").

### Relevancia

34 A · 12 M · 4 B. Relleno (B): #1 (columna de opinión en un tracker de recesión), #20 (video de abril presentado como novedad), #29 (duplicado), #41 (fichaje corporativo), y en el límite #19 (quinta afirmación iraní casi idéntica en una semana). Los cinco son hourly. [verified]

## Patrones recurrentes

1. **Fecha = fecha del feed, no del hecho** (hourly). #29 lleva 12 días de desfase porque The Hindu *actualizó* un artículo del 5 oct; #20 recicla un video de abril; #16 usa la fecha del artículo de Le Monde, no la del ataque. #29 además duplica un evento existente del 3 oct que el dedupe ±2 días no podía ver por el desfase.
2. **El titular manda sobre el texto.** Cuando la fuente es un solo titular (Google News, live blogs), el modelo añade marco interpretativo ("marca un giro", "escalada significativa", "Beijing ve una oportunidad") que la fuente no sostiene o contradice (#1, #22, #24). Cuando el evento proviene de una frase entrecomillada en un titular, la atribución puede invertirse (#28).
3. **Cifras invertidas o redondeadas hacia el número redondo.** "149 drones impactan" cuando fueron derribados (#12); "supera 100 $" cuando la fuente dice "se acerca a 100 $" (#25). Ambas en el título, el campo que llega a tarjetas, broadcast y video.
4. **Etiquetas de tier sin regla.** El mismo medio recibe tiers distintos (Le Monde 1 y 2; Google News 2, 3 y 4); el `pole` también varía (The Hindu `international` en #29 y `eastern` en #5). Coincide con el hallazgo de `datos.md`: `check-source-tiers.ts` no recorre `data/events/`.
5. **Fuentes que no respaldan la afirmación.** #8 cita anuncios previos para describir el acto; #36 atribuye una cita que no está en ninguna de sus fuentes; #47 depende de un único titular para el 3,6 %. Ninguno de estos casos es falso, pero el lector no podría comprobarlo con lo citado.
6. **`year: "2026"` en el nightly.** 11 de 14 eventos nightly no llevan día ni mes en el propio evento; la fecha solo vive en el nombre de la partición, que es lo que el loader usa. Cualquier exportación que lea `year` (API, feeds) pierde la fecha.

## Comprobaciones automáticas recomendadas

1. **Desfase publicación↔partición** (barato, alto rendimiento): en el hourly, leer `article:published_time` / `datePublished` de la URL (o `pubDate` del ítem RSS original, no `updated`) y rechazar o marcar el evento si difiere > 2 días de la partición. Habría detectado #29 y #20.
2. **Lista negra de tier para agregadores**: `news.google.com`, `yahoo.com`, `msn.com`, `wikipedia.org`, `ground.news` → tier máx. 4, y exigir `name` = medio original. Extender `check-source-tiers.ts` a `data/events/*.json` y hacerlo bloqueante para tier 1–2. Habría detectado #13 y #28.
3. **Tabla canónica medio→tier/pole** (`src/data/source-registry.json`) que el pipeline aplique por dominio en vez de dejar que el modelo elija: Le Monde = 2, bancos centrales y foros oficiales = 1, blogs sin autoría = 4. Habría detectado #24, #37 y #25.
4. **Verificación numérica contra la fuente**: para cada número del título (porcentajes, $, conteos), comprobar que aparece literalmente en el texto descargado de alguna fuente; si no, bajar el evento a `contested` o marcar `numbersUnverified`. Habría detectado #25 y, con una regla de verbo ("downed"/"hit"), #12.
5. **Cita literal**: si el `detail` contiene texto entre comillas, exigir que aparezca en el texto de alguna fuente citada (#36) y que el sujeto de la atribución coincida (#28: "Vatican" no aparece junto a "longer than expected").
6. **Dedupe semántico ampliado**: comparar contra eventos del mismo tracker en ±14 días (no ±2) cuando el evento hourly describe un hecho pasado ("says it hit", "claimed"), usando las entidades + lugar. Habría detectado #29.
7. **Validación de `year`**: en eventos de partición diaria, exigir `year` con día y mes (o rellenarlo desde la partición en `stamp-provenance.ts`). Afecta a 11/14 eventos nightly de la muestra.
8. **Filtro de relleno en hourly**: descartar ítems cuyo titular sea pregunta o columna ("Can China…?", opinión), notas de prensa de fichajes, y vídeos cuyo contenido es anterior a la fecha del feed; y limitar afirmaciones repetidas de una misma parte (IRGC) a una por N días salvo cambio material.

## Artefactos

Muestra (`sample.json`), procedencia por commit (`provenance.json`) y páginas descargadas en el scratchpad de la sesión (`factcheck-b/`), no versionados.
