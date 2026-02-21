#!/usr/bin/env python3
"""
Generate Hanabira extension icons — 花 kanji in a circle.
"""

import os

os.makedirs("icons", exist_ok=True)

try:
    from PIL import Image, ImageDraw, ImageFont

    def create_icon(size):
        img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)

        # ── Orange rounded-rectangle background ──
        pad = max(1, size // 20)
        radius = max(2, size // 4)
        draw.rounded_rectangle([pad, pad, size - pad, size - pad], radius=radius, fill=(251, 146, 60, 255))

        # ── 花 kanji ──
        font_size = int(size * 0.62)
        try:
            # Try common CJK fonts on Linux
            for font_path in [
                "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
                "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
                "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
                "/usr/share/fonts/google-noto-cjk/NotoSansCJK-Bold.ttc",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                "/usr/share/fonts/TTF/NotoSansCJK-Bold.ttc",
            ]:
                if os.path.exists(font_path):
                    font = ImageFont.truetype(font_path, font_size)
                    break
            else:
                font = ImageFont.load_default()
        except Exception:
            font = ImageFont.load_default()

        bbox = draw.textbbox((0, 0), "花", font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        tx = (size - tw) // 2 - bbox[0]
        ty = (size - th) // 2 - bbox[1]
        draw.text((tx, ty), "花", fill=(255, 255, 255, 255), font=font)

        img.save(f"icons/icon{size}.png")
        print(f"  Created icons/icon{size}.png ({size}×{size})")

    print("Generating Hanabira icons …")
    for s in [16, 48, 128]:
        create_icon(s)
    print("Done ✓")

except ImportError:
    import struct
    import zlib

    print("Pillow not installed — creating solid orange rounded-rect fallback PNGs.")

    def create_png(size, filename):
        pad = max(1, size // 20)
        radius = max(2, size // 4)
        raw = b""
        for y in range(size):
            raw += b"\x00"
            for x in range(size):
                # Check if pixel is inside the rounded rectangle
                inside = False
                if pad <= x < size - pad and pad <= y < size - pad:
                    # Inner region without corners
                    rx = min(x - pad, size - pad - 1 - x)
                    ry = min(y - pad, size - pad - 1 - y)
                    if rx >= radius or ry >= radius:
                        inside = True
                    elif (rx - radius) ** 2 + (ry - radius) ** 2 <= radius ** 2:
                        inside = True
                if inside:
                    raw += bytes([251, 146, 60, 255])
                else:
                    raw += bytes([0, 0, 0, 0])

        def chunk(ctype, data):
            c = ctype + data
            return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

        ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
        with open(filename, "wb") as f:
            f.write(b"\x89PNG\r\n\x1a\n")
            f.write(chunk(b"IHDR", ihdr))
            f.write(chunk(b"IDAT", zlib.compress(raw)))
            f.write(chunk(b"IEND", b""))

    for s in [16, 48, 128]:
        create_png(s, f"icons/icon{s}.png")
        print(f"  Created icons/icon{s}.png ({s}×{s})")
    print("Done ✓ (install Pillow for kanji rendering: pip install Pillow)")
