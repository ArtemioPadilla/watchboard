# Propuesta: newsletter de Watchboard

**Fecha:** 2026-12-09 · **Ítem:** K1 (decisión del dueño: conservar las claves `newsletter:` del KV y analizarlas) · **Antecedente:** #409 retiró `/newsletter/` porque nunca hubo proveedor de correo.

## Recomendación

1. **Contar antes de decidir.** Correr `kv-newsletter-audit.yml` (incluido en este PR) en cuanto exista `CLOUDFLARE_ACCOUNT_ID`. Reporta cuántas claves hay, el rango de fechas de `subscribedAt`, los nombres de los campos y un conteo por mes. **No imprime ningún correo ni ninguna clave.**
2. **No escribirles a esas direcciones.** Se recogieron sin aviso de privacidad y sin confirmación, y nunca recibieron nada (detalle en "Qué hay en el KV"). Recomiendo relanzar con doble opt-in, anunciarlo en el sitio, Telegram y Bluesky ("si te suscribiste antes de diciembre de 2026, vuelve a suscribirte") y borrar las claves 30 días después del relanzamiento.
3. **Un boletín semanal en inglés y español, armado sin LLM** con los digests que el sitio ya produce, como el hilo semanal de `scripts/lib/social-weekly.ts`. No gasta cuota de Claude.
4. **Kit (plan gratuito) como proveedor.** Kit guarda la lista y se encarga del doble opt-in, las bajas y el pie legal, así que **Watchboard deja de guardar correos**. Si prefieres plantillas en código, la alternativa es Resend Broadcasts con React Email (ver la tabla).

## Qué hay en el KV (según el código; el conteo real lo da el workflow)

| Dato | Valor | Fuente |
| --- | --- | --- |
| Clave | `newsletter:<sha256(email en minúsculas)>` en `PUSH_SUBSCRIPTIONS` | `worker/handlers/newsletter.ts` antes de #409 (`git show 5276b9130^:worker/handlers/newsletter.ts`) |
| Valor | `{ email, subscribedAt }`, sin IP, idioma, versión del texto ni confirmación | mismo archivo |
| Periodo posible | del 12 de abril de 2026 (`e66001f3a`, alta del formulario) al 7 de diciembre de 2026 (`5276b9130`, retiro) | git |
| Qué prometía el formulario | "Weekly Intelligence Digest… every Sunday. No spam. Unsubscribe anytime. One email per week." | `src/pages/newsletter.astro` antes de #409 |
| Aviso de privacidad | **ninguno**: el formulario no enlazaba ninguno y el sitio no tiene página de privacidad | `ls src/pages` |
| Confirmación (doble opt-in) | **ninguna**: cualquiera podía registrar el correo de otra persona | handler original |
| Envíos hechos | **cero**: `/newsletter/send` respondía "queued" sin enviar nada | #409 |

El historial de git prueba qué texto vio cada persona y cuándo. No prueba que la dirección sea suya ni que haya recibido información sobre el tratamiento de sus datos.

### Qué implica para el consentimiento

| Marco | Qué pide | Situación de estos registros |
| --- | --- | --- |
| RGPD (UE/EEE), art. 7(1) y 13 | Poder **demostrar** el consentimiento e informar al recogerlo (responsable, finalidad, derechos) | No hay aviso ni verificación de la dirección, así que el consentimiento es difícil de demostrar |
| PECR / ICO (Reino Unido) | Un correo que pide confirmar o renovar el permiso **ya es marketing** (multas a Honda y Flybe, 2017) | Un correo de "¿sigues interesado?" a direcciones sin consentimiento demostrable repite el caso Honda |
| LFPDPPP (México, vigente desde el 21-mar-2025) | Aviso de privacidad al recabar los datos. La autoridad ahora es la Secretaría Anticorrupción y Buen Gobierno | No hubo aviso |
| CAN-SPAM (EE. UU.) | Opt-out que funcione, dirección postal física e identificación clara del remitente | Se podría cumplir, pero no sabemos de qué país es cada suscriptor |

No sabemos de qué país es cada dirección, así que aplica la regla más estricta. **Importar estas direcciones al proveedor como "confirmadas" no es una opción**: Kit, Buttondown y Resend piden declarar que hubo consentimiento al importar.

**Opción B, si el conteo resulta grande (más de ~50) y aceptas el riesgo:** un único correo de confirmación, sin contenido editorial, con el aviso de privacidad, la fecha en que se suscribió y un botón para confirmar. Las direcciones que no confirmen en 30 días se borran. Es el riesgo del caso Honda, menor porque estas personas sí pidieron este boletín. La decisión es tuya, y conviene consultarla con alguien de legal si la lista es europea.

## Proveedores comparados

