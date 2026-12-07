import json
ROOT='/home/user/watchboard/docs/reviews/2026-12/'
d=json.load(open(ROOT+'issues.json'))
plan={'prs':[{k:p[k] for k in ('pr','wave','title','issues','decision')} for p in d['prs']],
      'titles':{i['id']:i['title'].split('] ',1)[1].replace('`','') for i in d['issues']}}
data=json.dumps(plan,ensure_ascii=False).replace('</','<\\/')
t=open(ROOT+'tools/explicacion.template.html').read().replace('__PLAN_DATA__',data)
open(ROOT+'explicacion.html','w').write(t); print(len(t))
