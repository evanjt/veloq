"""Send real touches to the emulator through its console, which TalkBack's touch explorer reads.

    touch.py tap X Y            touch and lift, which moves TalkBack focus under the finger
    touch.py dtap X Y           double tap, which activates the focused item
    touch.py swipe X1 Y1 X2 Y2 [MS]   a one-finger swipe, 120 ms by default
    touch.py path MS X Y X Y ...      a one-finger path through the points, for an angled gesture
"""
import os, socket, sys, time

def console():
    s = socket.create_connection(('127.0.0.1', int(os.environ.get('EMULATOR_PORT', '5554'))))
    s.recv(4096)
    token = open(os.path.expanduser('~/.emulator_console_auth_token')).read().strip()
    s.sendall(f'auth {token}\n'.encode()); time.sleep(0.1); s.recv(4096)
    return s

def send(s, x, y, down):
    s.sendall(f'event mouse {int(x)} {int(y)} 0 {1 if down else 0}\n'.encode())

def path(s, pts, ms):
    steps = 8
    send(s, *pts[0], True)
    legs = len(pts) - 1
    for i in range(legs):
        (x1, y1), (x2, y2) = pts[i], pts[i + 1]
        for k in range(1, steps + 1):
            time.sleep(ms / 1000 / (steps * legs))
            send(s, x1 + (x2 - x1) * k / steps, y1 + (y2 - y1) * k / steps, True)
    send(s, *pts[-1], False)

s = console()
cmd, a = sys.argv[1], [float(v) for v in sys.argv[2:]]
if cmd == 'tap':
    send(s, a[0], a[1], True); time.sleep(0.06); send(s, a[0], a[1], False)
elif cmd == 'dtap':
    for _ in range(2):
        send(s, a[0], a[1], True); time.sleep(0.04); send(s, a[0], a[1], False); time.sleep(0.08)
elif cmd == 'swipe':
    path(s, [(a[0], a[1]), (a[2], a[3])], a[4] if len(a) > 4 else 120)
elif cmd == 'path':
    path(s, list(zip(a[1::2], a[2::2])), a[0])
time.sleep(0.2); s.close()
