# Fact-check de eventos: conflicto, seguridad, desastres y derechos humanos

**Fecha de la auditoría:** 2026-12-07
**Alcance:** eventos de `trackers/*/data/events/*.json` con fecha de partición entre 2026-10-08 y 2026-12-07 (ambas incluidas), de trackers cuyo `tracker.json` tiene `domain` ∈ {`conflict`, `security`, `disaster`, `human-rights`}.
**Población:** 799 eventos en 38 trackers (ukraine-war 169, yemen-conflict 142, israel-palestine 86, iran-conflict 85, gaza-war 52, ebola-outbreak 37, …).
**Muestra:** 50 eventos. Se ordenaron por (slug, fecha de partición, id) y se eligieron con `random.Random(20261207).sample(lista, 50)`. La muestra queda en `/tmp/claude-0/s/997861546968/scratchpad/factcheck-a/sample.json` y el script en `sample.py` (mismo directorio). Un agente hermano puede tomar la mitad complementaria repitiendo el procedimiento.
**Método:** WebSearch y WebFetch sobre las fuentes citadas y búsqueda independiente de cada hecho, comprobando (a) si ocurrió, (b) la fecha (±1 día se acepta), (c) las cifras, (d) la atribución y las citas, y (e) si la fuente citada existe, si dice lo que se le atribuye y si su tier es correcto según la escala de `CLAUDE.md` (1 = oficial/primaria, 2 = medio importante, 3 = institucional, 4 = no verificado). Los agregadores (Google News, Yahoo, Wikipedia, republicadores) nunca deberían ser tier 1-2.
**Pipeline de origen:** el clon local es superficial (57 commits), así que el historial se sacó con `gh api repos/ArtemioPadilla/watchboard/commits?path=…`. Para cada archivo se leyó el contenido en cada commit y se tomó como origen el primer commit en que aparece el `id` del evento. `chore(hourly): update <slug>` corresponde al pipeline horario (light/heavy scan) y `chore(data): nightly AI update` al nightly.

## Leyenda de veredictos

| Código | Veredicto |
|---|---|
| C | Correcto |
| FE | Fecha errónea |
| CE | Cifra errónea |
| EX | Exagerado o rango inflado (incluye una atribución estirada) |
| NC | No corroborado |
| F | Falso |
| FME | Fuente mal etiquetada (el hecho es correcto, pero el tier o la atribución de la fuente no) |
| DUP | Duplicado de otro evento |

Cuando un evento tiene un error de hecho y además una etiqueta de fuente mala, el veredicto principal es el error de hecho. La etiqueta se cuenta por separado (columna «Etiq.»).

## Tabla por evento

