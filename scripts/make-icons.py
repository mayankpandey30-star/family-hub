# Draws the app icons in public/icons. Run: python3 scripts/make-icons.py (needs Pillow).
from PIL import Image, ImageDraw
import os
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'icons')
os.makedirs(OUT, exist_ok=True)
SUN, INK = (21, 23, 28), (246, 246, 244)
PEOPLE = [(47, 111, 222), (214, 51, 108), (15, 155, 142), (232, 120, 12)]

def icon(size, safe):
    s = 4  # draw big, then shrink, for smooth edges
    W = size * s
    im = Image.new('RGB', (W, W), SUN)
    d = ImageDraw.Draw(im)
    pad = W * (0.2 if safe else 0.12)
    box = W - 2 * pad
    # house outline
    roof = [(pad, pad + box * 0.42), (W / 2, pad), (W - pad, pad + box * 0.42)]
    lw = int(box * 0.07)
    d.line(roof, fill=INK, width=lw, joint='curve')
    body = [pad + box * 0.12, pad + box * 0.40, W - pad - box * 0.12, W - pad]
    d.rounded_rectangle(body, radius=int(box * 0.06), outline=INK, width=lw)
    # four family dots
    r = box * 0.085
    cx0, cy0 = W / 2, pad + box * 0.71
    off = box * 0.13
    for (dx, dy), col in zip([(-1, -1), (1, -1), (-1, 1), (1, 1)], PEOPLE):
        cx, cy = cx0 + dx * off, cy0 + dy * off
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col)
    return im.resize((size, size), Image.LANCZOS)

icon(192, False).save(os.path.join(OUT, 'icon-192.png'))
icon(512, False).save(os.path.join(OUT, 'icon-512.png'))
icon(512, True).save(os.path.join(OUT, 'icon-maskable-512.png'))
icon(180, False).save(os.path.join(OUT, 'apple-touch-icon.png'))
