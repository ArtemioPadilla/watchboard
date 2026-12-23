# Los mapas con el estilo del resto del sitio (dic 2026)

**Por qué.** Las fases 1 a 6 del plan del lector rehicieron las páginas de lectura
y el mapa se quedó con su estilo anterior, de «centro de mando». Medido el 23 de
diciembre: en el mapa de un tema, 70 % del texto en letra de terminal y 23 % en
mayúsculas (en las páginas de lectura, casi 0 %); 247 colores escritos a mano en
sus archivos contra 50.

**Qué.** Una sola identidad (`DESIGN.md`). No cambian los datos, las direcciones ni
los atajos de teclado.

| # | Entrega |
|---|---|
| 1 | `DESIGN.md`, tokens y la prueba que los cuida. Nada a la vista |
| 2 | Mapa de cada tema: filtros, capas, línea de tiempo (la misma del globo), eventos, ficha, comparar fechas; fondo más oscuro |
| 3 | Portada en computadora: lista, tarjeta, cinta, alertas; sin controles repetidos; «Apoyar» pasa al pie de todas las páginas |
| 4 | Portada en celular: pestañas, historias, botones |
| 5 | Globo 3D: encabezado, cifras, herramientas, letreros; abre sin satélites ni las zonas de marzo, que quedan en «Capas» |
| 6 | Las demás páginas con el estilo anterior (`/sources/`, `/videos/`, `/metrics/`, `/roadmap/`, `/briefing/`, `/vote/`, `/corrections/`, auditoría de alertas, mapa para insertar) y borrar lo que sobre |

**Metas.** Letra de terminal en el mapa de un tema: 0 %. Mayúsculas: solo siglas.
Colores a mano en los mapas: menos de 40. En cada entrega: contraste, teclado,
320 px de ancho y los cuatro idiomas.

**Fuera.** El globo 3D existe solo en inglés; traducirlo es otro trabajo.

## Resultado (23 dic 2026)

| | Antes | Después |
|---|---|---|
| Letra de terminal, mapa de un tema | 70 % del texto | 0 % |
| Mayúsculas, mapa de un tema | 23 % | solo siglas |
| Colores a mano en los mapas | 247 | 37, casi todos en los íconos del globo |
| Colores a mano en todo el sitio | 1,630 | 93 |

Los números de todo el sitio están en `design-baseline.json` y solo pueden bajar.
Quedan fuera a propósito: las tarjetas que se comparten (`/og/`), que se dibujan
sin hoja de estilo; la letra de código en `/guide/`, `/api/` y `/skill/`; y el
recuadro para otros sitios, que no puede leer nuestras variables.

Dos fallas que salieron al revisar: un panel del todo opaco que se desplaza hacía
que Chromium dejara de dibujar el globo detrás (de ahí el 98.5 % de `--panel-solid`),
y «Day 418194» en temas cuya historia empieza hace siglos (`showsDayCount`).
