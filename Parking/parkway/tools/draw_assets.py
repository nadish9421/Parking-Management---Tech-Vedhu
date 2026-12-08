"""Draw the original isometric parking illustration and Parkway app icons."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1] / 'parkway' / 'static'
markup = ['''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 238" fill="none">
  <defs>
    <linearGradient id="ground" x1="90" y1="159" x2="475" y2="95" gradientUnits="userSpaceOnUse"><stop stop-color="#7F70F1"/><stop offset="1" stop-color="#AA97FA"/></linearGradient>
    <linearGradient id="edge" x1="107" y1="156" x2="399" y2="196" gradientUnits="userSpaceOnUse"><stop stop-color="#5141B1"/><stop offset="1" stop-color="#6A52D0"/></linearGradient>
    <linearGradient id="purple" x1="162" y1="120" x2="325" y2="74" gradientUnits="userSpaceOnUse"><stop stop-color="#9C88F8"/><stop offset="1" stop-color="#E0D4FF"/></linearGradient>
    <linearGradient id="glass" x1="150" y1="124" x2="363" y2="111" gradientUnits="userSpaceOnUse"><stop stop-color="#4C37A0"/><stop offset="1" stop-color="#5E55A8"/></linearGradient>
    <linearGradient id="mint" x1="257" y1="172" x2="371" y2="118" gradientUnits="userSpaceOnUse"><stop stop-color="#67DEAE"/><stop offset="1" stop-color="#B9F9DB"/></linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop stop-color="#8C70FA" stop-opacity=".52"/><stop offset="1" stop-color="#927AFF" stop-opacity="0"/></radialGradient>
  </defs>
  <ellipse cx="335" cy="126" rx="231" ry="113" fill="url(#glow)"/>
  <ellipse cx="326" cy="130" rx="223" ry="84" transform="rotate(-12 326 130)" stroke="#D1C3FF" stroke-opacity=".19" stroke-dasharray="3 7"/>
  <ellipse cx="325" cy="133" rx="250" ry="100" transform="rotate(-12 325 133)" stroke="#C2AFFF" stroke-opacity=".12"/>
  <circle cx="189" cy="46" r="3.5" fill="#AE9CF8" fill-opacity=".65"/>
  <circle cx="454" cy="189" r="3" fill="#CBB9FF" fill-opacity=".8"/>
  <circle cx="117" cy="166" r="2.2" fill="#CCBBFF" fill-opacity=".7"/>
  <path d="M487 58v18m-9-9h18" stroke="#D5C6FF" stroke-linecap="round" stroke-width="2.2" stroke-opacity=".85"/>
  <path d="M156 124v13m-6.5-6.5h13" stroke="#D5C6FF" stroke-linecap="round" stroke-width="1.7" stroke-opacity=".82"/>
  <path d="M482 153v10m-5-5h10" stroke="#D5C6FF" stroke-linecap="round" stroke-width="1.5" stroke-opacity=".67"/>
''']


def p(x, y, z=0):
    return (198 + .94 * x - .78 * y, 65 + .285 * x + .415 * y - z)


def pts(points):
    return ' '.join(f'{a:.2f},{b:.2f}' for a, b in (p(*point) for point in points))


def poly(points, fill, extra=''):
    markup.append(f'<polygon points="{pts(points)}" fill="{fill}" {extra}/>')


def line(points, color, width=1, extra=''):
    markup.append(f'<polyline points="{pts(points)}" stroke="{color}" stroke-width="{width}" stroke-linejoin="round" stroke-linecap="round" {extra}/>')


# Soft base shadow, then the two raised faces and paved deck.
poly([(0, 0, -13), (308, 0, -13), (308, 113, -15), (0, 118, -15)], '#220E5E', 'opacity=".27" transform="translate(0 7)"')
poly([(0, 110, 0), (304, 110, 0), (304, 110, -11), (0, 110, -11)], 'url(#edge)')
poly([(304, 0, 0), (304, 110, 0), (304, 110, -11), (304, 0, -11)], '#4C34AE')
poly([(0, 0), (304, 0), (304, 110), (0, 110)], 'url(#ground)', 'stroke="#BCABFF" stroke-width="1.15" stroke-linejoin="round"')
line([(0, 110, -6), (304, 110, -6), (304, 0, -6)], '#AC95F6', .7, 'opacity=".34"')
poly([(0, 88), (304, 88), (304, 110), (0, 110)], '#47339C', 'opacity=".24"')
for x in range(11, 300, 36):
    line([(x, 99, .5), (x + 16, 99, .5)], '#EFEBFF', 1.3, 'opacity=".72"')
line([(8, 16, .4), (292, 16, .4)], '#EEEAFF', 1.4, 'opacity=".73"')
for x in (13, 69, 125, 181, 237, 292):
    line([(x, 16, .5), (x, 83, .5)], '#F6F1FF', 1.4, 'opacity=".85"')
# A mint outline marks the open bay.
poly([(19, 23), (63, 23), (63, 81), (19, 81)], '#B8FFE1', 'fill-opacity=".19" stroke="#B8FFE1" stroke-dasharray="4 4" stroke-width="1.5"')
line([(31, 52, 1), (38, 60, 1), (52, 42, 1)], '#D5FFE9', 2, 'opacity=".94"')
for x in (85, 198, 250):
    line([(x, 22, .8), (x + 20, 22, .8)], '#D5C7FF', 2.3, 'opacity=".93"')


def car(x, y, paint, side, highlight, glass, factor=1):
    def make(points):
        return [(x + a * factor, y + b * factor, c * factor) for a, b, c in points]

    def face(points, color, extra=''):
        poly(make(points), color, extra)

    face([(-3, 4, 0), (35, 4, 0), (40, 55, 0), (32, 66, 0), (-3, 63, 0)], '#2D226E', 'opacity=".32"')
    for near_y in (15, 47):
        face([(32, near_y, 2), (32, near_y + 8, 2), (32, near_y + 8, 8), (32, near_y, 8)], '#302769')
    shape = [(1, 2, 10), (28, 2, 10), (34, 8, 10), (35, 50, 10), (29, 59, 10), (4, 59, 10), (-1, 52, 10), (-1, 8, 10)]
    face([shape[2], shape[3], shape[4], (29, 59, 3), (35, 50, 3), (34, 8, 3)], side)
    face([shape[4], shape[5], shape[6], (-1, 52, 3), (4, 59, 3), (29, 59, 3)], side)
    face(shape, paint, f'stroke="{highlight}" stroke-opacity=".73" stroke-width=".6"')
    face([(7, 11, 10), (26, 11, 10), (26, 21, 18), (7, 21, 18)], glass)
    face([(26, 11, 10), (31, 14, 10), (31, 43, 10), (26, 36, 18), (26, 21, 18)], glass)
    face([(7, 21, 18), (26, 21, 18), (26, 36, 18), (7, 36, 18)], paint, f'stroke="{highlight}" stroke-width=".7"')
    face([(7, 36, 18), (26, 36, 18), (28, 46, 10), (5, 46, 10)], glass, 'opacity=".93"')
    line(make([(5, 54, 10.7), (10, 56, 10.7)]), '#FAEFFF', 2, 'opacity=".95"')
    line(make([(24, 56, 10.7), (29, 54, 10.7)]), '#FAEFFF', 2, 'opacity=".95"')
    line(make([(8, 51, 10.7), (24, 51, 10.7)]), highlight, .8, 'opacity=".78"')
    line(make([(10, 29, 18.5), (23, 29, 18.5)]), highlight, .7, 'opacity=".7"')
    line(make([(31, 22, 10), (35, 23, 10)]), highlight, 1.5)


car(81, 22, 'url(#purple)', '#6954CB', '#EBDDFF', 'url(#glass)', .96)
car(192, 23, 'url(#mint)', '#31967F', '#DEFFEF', '#316B82', .95)

# Tall enamel parking sign over the open bay.
markup.append('''<ellipse cx="222" cy="86" rx="19" ry="5" fill="#372782" fill-opacity=".31"/>
<path d="M219 85V55" stroke="#A791FC" stroke-width="6" stroke-linecap="round"/>
<path d="M217.5 84.5V55" stroke="#DBCFFF" stroke-width="1.3" stroke-linecap="round"/>
<g transform="rotate(-8 217 39)">
  <rect x="197" y="17" width="45" height="45" rx="12" fill="#5C43C4"/>
  <rect x="193" y="14" width="45" height="45" rx="12" fill="#DACEFF" stroke="#F0EAFF" stroke-width="1.2"/>
  <rect x="197" y="18" width="37" height="37" rx="9" fill="#8369ED" stroke="#B6A3FB"/>
  <path d="M211 47V26h6.4c4.4 0 6.7 2.4 6.7 6s-2.4 6-6.7 6H211" stroke="#FBF8FF" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
</g>
<g transform="translate(399 38)">
  <rect x="2" y="3" width="38" height="38" rx="13" fill="#2E1D83" fill-opacity=".34"/>
  <rect width="38" height="38" rx="13" fill="#A8F3D0" stroke="#D4FFEA" stroke-width="1.1"/>
  <path d="m11.5 19 5.4 5.2L27 14" stroke="#257552" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>
</g>
</svg>''')
(ROOT / 'parking-hero.svg').write_text(''.join(markup))

LOGO = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none"><rect width="48" height="48" rx="13" fill="#5743E3"/><path d="M17 34V15.5h8.4a6 6 0 0 1 0 12H17" stroke="#FFF" stroke-width="3.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M32 32.5h4m-2-2v4" stroke="#C6BAFF" stroke-width="1.6" stroke-linecap="round"/></svg>'''
(ROOT / 'logo.svg').write_text(LOGO)

# PNGs include a safe zone for OS masking.
for size, name in [(192, 'icon-192.png'), (512, 'icon-512.png'), (512, 'icon-maskable.png')]:
    scale = size * 3 / 48
    maskable = 'maskable' in name
    image = Image.new('RGB' if maskable else 'RGBA', (size * 3, size * 3), '#5743E3' if maskable else (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    def coords(*values): return tuple(round(i * scale) for i in values)
    if not maskable:
        draw.rounded_rectangle(coords(0, 0, 47.95, 47.95), radius=round(12 * scale), fill='#5743E3')
    draw.line(coords(17.5, 33.2, 17.5, 15.6, 25.3, 15.6), fill='white', width=round(3.4 * scale), joint='curve')
    draw.arc(coords(19, 15.6, 31, 27.2), -90, 90, fill='white', width=round(3.4 * scale))
    draw.line(coords(17.5, 27.2, 25.5, 27.2), fill='white', width=round(3.4 * scale))
    draw.ellipse(coords(15.82, 31.5, 19.18, 34.86), fill='white')
    draw.line(coords(32, 32.5, 36, 32.5), fill='#C6BAFF', width=round(1.6 * scale))
    draw.line(coords(34, 30.5, 34, 34.5), fill='#C6BAFF', width=round(1.6 * scale))
    image.resize((size, size), Image.Resampling.LANCZOS).save(ROOT / name)
