import re, json, sys
ROOT='/home/user/watchboard/docs/reviews/2026-12/'
readme=open(ROOT+'README.md').read().splitlines()

# --- parse backlog items from README
items={}; order=[]; cur=None; epic=None
for ln in readme:
    if ln.startswith('### Épica') or ln.startswith('#### Épica'):
        epic=re.sub(r'^#+ ','',ln).split(' (')[0].split(' ·')[0]
    m=re.match(r'^- \[ \] \*\*([A-Z0-9]+-\d+)\*\* (.*)$', ln)
    if m:
        cur=m.group(1); order.append(cur)
        head=m.group(2)
        title=re.split(r' — ', head)[0].strip()
        meta=' — '.join(re.split(r' — ', head)[1:])
        items[cur]={'id':cur,'title':title,'meta':meta,'body':[],'epic':epic}
        continue
    if ln.startswith('#') or ln.startswith('---'):
        cur=None; continue
    if cur and ln.startswith('  '):
        items[cur]['body'].append(ln.strip())
    elif cur and ln.strip()=='' :
        pass
    elif cur:
        cur=None

# --- merges (absorbed ids -> target)
merged={'F-04':'T-05','F-05':'A11Y-01','C-07':'V-01','D-06':'AUD-02','O-02':'AUD-03',
        'E4-06':'AI-04','E4-07':'AI-05','E4-08':'AI-05','E7-05':'T-02'}

