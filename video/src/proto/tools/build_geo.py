"""Build compact, d3-oriented GeoJSON for the video prototypes from Natural Earth (public domain)."""
import json, sys
NE = sys.argv[1].rstrip('/') + '/'  # folder with Natural Earth 10m GeoJSON (nvkelso/natural-earth-vector)
OUT = sys.argv[2].rstrip('/') + '/'  # e.g. video/src/proto/geo

def area(r):
    return sum(r[i][0]*r[i+1][1]-r[i+1][0]*r[i][1] for i in range(len(r)-1))/2

def orient(ring, exterior):
    a = area(ring)
    # d3-geo: exterior rings clockwise (negative shoelace with y up), holes counter-clockwise
    if (exterior and a > 0) or (not exterior and a < 0):
        ring = ring[::-1]
    return ring

def clip_ring(ring, b):
    x0, y0, x1, y1 = b
    def clip(pts, inside, inter):
        out = []
        if not pts: return out
        prev = pts[-1]
        for cur in pts:
            if inside(cur):
                if not inside(prev): out.append(inter(prev, cur))
                out.append(cur)
            elif inside(prev):
                out.append(inter(prev, cur))
            prev = cur
        return out
    def ix(p, q, x):
        t = (x - p[0]) / (q[0] - p[0]); return [x, p[1] + t*(q[1]-p[1])]
    def iy(p, q, y):
        t = (y - p[1]) / (q[1] - p[1]); return [p[0] + t*(q[0]-p[0]), y]
    pts = ring[:-1]
    pts = clip(pts, lambda p: p[0] >= x0, lambda p, q: ix(p, q, x0))
    pts = clip(pts, lambda p: p[0] <= x1, lambda p, q: ix(p, q, x1))
    pts = clip(pts, lambda p: p[1] >= y0, lambda p, q: iy(p, q, y0))
    pts = clip(pts, lambda p: p[1] <= y1, lambda p, q: iy(p, q, y1))
    if len(pts) < 3: return None
    return pts + [pts[0]]

def rnd(r, d): 
    out = []
    for p in r:
        q = [round(p[0], d), round(p[1], d)]
        if not out or out[-1] != q: out.append(q)
    return out

def polys(geom):
    if geom['type'] == 'Polygon': return [geom['coordinates']]
    if geom['type'] == 'MultiPolygon': return geom['coordinates']
    return []

def bbox_hit(ring, b):
    xs = [p[0] for p in ring]; ys = [p[1] for p in ring]
    return not (max(xs) < b[0] or min(xs) > b[2] or max(ys) < b[1] or min(ys) > b[3])

def countries(src, b, d, keep=None):
    feats = []
    for f in json.load(open(src))['features']:
        p = f['properties']
        iso = p.get('ADM0_A3') or p.get('ISO_A3') or p.get('iso_a3') or p.get('adm0_a3')
        name = p.get('NAME') or p.get('name') or p.get('ADMIN')
        out = []
        for poly in polys(f['geometry']):
            if not bbox_hit(poly[0], b): continue
            rings = []
            for i, ring in enumerate(poly):
                c = clip_ring(ring, b) if b != (-180, -90, 180, 90) else ring
                if not c: continue
                c = rnd(c, d)
                if len(c) < 4: continue
                rings.append(orient(c, i == 0))
            if rings: out.append(rings)
        if out:
            feats.append({'type': 'Feature', 'properties': {'iso': iso, 'name': name},
                          'geometry': {'type': 'MultiPolygon', 'coordinates': out}})
    return feats

def rivers(b, names, d):
    feats = []
    for f in json.load(open(NE + 'ne_10m_rivers_lake_centerlines.geojson'))['features']:
        n = f['properties'].get('name') or ''
        if n not in names: continue
        g = f['geometry']; lines = g['coordinates'] if g['type'] == 'MultiLineString' else [g['coordinates']]
        keep = [rnd(l, d) for l in lines if bbox_hit(l, b)]
        if keep: feats.append({'type': 'Feature', 'properties': {'name': n}, 'geometry': {'type': 'MultiLineString', 'coordinates': keep}})
    return feats

REGIONS = {
    'levant': ((30.0, 29.0, 42.0, 38.0), ['Litani', 'Jordan', 'Orontes']),
    'caribbean': ((-95.0, -2.0, -60.0, 27.0), []),
    'korea': ((119.0, 30.0, 136.0, 46.0), []),
}
for key, (b, rnames) in REGIONS.items():
    fc = {'type': 'FeatureCollection', 'features': countries(NE + 'ne_10m_admin_0_countries.geojson', b, 3)}
    rv = {'type': 'FeatureCollection', 'features': rivers(b, rnames, 3)}
    json.dump({'countries': fc, 'rivers': rv}, open(OUT + key + '.json', 'w'), separators=(',', ':'))
    print(key, len(fc['features']), 'countries', len(rv['features']), 'rivers')
world = {'type': 'FeatureCollection', 'features': countries(sys.argv[3], (-180, -90, 180, 90), 2)}
json.dump(world, open(OUT + 'world-110m.json', 'w'), separators=(',', ':'))
print('world', len(world['features']))
