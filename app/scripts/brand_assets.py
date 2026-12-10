r"""Rebuild the app's brand images from the designer's logo PDF.

    python -m venv .brandenv; .brandenv\Scripts\pip install pymupdf pillow
    .brandenv\Scripts\python scripts/brand_assets.py "C:\path	o\Gigssy logo.pdf" assets/images

Writes icon.png, adaptive-icon.png, splash-icon.png, logo-mark.png, wordmark.png.
The PDF (3 Dec 2026) holds one 3600x1920 picture; the pixel boxes below (ICON, TICKET,
the lockup card) are measured on that sheet. A new sheet with a different layout needs new
boxes; a vector (SVG) logo from the designer would make this script unnecessary.
Note: the committed wordmark.png was trimmed once more by hand (8 px less padding).
"""
import sys
from collections import deque

import pymupdf
from PIL import Image

pdf, out = sys.argv[1], sys.argv[2]
doc = pymupdf.open(pdf)
xref = doc[0].get_images(full=True)[0][0]
pix = pymupdf.Pixmap(doc, xref)
if pix.alpha or pix.n > 3:
    pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
im = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)

# ---- step 1: icons, splash, first-pass wordmark ------------------------------------------
NAVY = (0x16, 0x21, 0x3D)
ICON = (468, 496, 1246, 1272)          # navy app-icon square in the sheet
TICKET = (615, 723, 1101, 1045)        # ticket inside it
tcx, tcy = (TICKET[0] + TICKET[2]) / 2, (TICKET[1] + TICKET[3]) / 2
tw = TICKET[2] - TICKET[0]

def ticket_square(side):
    """A square crop centred on the ticket; its edges are pure navy (inside the icon)."""
    h = side / 2
    return im.crop((round(tcx - h), round(tcy - h), round(tcx + h), round(tcy + h)))

