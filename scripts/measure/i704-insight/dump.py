"""Print the accessibility nodes beside the sheet frame from a uiautomator dump."""
import sys, xml.etree.ElementTree as ET
root = ET.parse(sys.argv[1]).getroot()
def find(n):
    for c in n:
        if c.attrib.get('resource-id') == 'sheet-frame': return n
        r = find(c)
        if r is not None: return r
frame = find(root)
if frame is None: sys.exit('no sheet-frame')
def walk(n, d=0):
    a = n.attrib
    flags = [k for k in ('clickable', 'focusable', 'scrollable') if a.get(k) == 'true']
    if a.get('resource-id') or a.get('text') or a.get('content-desc') or flags:
        print(' ' * d + a.get('class', '').split('.')[-1], a.get('resource-id'), repr(a.get('text')), repr(a.get('content-desc')), ','.join(flags), a.get('bounds'))
    for c in n: walk(c, d + 1)
walk(frame)