# --- PR plan: (pr, wave, branch-title, [ids], decision)
PRS=[
('PR-01',1,'fix(scan): conservar el state del light scan y ventana desde lastScan',['P-01','P-04'],None),
('PR-02',1,'fix(hourly-scan): renderizar prompts antes de Claude y validar suggestedSlug',['AI-01','S-01'],None),
('PR-03',1,'fix(light-scan): fecha real de publicación, sin ítems zombi, timeouts',['P-06','P-07'],None),
('PR-04',1,'fix(build): OG sin descargas remotas, artefacto < 1 GB, reintento ante exit 134',['BX-01','B-01','B-02','B-04'],None),
('PR-05',1,'fix(csp): permitir push.watchboard.dev + test',['C-01'],None),
('PR-06',1,'fix(home): error de hidratación #418 en móvil',['F-02'],None),
('PR-07',1,'fix(i18n): no servir traducciones más viejas que el inglés',['T-01'],None),
('PR-08',1,'fix(translate): validar y publicar por tracker, hashes por idioma',['T-02'],None),
('PR-09',1,'feat(meta): dayCount/dateline deterministas; lastUpdated y digest solo con cambios reales',['E4-01','AI-04'],None),
('PR-10',1,'fix(pages): /videos y /vote leen su JSON desde la ruta correcta',['V-02'],None),
('PR-11',2,'feat(worker): scheduler externo vía workflow_dispatch, /cron autenticado, deploy desde CI',['P-02','C-03'],'D1'),
('PR-12',2,'fix(scan): traspaso real light → heavy (#376)',['P-03'],None),
('PR-13',2,'feat(lint): linter de eventos nuevos y tabla fija de tiers',['AI-05','AI-06','E4-03'],None),
('PR-14',2,'fix(prompts): nightly reescrito (búsqueda mínima, KPIs, salida estructurada)',['AI-02','E4-02','AI-08','AI-09'],None),
('PR-15',2,'fix(media): thumbnails que sean imágenes y del tamaño correcto',['E4-05'],None),
('PR-16',2,'chore(telegram): recablear o retirar telegram-notify',['P-12'],None),
('PR-17',2,'fix(deploy): seed e init disparan deploy',['B-03'],None),
('PR-18',2,'chore(self-review): rotación que avanza y dedupe por fingerprint',['O-04'],None),
('PR-19',2,'chore(triage): podar particiones semanales',['H-02'],None),
('PR-20',2,'fix(video): sin titulares repetidos/viejos, volumen normalizado, pista es',['V-01','V-03','V-04'],None),
('PR-21',3,'feat(alerts): alerts.json en vivo desde el Worker',['P-08'],'D1'),
('PR-22',3,'fix(scan): logging honesto y decisiones del heavy en el triage log',['P-09'],None),
('PR-23',3,'feat(scan): fixture etiquetado para scoring y ruteo',['P-11'],None),
('PR-24',3,'feat(alerts): texto público con fuente y tier, también a Bluesky',['C-05','P-10'],None),
('PR-25',3,'fix(prompts): hourly act y triage reescritos',['AI-03'],None),
('PR-26',3,'perf(tracker): HTML < 300 KB gz y páginas de idioma con Loader',['F-01'],None),
('PR-27',3,'fix(seo): canonical/hreflang por idioma, sitemap con lastmod, 404, noindex de delgados',['F-03','F-09','E6-03'],None),
('PR-28',3,'fix(i18n): idioma desde la URL, literales a t(), español consistente, purga',['T-03','T-04','T-05','T-06'],None),
('PR-29',3,'fix(a11y): tour, paneles y reduced-motion',['A11Y-01','A11Y-02','A11Y-03'],None),
('PR-30',3,'fix(a11y): feed, contraste, nombres accesibles, skip link y gate de axe',['A11Y-04','A11Y-05','A11Y-06','A11Y-07'],None),
('PR-31',3,'fix(social): aprobación segura, presupuesto por plataforma, juez, recuperar slots',['SC-01','SC-02','SC-03','SC-04','C-08','C-06','AI-10'],None),
('PR-32',3,'fix(mcp): ruta de datos en producción, smoke test, respuestas acotadas',['M-01','M-02'],None),
('PR-33',3,'feat(lifecycle): Prune que funciona y new_tracker como borrador',['E7-02','E7-04'],'D9'),
('PR-34',4,'refactor(scan): un solo workflow de scan (ADR)',['P-05'],None),
('PR-35',4,'feat(trust): metodología, correcciones y etiqueta de IA en todas las superficies',['E6-01','E6-02'],'D4'),
('PR-36',4,'feat(metrics): SLO de latencia, audiencia, canary de entrega y guardia de cuota',['O-01','AUD-03','O-03','AI-07'],None),
('PR-37',4,'fix(data): corregir tiers históricos y verificar afirmaciones de alto impacto',['E4-04','E4-09'],None),
('PR-38',4,'security: sin skip-permissions, inputs vía env, dependencias',['S-02','S-03','S-04'],None),
('PR-39',4,'fix(frontend): globo con geografía, LCP, analytics respetuoso, detalles de UI',['F-06','F-07','F-08','F-10'],'D8'),
('PR-40',4,'chore: higiene, docs y conflictos de métricas',['H-01','H-03','H-05','H-04'],None),
('PR-41',2,'chore(trackers): archivar trackers terminados',['E7-01'],'D6'),
('PR-42',2,'fix(newsletter): proveedor real o retirar /newsletter',['C-02'],'D3'),
('PR-43',1,'fix(data): IDs de evento duplicados hacen fallar el build',['BX-02'],None),
('PR-44',2,'test(ci): gates que corren, e2e estable, tests live y e2e contra dist',['BX-04','BX-05','BX-06','BX-07'],None),
('PR-45',2,'fix(docker): imagen ligera y compose que arranca',['BX-03'],None),
]
HUMAN=['C-04','E7-03','VT-01','AUD-01','AUD-02','D-01','D-02','D-03','D-04','D-05']

def prio(i):
    p0={'P','B'}; pre=i.split('-')[0]
    if i in ('C-01','AI-01','T-01','T-02','E4-01','S-01','BX-01','BX-02') or pre in p0: return 'P0'
    if pre in ('D','AUD','VT') or i in ('C-02','C-04','C-06'): return 'P2'
    if pre=='H' or i in ('S-03','S-04'): return 'P3'
    if i in ('BX-05','BX-06','BX-07'): return 'P2'
    return 'P1'
AREA={'P':'pipeline','B':'build-deploy','C':'canales','E4':'datos','F':'frontend','E6':'confianza-ia','E7':'cartera',
      'S':'seguridad','O':'observabilidad','D':'crecimiento','H':'higiene','AI':'prompts-ia','T':'i18n','A11Y':'a11y',
      'V':'video','SC':'social','VT':'votacion','M':'mcp','AUD':'audiencia','BX':'build-deploy'}