def on_navy(size, ticket_frac):
    """Navy square canvas with the ticket at `ticket_frac` of the width (seamless paste)."""
    inner = ticket_square(606)                      # 606 px stays inside the rounded icon
    scale = (size * ticket_frac) / tw
    inner = inner.resize((round(606 * scale),) * 2, Image.LANCZOS)
    canvas = Image.new("RGB", (size, size), NAVY)
    canvas.paste(inner, ((size - inner.width) // 2, (size - inner.height) // 2))
    return canvas

# iOS / store icon: full square, the OS rounds the corners. Same proportion as the design.
on_navy(1024, 0.625).save(f"{out}/icon.png")
# Android adaptive icon foreground: launchers crop to a circle/squircle using the middle
# ~66%, so the ticket is smaller to stay inside that safe zone.
on_navy(1024, 0.50).save(f"{out}/adaptive-icon.png")
# Splash: the ticket on navy, shown at 200 dp on a navy background.
on_navy(768, 0.80).save(f"{out}/splash-icon.png")

# In-app logo mark: the rounded navy icon with transparent corners (white turned to alpha).
mark = im.crop(ICON).convert("RGBA")
px = mark.load()
navy_avg = sum(NAVY) / 3
for y in range(mark.height):
    for x in range(mark.width):
        r, g, b, _ = px[x, y]
        avg = (r + g + b) / 3
        near_edge = min(x, y, mark.width - 1 - x, mark.height - 1 - y) < mark.width * 0.3
        if near_edge and avg > navy_avg + 8 and abs(r - g) < 12 and abs(g - b) < 12 and avg > 200 - 0:
            # white card background (or its blend with navy at the rounded edge)
            a = max(0.0, min(1.0, (255 - avg) / (255 - navy_avg)))
            px[x, y] = (*NAVY, round(a * 255))
mark.resize((288, 288), Image.LANCZOS).save(f"{out}/logo-mark.png")

# Wordmark "Gigssy" from the light lockup: navy text on white -> navy text on transparent.
card = (1766, 380, 2984, 714)
reg = im.crop(card)
w, h = reg.size
rp = reg.load()
dark_cols = [x for x in range(w) if any(sum(rp[x, y]) < 400 for y in range(0, h, 2))]
# the icon is the first dark run; the wordmark starts after the first gap > 20 px
runs, start, prev = [], dark_cols[0], dark_cols[0]
for x in dark_cols[1:]:
    if x - prev > 20:
        runs.append((start, prev)); start = x
    prev = x
runs.append((start, prev))
wx0, wx1 = runs[1][0], runs[-1][1]
rows = [y for y in range(h) if any(sum(rp[x, y]) < 400 for x in range(wx0, wx1 + 1, 2))]
# the tagline is the last run of rows after a vertical gap
runs_y, s, p = [], rows[0], rows[0]
for y in rows[1:]:
    if y - p > 12:
        runs_y.append((s, p)); s = y
    p = y
runs_y.append((s, p))
wy0, wy1 = runs_y[0][0], runs_y[-2][1] if len(runs_y) > 1 else runs_y[0][1]
word = reg.crop((wx0 - 6, wy0 - 6, wx1 + 7, wy1 + 7)).convert("RGBA")
wp = word.load()
for y in range(word.height):
    for x in range(word.width):
        r, g, b, _ = wp[x, y]
        a = max(0.0, min(1.0, (255 - (r + g + b) / 3) / (255 - navy_avg)))
        wp[x, y] = (*NAVY, round(a * 255))
word.save(f"{out}/wordmark.png")
print("icon runs", runs, "wordmark rows", runs_y, "wordmark size", word.size)
for n in ("icon", "adaptive-icon", "splash-icon", "logo-mark", "wordmark"):
    i = Image.open(f"{out}/{n}.png"); print(n, i.size, i.mode)

# ---- step 2: logo mark with transparent corners, clean wordmark -------------------------
NAVY = (0x16, 0x21, 0x3D); navy_avg = sum(NAVY) / 3
ICON = (468, 496, 1246, 1272)

# --- logo mark: only the white OUTSIDE the rounded square becomes transparent ----------
pad = 6
crop = im.crop((ICON[0] - pad, ICON[1] - pad, ICON[2] + pad, ICON[3] + pad))
W, H = crop.size
p = crop.load()
def light(c): return sum(c) / 3 > 200 and max(c) - min(c) < 14   # white card bg
outside = [[False] * W for _ in range(H)]
q = deque([(0, 0), (W - 1, 0), (0, H - 1), (W - 1, H - 1)])
for x, y in q: outside[y][x] = True
while q:
    x, y = q.popleft()
    for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
        if 0 <= nx < W and 0 <= ny < H and not outside[ny][nx] and light(p[nx, ny]):
            outside[ny][nx] = True; q.append((nx, ny))
mark = crop.convert("RGBA"); mp = mark.load()
for y in range(H):
    for x in range(W):
        if outside[y][x]:
            mp[x, y] = (*NAVY, 0)
        elif any(0 <= x + dx < W and 0 <= y + dy < H and outside[y + dy][x + dx]
                 for dx in (-2, -1, 0, 1, 2) for dy in (-2, -1, 0, 1, 2)):
            # anti-aliased rim: navy blended with white -> navy with partial alpha
            r, g, b, _ = mp[x, y]
            a = max(0.0, min(1.0, (255 - (r + g + b) / 3) / (255 - navy_avg)))
            mp[x, y] = (*NAVY, round(a * 255))
mark = mark.crop(mark.getchannel("A").point(lambda v: 255 if v > 0 else 0).getbbox())
mark.resize((288, 288), Image.LANCZOS).save(f"{out}/logo-mark.png")

# --- wordmark: drop faint pixels (card border, paper tint), trim -----------------------
w = Image.open(f"{out}/wordmark.png"); wp = w.load()
for y in range(w.height):
    for x in range(w.width):
        r, g, b, a = wp[x, y]
        if a < 40: wp[x, y] = (r, g, b, 0)
bb = w.getchannel("A").point(lambda v: 255 if v > 120 else 0).getbbox()
# the stray border is a thin full-height column at the far right: cut the bbox before it
cols = [x for x in range(bb[0], bb[2]) if sum(1 for y in range(w.height) if wp[x, y][3] > 120) > 0]
runs, s, prev = [], cols[0], cols[0]
for x in cols[1:]:
    if x - prev > 15: runs.append((s, prev)); s = x
    prev = x
runs.append((s, prev))
x1 = runs[0][1] if len(runs) > 1 and runs[-1][1] - runs[-1][0] < 12 else bb[2]
if len(runs) > 1 and runs[-1][1] - runs[-1][0] < 12:
    x1 = max(r[1] for r in runs[:-1])
w = w.crop((max(bb[0] - 4, 0), max(bb[1] - 4, 0), x1 + 5, min(bb[3] + 4, w.height)))
w.save(f"{out}/wordmark.png")
print("runs", runs, "wordmark", w.size, "mark", mark.size)