| Opción | Tipo | Costo con 0–1,000 suscriptores | Doble opt-in y bajas | Envío por API desde CI | Encaje con Watchboard |
| --- | --- | --- | --- | --- | --- |
| **Kit (plan Newsletter)** | Alojado | **Gratis hasta 10,000**; RSS-to-email solo en planes de pago (Creator, $33/mes con 1,000) | Sí, incluidos | Sí, con la API v4 incluida en el plan gratuito (verificar que v4 permita crear broadcasts antes de implementar) | **Recomendado**: cero PII en nuestra infraestructura y costo cero. El boletín se arma en CI y se manda como broadcast |
| Buttondown | Alojado | Gratis hasta 100; RSS-to-email es un complemento de $9/mes | Sí | Sí, API REST completa | Muy buena ergonomía en Markdown, pero de pago en cuanto crezca |
| Resend Broadcasts + React Email | API | Marketing gratis hasta 1,000 contactos; transaccional gratis hasta 3,000 al mes y 100 al día | Las bajas sí (`{{{RESEND_UNSUBSCRIBE_URL}}}`); **el doble opt-in lo construimos** en el Worker | Sí | Plantillas TSX como Remotion. Más código: confirmación, tokens y KV |
| Cloudflare Email Service | API / binding del Worker | 3,000 al mes incluidos con Workers Paid ($5/mes) y $0.35 por cada 1,000 adicionales | No | Sí | **Descartado para el boletín**: su FAQ dice que solo admite correo transaccional, no marketing. Sirve como mucho para el correo de confirmación |
| listmonk (AGPL, Go + Postgres) | Autoalojado | Servidor + SMTP (Amazon SES ~$0.10 por cada 1,000) | Sí | Sí | Watchboard no tiene servidor (sitio estático + Worker): habría que operar una VM, una base de datos y respaldos |
| Keila (AGPL, Elixir + Postgres) | Autoalojado o alojado | Igual que listmonk | Sí | Sí | Mismo problema de operación |
| Mautic | Autoalojado | Igual, y más pesado | Sí | Sí | Es automatización de marketing: excesivo |
| Ghost, Substack, Beehiiv | Plataforma | Beehiiv gratis hasta 2,500; Substack y Ghost(Pro) con su modelo | Sí | Limitado | Llevan el boletín a otra plataforma con otra marca y otro archivo. No reutiliza los datos del repo |
| rss2newsletter (PyPI, AGPL), rss2email, `rss-to-email` en GitHub | Scripts | Gratis + proveedor | Depende del proveedor | Sí | Útiles como referencia. El feed de Watchboard ya existe (`/rss.xml`), pero un RSS-to-email solo copia ítems: no ordena por actividad, no omite los digests vacíos ni agrega la etiqueta de IA |

## Diseño del boletín

**Cadencia:** semanal, el domingo después del nightly (como `weekly-digest.yml`). No hay edición "breaking" por correo: para eso están Telegram, Bluesky y las notificaciones push.

**Idiomas:** inglés y español (decisión L1). La edición en español usa un texto `data-es` solo cuando `src/lib/locale-data.ts` lo da por vigente; si no, el tracker sale en inglés con la etiqueta "(en inglés)", igual que el sitio.

**Contenido, sin LLM** (cada línea sale de un archivo del repo):

| Sección | Fuente | Regla |
| --- | --- | --- |
| Lo más importante de la semana (5 trackers) | `computeActivity()` (`src/lib/activity-index.ts`) sobre `digests.json` | Se omiten los digests vacíos (`isHollowDigest`); el texto se corta en una oración completa (`fitSummary` de `social-weekly.ts`) |
| Tus temas | Los mismos datos, filtrados por el dominio de interés del suscriptor (los de `src/lib/interests.ts`) | Hasta 3 trackers por dominio elegido |
| Cifras que cambiaron | `kpis.json`, campo `deltaDetail` | Solo KPIs actualizados en los últimos 7 días (`kpi-freshness.ts`) |
| Correcciones | `src/data/corrections.json` | Las correcciones de la semana, si hay |
| Pie | `disclosureLine('ai', locale)` de `src/lib/ai-disclosure.ts`, enlace a la metodología, por qué recibes esto, baja en un clic, dirección postal | Obligatorio |

Todos los enlaces llevan `utm_source=newsletter&utm_medium=email` y apuntan a `/briefing/<fecha>` o al tracker. Cada edición se publica también como página web (`/briefing/` ya existe), así que el correo nunca es el único lugar donde está el texto.

**Suscripciones por interés, no por tracker.** Con 123 trackers activos, suscribirse tracker por tracker es una matriz difícil de mantener. Los dominios de `interests.ts` (conflicto, gobernanza, desastres, ciencia…) se vuelven etiquetas o segmentos del proveedor. Para seguir un tracker concreto ya existe su RSS (`/<slug>/rss.xml`).

**Flujo:**

