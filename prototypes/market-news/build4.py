"""Build round4.html: embed tokens, CSS, data and JS into r4/shell.html. Run from this folder: python3 build4.py"""
from pathlib import Path
r = Path(__file__).parent / 'r4'
data = (r / 'data.json').read_text().strip().replace('</', '<\\/')
out = (r / 'shell.html').read_text()
for key, val in (('__TOKENS__', (r / 'tokens.css').read_text()), ('__CSS__', (r / 'style.css').read_text()),
                 ('__JS__', (r / 'app.js').read_text()), ('__DATA__', data)):
    out = out.replace(key, val, 1)
(Path(__file__).parent / 'round4.html').write_text(out)
print('round4.html', len(out), 'bytes')