MS={'P0':'M1 · Camino rápido y deploy','P1':'M2 · Confianza y calidad','P2':'M3 · Crecimiento','P3':'M4 · Higiene'}
DEC={'P-02':'D1','P-08':'D1','C-02':'D3','C-04':'D2','E6-01':'D4','E6-02':'D4','E7-01':'D6','D-01':'D7','F-08':'D8','E7-03':'D9','E7-04':'D9','V-04':'D5','VT-01':'VT'}
AUDIT={'P':'audits/latencia.md','B':'audits/codigo-ci.md','C':'audits/notificaciones.md','E4':'audits/datos.md','F':'audits/frontend.md',
       'E6':'reports/Watchboard crecimiento y competencia.md','E7':'audits/datos.md','S':'audits/codigo-ci.md','O':'audits/latencia.md',
       'D':'reports/Watchboard crecimiento y competencia.md','H':'audits/codigo-ci.md','AI':'audits/prompts-ia.md','T':'audits/accesibilidad-traducciones.md',
       'A11Y':'audits/accesibilidad-traducciones.md','V':'audits/subsistemas.md','SC':'audits/subsistemas.md','VT':'audits/subsistemas.md',
       'M':'audits/subsistemas.md','AUD':'audits/audiencia.md','BX':'audits/build-e2e-docker.md'}
pr_of={}
for pr,w,t,ids,d in PRS:
    for i in ids: pr_of[i]=(pr,w)
missing=[i for i in order if i not in merged and i not in pr_of and i not in HUMAN]
dup=[i for i in pr_of if i in merged]
unknown=[i for i in list(pr_of)+HUMAN if i not in items]
if missing or dup or unknown:
    print('MISSING',missing,'DUP',dup,'UNKNOWN',unknown); sys.exit(1)

BLOB='https://github.com/ArtemioPadilla/watchboard/blob/ccr-c7738bd1-w0mscc/docs/reviews/2026-12/'
out=[]
for i in order:
    if i in merged: continue
    it=items[i]; pre=i.split('-')[0]; p=prio(i)
    effort=(re.search(r'\b(XS|S|M|L)\b',it['meta']) or [None,''])[1] if it['meta'] else ''
    dec=DEC.get(i)
    labels=['review-2026-12',f'prio:{p}',f'area:{AREA[pre]}']
    if effort: labels.append(f'effort:{effort}')
    labels.append('needs-decision' if dec or i in HUMAN else 'agent-ready')
    if i in HUMAN: labels.append('owner-task')
    absorbed=[k for k,v in merged.items() if v==i]
    pr=pr_of.get(i,(None,None))
    body=[]
    if it['meta']: body.append(f"**Esfuerzo / dependencias / archivos:** {it['meta']}\n")
    body += ['- '+b.lstrip('- ') if not b.startswith('-') else b for b in it['body']]
    if absorbed: body.append(f"\n**Absorbe:** {', '.join(absorbed)} (ver sus entradas en el README).")
    body.append('\n---')
    body.append(f"- Backlog: [docs/reviews/2026-12/README.md]({BLOB}README.md) → **{i}** ({it['epic']})")
    body.append(f"- Evidencia: [docs/reviews/2026-12/{AUDIT[pre]}]({BLOB}{AUDIT[pre].replace(' ','%20')})")
    if pr[0]: body.append(f"- PR planeado: **{pr[0]}** (oleada {pr[1]}) — ver [plan-issues-prs.md]({BLOB}plan-issues-prs.md)")
    if dec: body.append(f"- ⚠️ Requiere decisión del dueño: **{dec}** (README §4)")
    body.append("- Regla: verificar el artefacto, no el exit code (`docs/silent-failure-patterns.md`).")
    body.append("\n---\n_Generated by [Claude Code](https://claude.ai/code)_")
    out.append({'id':i,'title':f"[{i}] {it['title']}",'labels':labels,'milestone':MS[p],'priority':p,
                'pr':pr[0],'wave':pr[1],'decision':dec,'owner_task':i in HUMAN,'absorbs':absorbed,'body':'\n'.join(body)})
json.dump({'generated':'2026-12-07','source':'docs/reviews/2026-12/README.md','issues':out,
           'prs':[{'pr':a,'wave':w,'title':t,'issues':ids,'decision':d,'branch':'claude/'+a.lower()+'-'+re.sub(r'[^a-z0-9]+','-',t.split(':')[0].lower()).strip('-')} for a,w,t,ids,d in PRS],
           'owner_tasks':HUMAN},open(ROOT+'issues.json','w'),ensure_ascii=False,indent=1)
print(len(out),'issues;',len(PRS),'PRs;',len(order),'items parsed')
import collections; print(collections.Counter(x['priority'] for x in out))