| # | Slug | Fecha | Título (corto) | Veredicto | Etiq. | Pipeline | Evidencia | Nota |
|---|---|---|---|---|---|---|---|---|
| 1 | iran-conflict | 10-30 | EE. UU. envía 10 aviones militares a Israel | C | ok | hourly | https://www.middleeasteye.net/live-blog/live-blog-update/report-us-sends-10-military-planes-israel-amid-plans-possible-military | MEE cita a KAN. Eran aviones de carga, en Ovda y Nevatim. |
| 2 | haiti-collapse | 10-18 | Emboscada a la GSF en Croix-des-Bouquets, 4 salvadoreños desaparecidos | C | ok | nightly | https://www.clickondetroit.com/news/world/2026/10/19/gangs-in-haiti-target-foreign-troops-in-biggest-attack-since-new-force-began-operations/ | AP sindicado. Fecha, cifra y helicópteros coinciden. |
| 3 | yemen-conflict | 10-22 | Hutíes: Arabia Saudí atacó un barco con 14 indios | C | ok | hourly | https://thewire.in/world/houthis-say-rescue-underway-for-boat-carrying-14-indians-in-red-sea-claim-saudi-strike | Afirmación de Saree del 22-oct. La embajada india dice que los 14 están a salvo; el evento sí la presenta como no verificada. |
| 4 | iran-conflict | 10-24 | Irán no dejará acercarse a buques de EE. UU.; Trump sopesa ataques | NC | ok | nightly | https://www.aljazeera.com/news/2026/10/24/iran-says-wont-allow-us-warships-to-get-close-as-trump-ponders-new-attacks · https://www.stripes.com/theaters/middle_east/2026-10-25/us-israel-iran-war-escalation-23256944.html | La única fuente citada (AJ) no menciona al WSJ ni al FT, ni amenazas a bases, ni el «no habrá ataque hoy». Esa frase es de Bloomberg y la dijo el domingo 25-oct: el evento mezcla días y fuentes que no cita. |
| 5 | iran-conflict | 10-23 | Trump: EE. UU. podría hacer otra operación contra Irán | FME | GN tier 2 | hourly | https://www.al-monitor.com/originals/2026/10/trump-says-us-may-do-another-military-operation-against-iran | Hecho correcto (mitin en Fort Myers, «another little Epic Fury»). La fuente es una URL de Google News etiquetada «Reuters (via Google News)» con tier 2. |
| 6 | yemen-conflict | 10-08 | Siria niega unirse a la guerra de Yemen y apoya a Arabia Saudí | C | GN tier 3 | hourly | https://www.newarab.com/news/syria-denies-troops-will-be-sent-yemen | Correcto. Etiqueta laxa: un agregador en tier 3 («institucional»). |
| 7 | mecca-defense-pact | 10-13 | Egipto entierra a la azafata muerta en el ataque a Riad | FME | AJ tier 1 | hourly | https://www.aljazeera.com/video/newsfeed/2026/10/13/funeral-for-egyptian-flight-attendant-killed-in-houthi-attack-on-riyadh | Hecho correcto (Azza Ramzy, Flynas). Al Jazeera es tier 2, no 1. |
| 8 | lebanon-war-2026 | 11-21 | Aoun pide a Irán que deje de interferir | C | GN tier 4 | hourly | https://www.anews.com.tr/world/2026/11/21/lebanons-aoun-slams-iranian-influence-demands-israeli-withdrawal | Discurso del Día de la Independencia (21-nov). El tier 4 es honesto. |
| 9 | lebanon-war-2026 | 10-30 | Líbano acusa a 13 por un cargamento de explosivos de Hezbolá | C | GN tier 4 | hourly | https://aljazeera.com/news/2026/10/31/lebanon-charges-13-over-hezbollah-confiscated-explosives | The National lo publica el 30-oct. |
| 10 | gaza-war | 11-12 | 10 palestinos muertos desde el alba tras ataques a dos hospitales | C | ok | hourly | https://www.middleeasteye.net/live-blog/live-blog-update/israel-kills-10-palestinians-gaza-dawn-after-two-hospitals-struck | Nasser y al-Shifa. |
| 11 | ebola-outbreak | 10-26 | Nigeria sigue 53 contactos de ébola | C | GN tier 3 | hourly | https://www.thestar.com.my/news/world/2026/10/26/nigeria-identifies-53-contacts-linked-to-confirmed-ebola-case | NCDC, 25 y 26 de octubre. |
| 12 | gaza-war | 11-11 | Muere el portero y capitán del Gaza Sports Club | C | ok | nightly | https://www.aljazeera.com/sports/2026/11/11/israeli-army-kills-palestinian-footballer-mahmoud-kamal-abdel-malek-in-gaza | La PFA da 1.017 y el MoH 74.645, como dice el evento. El ataque fue probablemente el martes 10-nov (dentro de ±1). |
| 13 | ukraine-war | 11-25 | Mueren dos oficiales navales libios tras el ataque con dron marítimo en Bengasi | C | ok | nightly | https://france24.com/en/europe/20261125-live-two-libyan-soldiers-killed-in-ukrainian-attack-on-russian-vessels-in-benghazi | Cita del LNA y respuesta de Sybiha correctas. |
| 14 | ukraine-war | 11-19 | Colby critica los ataques ucranianos y Alemania lo reprende | FE | GN tier 4 | hourly | https://www.euronews.com/2026/11/17/us-criticises-ukraines-deep-strike-campaign-against-russia | Las declaraciones de Colby y la réplica de Pistorius son del 17-nov (UDCG, Bruselas). El evento está fechado el 19, dos días tarde. |
| 15 | lebanon-war-2026 | 12-05 | El jefe de Hezbolá llama a movilizarse contra el gobierno | C | GN tier 4 | hourly | https://www.aljazeera.com/news/2026/12/5/hezbollah-chief-vows-political-campaign-to-defend-groups | Discurso de Qassem del 5-dic. |
| 16 | world-war-2 | 11-03 | La DPAA identifica al soldado William A. Gervais Jr. | C | ok | nightly | https://turnto10.com/news/local/new-bedford-soldier-killed-in-wwii-identified-massachusetts-november-4-2026 | Anuncio del 3-nov y entierro el 7-dic, como dice el evento. |
| 17 | iran-conflict | 10-28 | Mediadores qataríes presentan a Irán un acuerdo para acabar la guerra | C | GN tier 3 | hourly | https://www.al-monitor.com/originals/2026/10/qatari-mediators-present-iran-new-deal-end-war-official-says | Reuters, 28-oct. |
| 18 | ukraine-war | 11-01 | Rusia sufre pérdidas mensuales récord en octubre | CE | GN tier 2 | hourly | https://mod.gov.ua/en/news/russian-casualties-in-october-2026-54-400-neutralized · https://kyivindependent.com/general-staff-russia-has-lost-1-653-465-troops-in-ukraine-since-feb-24-2022/ | Los 54.400 son correctos. El acumulado de «~2,1 millones» es falso: el Estado Mayor daba ~1,6 M a principios de noviembre (1.618.920 el 13-nov y 1.653.465 el 29-nov). |
| 19 | us-measles-resurgence | 11-17 | La OPS retira formalmente a EE. UU. el estatus de eliminación del sarampión | C | ok | nightly | https://paho.org/en/news/17-11-2026-paho-urges-countries-step-efforts-stop-measles-outbreaks-and-move-towards | EE. UU., México y Bolivia. |
| 20 | israel-palestine | 10-19 | 10 detenidos tras ataques de colonos a una periodista y a diplomáticos | C | ok | hourly | https://www.aljazeera.com/news/2026/10/19/israeli-police-arrest-10-after-settler-attacks-on-journalist-diplomats | Heidi Levine y diplomáticos de Francia, Bélgica y Polonia en Taybeh. |
| 21 | ebola-outbreak | 10-12 | Kenia registra su primera muerte por ébola | DUP | AllAfrica tier 2 | hourly | https://www.nation.africa/kenya/health/kenya-s-first-ebola-patient-dies-at-a-nairobi-hospital--5621184 | Duplica el evento del 06-oct «Kenya Confirms First-Ever Ebola Death». Además la fecha está mal: murió el 5-oct y se anunció el 6, no el 12. AllAfrica republica a RFI y no es tier 2 propio. |
| 22 | yemen-conflict | 10-12 | Arabia Saudí investiga el fallo de su defensa aérea tras 13 muertos en Riad | FME | «Reuters» tier 1 vía GN | hourly | https://www.adn.com/nation-world/2026/10/12/saudis-probe-how-defense-systems-failed-to-stop-deadly-houthi-attack-on-riyadh-airport/ | Hecho correcto. Es una nota de AP, no de Reuters. Tiene tier 1 con una URL de Google News. |
| 23 | iran-conflict | 11-28 | EE. UU. inutiliza un barco que intentaba romper el bloqueo a Irán | C | ok | hourly | https://www.aljazeera.com/video/newsfeed/2026/11/27/us-disables-ship-attempting-to-breach-iran-blockade | Ocurrió el 27-nov y la partición es del 28 (commit a las 00:53 UTC). Dentro de ±1. |
| 24 | somalia-conflict | 11-16 | El ejército dice haber matado a un financiador de al-Shabaab cerca de Hudur | C | ok | nightly | https://www.dawan.africa/news/somali-army-says-it-kills-al-shabaab-leader-in-charge-of-collecting-money-in-bakool | Nombre, lugar y fuente coinciden. |
| 25 | sudan-conflict | 11-24 | Drones de la RSF matan al menos a 19 en Damazin y Roseires | C | ok | nightly | https://aljazeera.com/news/2026/11/25/overnight-rsf-drone-attacks-kill-19-in-sudan | Matiz: el balance de 14 muertos y 15 heridos viene de una fuente médica vía AFP, no de la iniciativa civil citada por Sudan Tribune. |
| 26 | iran-conflict | 10-10 | Trump: Irán «failing badly» mientras se amplía el conflicto en Yemen | C | ok | hourly | https://www.middleeasteye.net/live-blog/live-blog-update/trump-says-iran-failing-badly-conflict-yemen-widens | La frase es de la rueda de prensa del 9-oct (±1). |
| 27 | israel-palestine | 10-11 | Familias sirias piden liberar a detenidos por Israel | FME | AJ tier 1 | hourly | https://www.aljazeera.com/video/newsfeed/2026/10/11/syrian-families-demand-release-of-detainees-held-by-israel | Hecho correcto (Damasco). AJ está en tier 1. El texto añade relleno sin fuente («aftermath of the October 7 conflict»). |
| 28 | iran-conflict | 12-06 | Araghchi: Irán está listo para negociar o para la guerra; plan de dos días para Ormuz | C | GN tier 4 | hourly | https://wanaen.com/araghchi-says-iran-ready-for-talks-or-war-outlines-two-day-plan-to-reopen-strait-of-hormuz/ | Entrevista con Al Arabiya, 6-dic. |
| 29 | israel-palestine | 10-26 | El jefe de DD. HH. de la ONU advierte de «limpieza étnica» en Hebrón | C | ok | hourly | https://www.middleeasteye.net/live-blog/live-blog-update/un-human-rights-chief-warns-ethnic-cleansing-hebron | Türk: «serious concerns of ethnic cleansing»; más de 2.000 desplazados. |
| 30 | october-7-attack | 10-11 | Las FDI matan al comandante de Nukhba ligado al ataque a Kisufim | FME | agregador tier 1 | nightly | https://www.jfeed.com/latest-news/idf-eliminates-hamas-nukhba-commander-involved-in-october-7-kissufim-raid-54323 | La afirmación de las FDI existe (11-oct, ataque «el lunes pasado», ~5-oct). La fuente citada («IDF statement via LibNanews», tier 1) es una entrada de agregador del **19-ago-2026** que cita a Haaretz sobre otro ataque y no nombra a Abu Qala. |
| 31 | ukraine-war | 11-19 | Putin descarta un alto el fuego tras los daños al puente de Crimea | C | Le Monde ok / GN tier 4 | hourly | https://kyivindependent.com/we-will-not-negotiate-putin-addresses-ukraines-strikes-on-crimean-bridge/ | «We will not be negotiating». Se refería a la tregua energética y marítima; el título la generaliza un poco. |
| 32 | yemen-conflict | 10-08 | Hutíes reivindican un misil sobre Riad | C | GN tier 3 | hourly | https://www.thenationalnews.com/travel/2026/10/08/riyadh-airport-flights-delayed-and-cancelled-after-houthi-attacks-on-saudi-arabia/ | Segunda oleada del 8-oct contra King Khalid. |
| 33 | ukraine-war | 11-28 | 9 civiles muertos; Rusia dice haber derribado más de 1.200 drones | C | TOI tier 3 | hourly | https://ny1.com/nyc/all-boroughs/ap-top-news/2026/11/28/at-least-9-reported-killed-across-ukraine-while-russia-downs-near-record-number-of-drones | AP subió luego el balance a 10. Rusia dio 1.246 drones. |
| 34 | ukraine-war | 10-11 | Kiev rechaza la petición de Trump de reemplazar a Zelensky; drones contra un centro de datos | FME | GN tier 2 | hourly | https://www.itv.com/news/2026-10-11/kyivs-drone-attack-targets-russian-data-center-amid-infrastructure-campaign | Hecho correcto (AP: «pushes back»). El evento lo estira a «formally rejected… non-negotiable». |
| 35 | yemen-conflict | 10-09 | La coalición lanza operaciones a gran escala contra los hutíes | FME | «Reuters» tier 2 vía GN | hourly | https://saudigazette.com.sa/article/665264/saudi-arabia/coalition-launches-major-offensive-destroys-136-houthi-military-targets | 136 objetivos, 9-oct. La fuente es una URL de Google News. |
| 36 | ukraine-war | 10-14 | Zelensky: «absolutamente injusto» que los aliados no avisaran del ataque a la central | FME | GN tier 2 | hourly | https://gulfnews.com/world/europe/russian-strike-hits-kyiv-power-plant-zelensky-1.500709571 | CHPP-4 de Darnytsia, noche del 13-oct. Hecho correcto. |
| 37 | israel-palestine | 11-18 | Israel aplaza los contratos de E1 tras las sanciones británicas | C | ok | hourly | https://www.arabnews.pk/middle-east/israeli-attorney-general-pauses-e1-settlement-contract-process-amid-political-transition-3007451 | La fiscal general paralizó el proceso hacia el 17-nov alegando la transición de gobierno. Las sanciones son del 17-nov. Coinciden en el tiempo, pero la causalidad no está probada. |
| 38 | somalia-conflict | 10-27 | Somalia: combates mortales con al-Shabaab, ambos bandos dicen haber causado grandes bajas | C | ok | hourly | https://www.dawan.africa/news/somalia-says-75-al-shabaab-fighters-killed-in-bay-region-clash | 75 según el gobierno y 321 según al-Shabaab. |
| 39 | iran-conflict | 10-10 | EE. UU. ha perdido 81 aeronaves; coste de 44.000 M$ | EX | GN tier 2 | hourly | https://www.aljazeera.com/news/2026/10/8/at-least-81-us-aircraft-worth-up-to-3-3bn-lost-or-damaged-in-iran-war | El informe del CRS habla de 81 aeronaves «perdidas **o dañadas**», no perdidas (más de la mitad, MQ-9). La comparación con Vietnam no tiene fuente. Los 44.000 M$ caben en el rango de CENTCOM y la CNN (43,6-45). El informe es del 8-oct. |
| 40 | us-measles-resurgence | 12-04 | CDC: 6.943 casos confirmados de sarampión | C | ok | nightly | https://www.contagionlive.com/view/measles-update-december-4-2026 | Todas las cifras coinciden. |
| 41 | yemen-conflict | 10-30 | Arabia Saudí intercepta un dron hutí dirigido a La Meca | C | GN tier 4 | hourly | https://www.aljazeera.com/news/2026/10/30/saudi-arabia-reports-interception-of-houthi-drone-targeting-mecca | Los hutíes lo niegan. El evento lo marca como no verificado. |
| 42 | israel-palestine | 11-29 | Colonos queman 30 vehículos palestinos | C | GN tier 4 | hourly | https://saudigazette.com.sa/article/666610/world/israeli-settlers-torch-30-palestinian-vehicles-in-occupied-west-bank | Surif, domingo 29-nov. |
| 43 | ukraine-war | 12-03 | Cuatro muertos en un ataque ruso a un centro comercial de Kiev | C | ok | hourly | https://www.aljazeera.com/news/2026/12/3/four-killed-in-russian-attack-on-kyiv-shopping-centre | Obolon. Lo de «daylight» no consta en la fuente. |
| 44 | lebanon-war-2026 | 10-20 | Israel y Líbano negocian en el cuartel general de CENTCOM | C | GN tier 4 | hourly | https://www.jpost.com/middle-east/article-912312 | Tampa, del 19 al 21 de octubre. |
| 45 | yemen-conflict | 10-09 | Hutíes reivindican el ataque al aeropuerto de Riad; aerolíneas suspenden vuelos | DUP | «AJ» tier 2 vía GN | hourly | https://www.thenationalnews.com/travel/2026/10/08/riyadh-airport-flights-delayed-and-cancelled-after-houthi-attacks-on-saudi-arabia/ | Es el mismo ataque del 8-oct que el #32 y que `saudi-confirms-3-killed-riyadh-airport-reopens-oct9-2026`. Hay tres eventos para un solo ataque. |
| 46 | israel-palestine | 11-04 | Demoliciones y confiscación de tierras; colonos queman una casa y vehículos | C | GN tier 4 | hourly | https://www.chinadailyhk.com/article/642204 | Xinhua: martes 3-nov (±1). |
| 47 | yemen-conflict | 10-10 | Siguen interrumpidos los vuelos entre Kochi y Arabia Saudí | C | ok | hourly | https://en.channeliam.com/2026/10/10/kerala-saudi-arabia-flight-cancellations-riyadh-jeddah/ | Cancelaciones del 8 al 13 de octubre. |
| 48 | gaza-war | 10-10 | Exfuncionario de Biden acusa a Netanyahu de retrasar el alto el fuego seis meses por motivos políticos | EX | «News Report» tier 2 vía GN | hourly | https://www.timesofisrael.com/biden-official-says-netanyahu-delayed-gaza-deal-in-2024-by-adding-conditions/ | Phil Gordon habla de seis meses por las condiciones añadidas. El «por motivos políticos internos» es de Avi Gil, no de Gordon: atribución estirada. Fuente sin nombre de medio y con tier 2. |
| 49 | yemen-conflict | 10-11 | Hutíes reivindican ataques a aeropuertos saudíes y a Aramco | C | GN tier 3 | hourly | https://shafaq.com/en/Middle-East/Houthis-claim-Saudi-airport-Aramco-strikes | Cuatro operaciones en 24 h. |
| 50 | us-measles-resurgence | 11-14 | EE. UU. pierde el estatus de eliminación del sarampión | C | ok | hourly | https://www.stateline.org/2026/11/13/us-poised-to-lose-its-measles-elimination-status-after-more-than-25-years/ | Información adelantada del WSJ del 13-14 nov. La decisión formal es del 17 (#19). Se solapan, pero el evento dice «reports». |

