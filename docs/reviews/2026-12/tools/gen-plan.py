import json
ROOT='/home/user/watchboard/docs/reviews/2026-12/'
d=json.load(open(ROOT+'issues.json'))
I={i['id']:i for i in d['issues']}
L=[]
w=L.append
w("""# Plan de issues y PRs — revisión 2026-12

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
""")
for wave in (1,2,3,4):
    prs=[p for p in d['prs'] if p['wave']==wave]
    names={1:'Oleada 1 — P0 sin decisiones (en paralelo, hoy mismo)',2:'Oleada 2 — desbloqueos (algunos esperan D1, D3, D5, D6)',3:'Oleada 3 — calidad visible',4:'Oleada 4 — estructura y confianza'}
    w(f"\n## {names[wave]}\n")
    w("| PR | Título | Cierra | Prioridad | Esfuerzo | Decisión | Rama |")
    w("|---|---|---|---|---|---|---|")
    for p in prs:
        ids=p['issues']; pr=max((I[i]['priority'] for i in ids))
        pr=min((I[i]['priority'] for i in ids))
        eff=' + '.join(next((l.split(':')[1] for l in I[i]['labels'] if l.startswith('effort:')),'?') for i in ids)
        w(f"| **{p['pr']}** | {p['title']} | {', '.join(ids)} | {pr} | {eff} | {p['decision'] or '—'} | `{p['branch']}` |")
w("\n## Tareas tuyas (sin PR)\n")
w("| Issue | Qué | Decisión |")
w("|---|---|---|")
for i in d['owner_tasks']:
    x=I[i]; w(f"| **{i}** | {x['title'].split('] ',1)[1]} | {x['decision'] or '—'} |")
w("""
Además están las decisiones **D1–D9** del README §4. Las que desbloquean más trabajo son **D1** (el token del scheduler: PR-11 y PR-21), **D5** (es/pt: PR-08) y **D4** (etiquetado de IA y editor: PR-35).

## Catálogo completo de issues

| ID | Título | Prio | Milestone | PR | Labels clave |
|---|---|---|---|---|---|""")
for x in d['issues']:
    key=[l for l in x['labels'] if l.startswith('area:') or l in ('needs-decision','agent-ready','owner-task')]
    w(f"| {x['id']} | {x['title'].split('] ',1)[1]} | {x['priority']} | {x['milestone'].split(' ·')[0]} | {x['pr'] or 'humano'} | {' '.join('`'+k+'`' for k in key)} |")
w("""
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
""")
open(ROOT+'plan-issues-prs.md','w').write('\n'.join(L))
print('ok', len(L))
