import sys, re
"""Averages the 'per match' lines of tools/sim/football.sh: football.sh 20 elite | python3 tools/sim/sum.py"""
t, n, slow = {}, 0, []
for line in sys.stdin:
    if line.startswith('per match'):
        n += 1
        for k, v in re.findall(r'([#\w]+) (-?\d+\.\d+)', line): t[k] = t.get(k, 0) + float(v)
    elif line.startswith('#'):
        for k in ('still', 'stuck'):
            t['max_' + k] = max(t.get('max_' + k, 0), float(re.search(k + r' (\d+\.\d)', line)[1]))
    elif 'rror' in line: print(line.strip())
print(n, 'groups:', '  '.join(f'{k} {v if k.startswith("max") else round(v / max(n, 1), 2)}' for k, v in t.items()))
