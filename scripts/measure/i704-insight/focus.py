"""Print the bounding box of TalkBack's focus ring in a screenshot."""
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
w, h = im.size
px = im.load()
xs, ys = [], []
for y in range(0, h, 2):
    for x in range(0, w, 2):
        r, g, b = px[x, y]
        if 90 <= r <= 125 and 185 <= g <= 215 and 50 <= b <= 85:
            xs.append(x); ys.append(y)
print(sys.argv[1], 'focus', (min(xs), min(ys), max(xs), max(ys)) if xs else None)