```
/newsletter/ (formulario + aviso de privacidad)
   └─ POST al formulario del proveedor (o al Worker como proxy: un solo host nuevo en la CSP)
        └─ el proveedor manda la confirmación (doble opt-in) y guarda la lista
domingo: newsletter.yml
   └─ scripts/newsletter/build.ts → HTML + texto por idioma y segmento (determinista, con tests)
   └─ API del proveedor: crear el broadcast programado (o en borrador las primeras 4 semanas, para revisarlo a mano)
   └─ verificar el artefacto: el proveedor reporta el broadcast como "scheduled"/"sent" con N destinatarios; si no, alerta al chat de ops
```

El Worker se queda sin rutas de newsletter que guarden datos. `/newsletter/unsubscribe` se conserva hasta borrar las claves viejas.

## Esfuerzo, costo y riesgos

| Pieza | Esfuerzo |
| --- | --- |
| `scripts/newsletter/build.ts` + tests (reutiliza `social-weekly.ts`, `activity-index.ts`, `ai-disclosure.ts`) | 1 día |
| `newsletter.yml` (no-op con advertencia mientras falte la clave del proveedor; dispatch para probar) | 0.5 día |
| Página `/newsletter/` y `/es/newsletter/` con aviso de privacidad, más la CSP | 0.5 día |
| Retirar la ruta vieja del Worker cuando se borren las claves | 0.5 día |

**Costo:** $0 hasta 10,000 suscriptores con Kit (con su marca en el pie). Con Resend, $0 hasta 1,000 contactos.

**Riesgos:**

- La entregabilidad depende de SPF, DKIM y DMARC en `watchboard.dev`.
- Un boletín armado de digests hereda sus errores. Por eso va la etiqueta de IA, el enlace a correcciones y, al principio, el envío en borrador.
- Cambio de precios del proveedor: el contenido vive en el repo, así que cambiar de proveedor es cambiar un adaptador.
- Mientras existan, las claves viejas siguen siendo datos personales. Fija una fecha de borrado.

## Qué tienes que hacer tú

1. Crear `CLOUDFLARE_ACCOUNT_ID` (ya lo pide `deploy-worker.yml`) y correr **Actions → KV newsletter audit**. El token actual sirve si tiene "Workers KV Storage: Read" o "Edit".
2. Con el conteo, elegir: **A** (recomendada: no escribirles, anunciar y borrar 30 días después del relanzamiento) o **B** (un solo correo de confirmación).
3. Crear la cuenta del proveedor, verificar el dominio de envío (registros DNS en Cloudflare) y guardar la clave como secreto (`KIT_API_KEY` o `RESEND_API_KEY`).
4. Dar una dirección postal para el pie (CAN-SPAM; un apartado postal sirve) y aprobar el texto del aviso de privacidad (responsable, finalidad, derechos ARCO, cómo darse de baja).
5. Borrar las claves `newsletter:` en la fecha acordada: `npx wrangler kv key list --binding PUSH_SUBSCRIPTIONS --prefix newsletter:` y luego `wrangler kv bulk delete`.

## Fuentes (consultadas el 2026-12-09)

- Cloudflare Email Service, precios: <https://developers.cloudflare.com/email-service/platform/pricing/> · FAQ ("solo transaccional"): <https://developers.cloudflare.com/email-service/reference/faq/> · beta pública del 16-abr-2026: <https://developers.cloudflare.com/changelog/post/2026-04-16-email-sending-public-beta/>
- API de KV de Cloudflare (list keys, bulk get): <https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/subresources/keys/methods/list/> · <https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/methods/bulk_get/>
- Kit, precios: <https://kit.com/pricing>
- Buttondown, precios: <https://buttondown.com/pricing>
- Resend, precios: <https://resend.com/pricing>
- Beehiiv, precios 2026: <https://www.beehiiv.com/blog/beehiiv-pricing-2026>
- listmonk (v7.0.0-beta.2, 10-nov-2026; AGPL): <https://listmonk.app/> · <https://github.com/knadh/listmonk>
- Keila (AGPL, Elixir): <https://keila.io/> · <https://github.com/pentacent/keila>
- rss2newsletter (PyPI): <https://pypi.org/project/rss2newsletter/> · rss-to-email con GitHub Actions: <https://github.com/it-boerner/rss-to-email>
- ICO: multas a Honda y Flybe por correos que pedían consentimiento (2017): <https://lewissilkin.com/en/insights/ico-fines-flybe-and-honda>
- Nueva LFPDPPP (DOF, 20-mar-2025): <https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf> · resumen: <https://kpmg.com/mx/es/tendencias/2025/04/flash-nueva-ley-federal-de-proteccion-de-datos-personales-en-posesion-de-los-particulares.html>

Esto no es asesoría legal. Describe los riesgos para que puedas decidir.
