# -*- coding: utf-8 -*-
"""
生成扩展图标（16/48/128 PNG），不依赖 Pillow 等第三方库。
纯标准库手写 PNG：深墨蓝圆角底 + 米色摊开书页，与界面里的 book 图标同一语言。
4 倍超采样做抗锯齿。可重复运行：python tools/make_icons.py
"""
import os
import struct
import zlib

BG = (34, 54, 79)          # 深墨蓝
BG_BOTTOM = (20, 34, 53)   # 轻微纵向渐变，增加体积感
FG = (247, 244, 234, 255)     # 米色书页
LINE = (34, 54, 79, 255)      # 页内文字线（与底色一致）
SS = 4                   # 超采样倍数


def rounded_rect_mask(size, radius):
    m = [[False] * size for _ in range(size)]
    r2 = radius * radius
    for y in range(size):
        for x in range(size):
            cx = min(x, size - 1 - x)
            cy = min(y, size - 1 - y)
            if cx < radius and cy < radius:
                if (radius - cx) ** 2 + (radius - cy) ** 2 > r2:
                    continue
            m[y][x] = True
    return m


def fill_polygon(px, size, pts, color):
    """扫描线填充多边形（pts 为单位坐标 0~1）。"""
    n = len(pts)
    ys = [p[1] for p in pts]
    for y in range(int(min(ys) * size) - 1, int(max(ys) * size) + 2):
        if y < 0 or y >= size:
            continue
        yc = (y + 0.5) / size
        xs = []
        for i in range(n):
            (x0, y0), (x1, y1) = pts[i], pts[(i + 1) % n]
            if (y0 <= yc < y1) or (y1 <= yc < y0):
                xs.append(x0 + (yc - y0) * (x1 - x0) / (y1 - y0))
        xs.sort()
        for i in range(0, len(xs) - 1, 2):
            for x in range(int(xs[i] * size) - 1, int(xs[i + 1] * size) + 2):
                if 0 <= x < size:
                    px[y][x] = color


def fill_segment(px, size, p0, p1, thickness, color):
    x0, y0 = p0[0] * size, p0[1] * size
    x1, y1 = p1[0] * size, p1[1] * size
    vx, vy = x1 - x0, y1 - y0
    length2 = vx * vx + vy * vy or 1.0
    half = thickness * size / 2.0
    for y in range(max(0, int(min(y0, y1) - half - 1)), min(size, int(max(y0, y1) + half + 2))):
        for x in range(max(0, int(min(x0, x1) - half - 1)), min(size, int(max(x0, x1) + half + 2))):
            t = max(0.0, min(1.0, ((x - x0) * vx + (y - y0) * vy) / length2))
            if (x - (x0 + t * vx)) ** 2 + (y - (y0 + t * vy)) ** 2 <= half * half:
                px[y][x] = color


def draw_book(px, size, detail):
    ox, oyt, oyb, cyt, cyb = 0.19, 0.25, 0.71, 0.33, 0.78
    left = [(ox, oyt), (0.5, cyt), (0.5, cyb), (ox, oyb)]
    right = [(1 - x, y) for x, y in left]
    fill_polygon(px, size, left, FG)
    fill_polygon(px, size, right, FG)
    if not detail:
        return
    # 页内文字线：与页面上沿平行
    for off in (0.09, 0.16):
        for x in (0.25, 0.33):
            ya = oyt + (cyt - oyt) * (x - ox) / (0.5 - ox)
            fill_segment(px, size, (x, ya + off), (x + 0.065, ya + off + 0.0147), 0.026, LINE)
            fill_segment(px, size, (1 - x, ya + off), (1 - x - 0.065, ya + off + 0.0147), 0.026, LINE)
    # 书脊阴影
    fill_segment(px, size, (0.5, cyt), (0.5, cyb), 0.022, (214, 208, 190, 255))


def render(size):
    big = size * SS
    px = [[None] * big for _ in range(big)]
    mask = rounded_rect_mask(big, big * 0.235)
    for y in range(big):
        t = y / float(big)
        c = tuple(int(BG[i] * (1 - t) + BG_BOTTOM[i] * t) for i in range(3))
        for x in range(big):
            if mask[y][x]:
                px[y][x] = (c[0], c[1], c[2], 255)
    draw_book(px, big, detail=(size > 16))

    out = [[(0, 0, 0, 0)] * size for _ in range(size)]
    for y in range(size):
        for x in range(size):
            r = g = b = a = 0
            for dy in range(SS):
                for dx in range(SS):
                    p = px[y * SS + dy][x * SS + dx]
                    if p is None:
                        continue
                    r += p[0]
                    g += p[1]
                    b += p[2]
                    a += p[3]
            if a:
                n = a
                out[y][x] = (r * 255 // n, g * 255 // n, b * 255 // n, n // (SS * SS))
    return out


def write_png(path, px):
    size = len(px)
    raw = bytearray()
    for row in px:
        raw.append(0)
        for p in row:
            raw.extend(p)

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)
    return len(png)


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = os.path.join(root, "icons")
    os.makedirs(out, exist_ok=True)
    for s in (16, 48, 128):
        p = os.path.join(out, "icon%d.png" % s)
        print("%s %d bytes" % (p, write_png(p, render(s))))


if __name__ == "__main__":
    main()
