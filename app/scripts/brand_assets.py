r"""Build every Gigssy logo file (app, admin, website) from the final logo of 1 Jan 2027.

    cd D:\Gigssy_Architecture_Bundle\gigssy_bundle
    backend\.venv\Scripts\python app\scripts\brand_assets.py

The ticket icon is drawn here from its outlines, so it is sharp at every size (and written as
SVG to brand/). The "Gigssy" lettering is cut from brand/gigssy-logo-final.webp. Needs Pillow only.
"""

import re
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
BRAND = ROOT / "brand"
APP = ROOT / "app/assets/images"
ADMIN = ROOT / "admin"
SITE = ROOT / "website"

BLUE, ORANGE, CREAM = "#003B99", "#FD930C", "#FFFCEE"

# Outlines traced from the owner's picture. Every "A" is a quarter circle.
TICKET = (
    "M407 411 H1084 V1148 H407 A130 130 0 0 1 277 1018 V900 Q277 876 300 867 "
    "C337 852 361 820 361 780 C361 740 337 707 300 692 Q277 683 277 660 V541 A130 130 0 0 1 407 411 Z"
)
STUB = (
    "M1084 411 H1202 A130 130 0 0 1 1332 541 V660 Q1332 685 1309 692 C1270 703 1244 740 1244 780 "
    "C1244 820 1270 856 1309 868 Q1332 875 1332 900 V1018 A130 130 0 0 1 1202 1148 H1084 Z"
)
G_BLUE = (
    "M590 497 H915 A55 55 0 0 1 970 552 V580 A55 55 0 0 1 915 635 H657 A55 55 0 0 0 602 690 V834 "
    "A55 55 0 0 0 657 889 H757 A27 27 0 0 1 784 916 V1016 Q784 1028 772 1028 H590 A115 115 0 0 1 475 913 "
    "V808 Q475 791 490 784 C503 777 512 765 512 748 C512 731 503 718 490 711 Q475 704 475 687 V612 "
    "A115 115 0 0 1 590 497 Z"
)
G_ORANGE = (
    "M765 703 H912 A60 60 0 0 1 972 763 V925 A103 103 0 0 1 869 1028 H835 Q817 1028 817 1010 V865 "
    "A25 25 0 0 0 792 840 H765 A42 42 0 0 1 723 798 V745 A42 42 0 0 1 765 703 Z"
)
CENTRE = (804.5, 779.5)  # middle of the ticket
TICKET_W = 1055
SIDE = 1487  # the blue square around it
CORNER = 350 / SIDE
SS = 4  # draw this much larger, then shrink: smooth edges


