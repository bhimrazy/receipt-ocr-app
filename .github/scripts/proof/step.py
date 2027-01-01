# prints the upload step's script from a production.yml
import sys,re
s=open(sys.argv[1]).read(); i=s.index('- name: Upload source maps to Sentry'); i=s.index('run: |\n',i)+7
out=[]
for l in s[i:].split('\n'):
    if l.strip() and not l.startswith(' '*10): break
    out.append(l[10:])
print('\n'.join(out))