## Resultados

### Distribución de veredictos (n = 50)

| Veredicto | n |
|---|---|
| Correcto | 35 |
| Fuente mal etiquetada (hecho correcto) | 8 |
| Duplicado de otro evento | 2 |
| Exagerado / atribución estirada | 2 |
| Cifra errónea | 1 |
| Fecha errónea | 1 |
| No corroborado (parcial) | 1 |
| Falso | 0 |

### Tasas de error (IC 95 % de Wilson)

| Métrica | k/n | Tasa | IC 95 % |
|---|---|---|---|
| **Error de hecho** (todo salvo C y FME) | 7/50 | 14 % | 7,0 % – 26,2 % |
| **Cualquier defecto** (incluye FME) | 15/50 | 30 % | 19,1 % – 43,8 % |
| Eventos con al menos una fuente mal etiquetada (aunque tengan otro veredicto) | 13/50 | 26 % | 15,9 % – 39,6 % |

No se encontró **ningún evento inventado**: los 50 hechos de fondo ocurrieron. Los errores están en la fecha, las cifras, la atribución, la duplicación y el etiquetado.

### Por pipeline de origen

| Pipeline | n | Error de hecho | IC 95 % | Cualquier defecto | IC 95 % |
|---|---|---|---|---|---|
| hourly (`chore(hourly)`) | 40 | 6 (15 %) | 7,1 % – 29,1 % | 13 (32,5 %) | 20,1 % – 48,0 % |
| nightly (`chore(data): nightly AI update`) | 10 | 1 (10 %) | 1,8 % – 40,4 % | 2 (20 %) | 5,7 % – 51,0 % |