def outline(path: str) -> list[tuple[float, float]]:
    """SVG path -> points."""
    pts: list[tuple[float, float]] = []
    x = y = 0.0

    def curve(x1: float, y1: float, x2: float, y2: float, x3: float, y3: float) -> None:
        for i in range(1, 41):
            t = i / 40
            a, b, c, d = (1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t**3
            pts.append((a * x + b * x1 + c * x2 + d * x3, a * y + b * y1 + c * y2 + d * y3))

    for cmd, args in re.findall(r"([MHVCQAZ])([^MHVCQAZ]*)", path):
        n = [float(v) for v in args.split()]
        if cmd == "M":
            x, y = n
            pts.append((x, y))
        elif cmd == "H":
            x = n[0]
            pts.append((x, y))
        elif cmd == "V":
            y = n[0]
            pts.append((x, y))
        elif cmd == "C":
            curve(*n)
            x, y = n[4:]
        elif cmd == "Q":
            qx, qy, ex, ey = n
            curve(
                x + (qx - x) * 2 / 3,
                y + (qy - y) * 2 / 3,
                ex + (qx - ex) * 2 / 3,
                ey + (qy - ey) * 2 / 3,
                ex,
                ey,
            )
            x, y = ex, ey
        elif cmd == "A":
            sweep, ex, ey = n[4:]
            cx, cy = ex, y  # the corner this quarter circle rounds off
            turn = (cx - x) * (ey - cy) - (cy - y) * (ex - cx)
            if (turn > 0) != (sweep == 1):
                cx, cy = x, ey
            k = 0.5523
            curve(
                x + (cx - x) * k, y + (cy - y) * k, ex + (cx - ex) * k, ey + (cy - ey) * k, ex, ey
            )
            x, y = ex, ey
    return pts


def shape(path: str, size: int, share: float) -> Image.Image:
    """Mask of one outline on a size x size square, the ticket taking `share` of the width."""
    big = size * SS
    s = big * share / TICKET_W
    m = Image.new("L", (big, big), 0)
    ImageDraw.Draw(m).polygon(
        [((x - CENTRE[0]) * s + big / 2, (y - CENTRE[1]) * s + big / 2) for x, y in outline(path)],
        fill=255,
    )
    return m


def ticket(size: int, share: float, background: str | None, rounded: bool = False) -> Image.Image:
    big = size * SS
    im = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    if background:
        ImageDraw.Draw(im).rounded_rectangle(
            (0, 0, big - 1, big - 1), CORNER * big if rounded else 0, fill=background
        )
    for path, colour in ((TICKET, CREAM), (STUB, ORANGE), (G_BLUE, BLUE), (G_ORANGE, ORANGE)):
        im.paste(colour, (0, 0), shape(path, size, share))
    im = im.resize((size, size), Image.Resampling.LANCZOS)
    return im if rounded or not background else im.convert("RGB")


def one_colour(size: int, share: float) -> Image.Image:
    """White ticket with the G cut out: Android tints it (status bar, themed icons)."""
    mask = ImageChops.lighter(shape(TICKET, size, share), shape(STUB, size, share))
    for path in (G_BLUE, G_ORANGE):
        mask = ImageChops.subtract(mask, shape(path, size, share))
    big = size * SS
    tear = big / 2 + (1084 - CENTRE[0]) * big * share / TICKET_W
    half = big * share * 0.014
    ImageDraw.Draw(mask).rectangle((tear - half, 0, tear + half, big), fill=0)
    im = Image.new("RGBA", (size, size), (255, 255, 255, 0))
    im.putalpha(mask.resize((size, size), Image.Resampling.LANCZOS))
    return im


def wordmark() -> Image.Image:
    """The lettering: blue on transparent, edges cleaned."""
    r = (
        Image.open(BRAND / "gigssy-logo-final.webp")
        .convert("RGB")
        .crop((930, 222, 1385, 372))
        .getchannel("R")
    )
    r = r.resize((r.width * 6, r.height * 6), Image.Resampling.LANCZOS).filter(
        ImageFilter.GaussianBlur(4)
    )
    alpha = r.point(lambda v: max(0, min(255, round((128 - v) * 4 + 128))))
    alpha = alpha.crop(alpha.getbbox())
    alpha = alpha.resize((900, round(900 * alpha.height / alpha.width)), Image.Resampling.LANCZOS)
    im = Image.new("RGBA", alpha.size, BLUE)
    im.putalpha(alpha)
    return im


def svg(square: bool) -> str:
    x0, y0 = CENTRE[0] - SIDE / 2, CENTRE[1] - SIDE / 2
    box = f"{x0} {y0} {SIDE} {SIDE}" if square else "277 411 1055 737"
    parts = (
        [f'<rect x="{x0}" y="{y0}" width="{SIDE}" height="{SIDE}" rx="350" fill="{BLUE}"/>']
        if square
        else []
    )
    for path, colour in ((TICKET, CREAM), (STUB, ORANGE), (G_BLUE, BLUE), (G_ORANGE, ORANGE)):
        parts.append(f'<path fill="{colour}" d="{path}"/>')
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}">\n  '
        + "\n  ".join(parts)
        + "\n</svg>\n"
    )


def main() -> None:
    share = TICKET_W / SIDE
    mark, word = ticket(288, share, BLUE, rounded=True), wordmark()

    ticket(1024, share, BLUE).save(APP / "icon.png")
    ticket(1024, 0.50, BLUE).save(APP / "adaptive-icon.png")  # inside Android's safe circle
    one_colour(1024, 0.50).save(APP / "monochrome-icon.png")
    one_colour(96, 0.96).save(APP / "notification-icon.png")
    ticket(768, 0.80, BLUE).save(APP / "splash-icon.png")
    for folder in (APP, ADMIN / "src/assets", SITE / "src/assets"):
        mark.save(folder / "logo-mark.png")
        word.save(folder / "wordmark.png", optimize=True)
    for folder in (ADMIN / "public", SITE / "public"):
        ticket(96, share, BLUE, rounded=True).save(folder / "favicon.png")
        ticket(180, share, BLUE).save(folder / "apple-touch-icon.png")

    # The picture shown when somebody shares the website: only its logo row is replaced.
    card = Image.open(SITE / "public/share.png").convert("RGB")
    card.paste(card.getpixel((20, 20)), (60, 50, 700, 160))
    small = ticket(92, share, BLUE, rounded=True)
    card.paste(small, (72, 60), small)
    name = word.resize((178, round(178 * word.height / word.width)), Image.Resampling.LANCZOS)
    card.paste(name, (184, 60 + (92 - name.height) // 2 + 4), name)
    card.save(SITE / "public/share.png", optimize=True)

    (BRAND / "logo-mark.svg").write_text(svg(True), encoding="utf-8", newline="\n")
    (BRAND / "ticket.svg").write_text(svg(False), encoding="utf-8", newline="\n")
    print("wordmark", word.size)


if __name__ == "__main__":
    main()