El 80 % de la muestra viene del pipeline horario. La diferencia entre pipelines no es significativa con n = 10 en el nightly. Aun así, todos los duplicados, las etiquetas «Reuters/AJ vía Google News» y los errores de fecha por publicación tardía salen del horario. El nightly falla de otra forma: combina varias fuentes y cita solo una (#4) o cita una fuente que no corresponde (#30).

### Por mejor tier citado en el evento

| Mejor tier | n | Error de hecho | Cualquier defecto | Observación |
|---|---|---|---|---|
| 1 | 4 | 0 | 4 (100 %) | Los **cuatro** tier 1 estaban mal etiquetados: dos veces AJ, «Reuters» con una URL de Google News y un agregador libanés. Ninguno era una fuente oficial. |
| 2 | 29 | 6 | 10 | Aquí están casi todos los errores de hecho. Muchos «tier 2» son URL de Google News. |
| 3 | 8 | 0 | 0 | Casi todos son Google News en tier 3; la etiqueta es laxa, pero el hecho es correcto. |
| 4 | 9 | 1 | 1 | Titulares de Google News etiquetados con honestidad. El único error es de fecha (#14). |

Conclusión: el tier no predice la exactitud. Los eventos con tier 4 honesto (titulares agregados) fueron casi siempre correctos. Los defectos se concentran en los tier 1-2, porque la etiqueta promete más de lo que la fuente respalda.

### Por tipo de URL

| Fuentes del evento | n | Error de hecho | Cualquier defecto |
|---|---|---|---|
| Solo URL de `news.google.com` | 23 | 5 (22 %) | 10 (43 %) |
| Al menos una URL directa del medio | 27 | 2 (7 %) | 5 (19 %) |

### Escala en la población (799 eventos, sin muestreo)

- 381 entradas de fuente apuntan a `news.google.com`. **117 de ellas tienen tier 1 o 2**, repartidas en **108 eventos** (13,5 % de la población).
- 30 entradas etiquetan como **tier 1** a medios importantes (Reuters, AP, Al Jazeera, NYT, WSJ…), que según `CLAUDE.md` son tier 2.

## Patrones de fallo recurrentes

1. **Agregador disfrazado de medio.** Una URL de Google News se etiqueta con el nombre del medio supuesto («Reuters», «Al Jazeera», «News Report») y tier 1-2. Pasa en #5, #18, #22, #34, #35, #36, #39, #45 y #48. En #22 el medio era incluso otro: la nota es de AP, no de Reuters. El pipeline no resuelve la redirección y el modelo adivina el medio por el titular.
2. **Medios importantes en tier 1.** Al Jazeera (#7, #27), Reuters, AP, WSJ y NYT aparecen como «oficial/primaria». En la muestra no hay un solo tier 1 que sea de verdad una fuente oficial.
3. **Fecha de publicación tomada como fecha del hecho.** El scan horario fecha el evento cuando lee el titular, no cuando ocurrió. Kenia (#21): +6 días. Colby (#14): +2. CRS (#39): +2. Abu Qala (#30): unos +6 desde el ataque. Las particiones por fecha UTC del commit añaden otro día en eventos de madrugada (#23).
4. **Duplicados entre corridas horarias.** Un mismo hecho vuelve como evento nuevo cuando otro medio lo publica más tarde. El ataque del 8-oct a Riad tiene tres eventos (#32, #45 y `saudi-confirms-3-killed…`). La primera muerte por ébola en Kenia tiene dos (06-oct y 12-oct, #21). La pérdida del estatus de eliminación del sarampión aparece el 14 y el 17 de noviembre. La revisión de ±2 días del manifiesto no basta cuando el titular llega 6 días después.
5. **Cifras acumuladas o contextuales inventadas o mal recordadas.** El dato del titular es correcto, pero el modelo completa el contexto con un número de memoria. Pasa en #18 («~2,1 millones» frente a ~1,6 M) y en #39 (comparación con Vietnam sin fuente).
6. **«Perdido o dañado» convertido en «perdido» y otras simplificaciones de matiz.** #39 («lost» en lugar de «lost or damaged»), #34 («formally rejected… non-negotiable» en lugar de «pushes back») y #48 (la motivación política de Avi Gil atribuida a Phil Gordon).
7. **Fuente que no respalda el texto.** El nightly incorpora datos de fuentes que no cita (#4: WSJ, FT y una frase de Trump del día siguiente). También puede citar una página de otro día y otro hecho (#30: entrada de LibNanews del 19-ago, etiquetada «IDF statement», tier 1).
8. **Relleno interpretativo sin fuente** en `detail`, como «marks a major escalation…», «signals a significant shift…» o «aftermath of the October 7 conflict» (#6, #27, #32, #45, #49). No cambia el veredicto, pero se lee como análisis respaldado.

## Controles automáticos recomendados

1. **Tier máximo para agregadores (bloqueante, en Zod o en `check-source-tiers.ts`).** Si `url` contiene `news.google.com`, `yahoo.com`, `msn.com`, `allafrica.com`, `libnanews.com` o `wikipedia.org`, entonces `tier >= 3`, idealmente 4 salvo que la redirección esté resuelta. Hoy cazaría 108 eventos de la población. Extender `scripts/check-source-tiers.ts`, que ya marca Wikipedia, reddit y x.com.
2. **Resolver las redirecciones de Google News** en el light/heavy scan antes de escribir la fuente. Guardar la URL final y deducir el `name` del dominio, no del titular. Si no se resuelve, usar `name: "Google News (headline)"` y tier 4.
3. **Lista blanca de tier 1.** Tier 1 solo para dominios oficiales (`*.gov`, `*.mil`, `un.org`, `who.int`, `paho.org`, `iaea.org`, ministerios, `idf.il`…) o para fuentes marcadas como `official` en un registro. Un medio con tier 1 debe fallar el check (30 entradas en la población).
4. **Detector de duplicados entre particiones.** Al insertar un evento, comparar el título y las entidades (lugar, actor, cifra) con los eventos del mismo tracker en ±7 días, usando similitud de embeddings o Jaccard de tokens y entidades. Si supera el umbral, fusionar o marcar `duplicateOf`. La ventana de ±2 días de `generate-review-manifest.ts` es demasiado corta para titulares tardíos.
5. **Fecha del hecho distinta de la fecha de publicación.** Pedir y guardar `eventDate` y `publishedAt` por separado, y particionar por `eventDate`. Si el texto de la fuente contiene «last Monday» o «over the weekend», o si `publishedAt − eventDate > 1 día`, pedir una resolución explícita.
6. **Las cifras del `detail` deben estar en la fuente.** En el heavy scan, después de generar, extraer los números del `detail` y comprobar que aparecen en el texto descargado de alguna fuente citada. Los que no aparezcan se marcan como «unsourced», como 2,1 M y Vietnam en la muestra.
7. **Fecha de la página citada.** Si la página tiene una fecha de publicación (`article:published_time`, JSON-LD) a más de 3 días de la fecha del evento, avisar. Habría cazado el #30, con una página de agosto en un evento de octubre.
8. **Ninguna afirmación atribuida sin su fuente.** Si el `detail` menciona un medio («per WSJ», «FT reports», «Bloomberg»), ese medio tiene que estar en `sources[]` (#4).
9. **Muestreo continuo.** Repetir esta auditoría cada mes con una semilla nueva y publicar el IC de Wilson en `/metrics/`. Con n = 50 el IC es de ±10-12 pp. Para separar hourly de nightly con potencia hace falta estratificar por pipeline (n ≥ 30 por estrato).

## Limitaciones

- La verificación se hizo con buscadores web y extracción automática de páginas. Algunas fuentes (Times of India, The Hindu, The Guardian, RFI, Le Monde) bloquearon la descarga directa y se verificaron con coberturas paralelas.
- «Correcto» quiere decir que el hecho, la fecha (±1), las cifras principales y la atribución cuadran con al menos una fuente fiable. No es una auditoría del texto palabra por palabra.
- El pipeline de origen se asignó por el primer commit que contiene el `id` del evento. Las ediciones posteriores de otro pipeline no se analizaron.
