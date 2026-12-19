import sys, zipfile
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
out = sys.argv[1]
import os; os.makedirs(out, exist_ok=True)
para = ("By the third week of February the orchard had gone quiet in the way it did before spring. "
        "Iris walked the rows with a flask of tea and a notebook she had stopped trying to keep neat. "
        "Her father never cut a branch without first standing back from the tree for a full minute. "
        "He said the wood told you where it wanted to be cut, and that a hurried hand would only argue with it.")
def wrap(text, width=88):
    words, lines, cur = text.split(), [], ""
    for w in words:
        if len(cur) + len(w) + 1 > width: lines.append(cur); cur = w
        else: cur = (cur + " " + w).strip()
    lines.append(cur); return lines
c = canvas.Canvas(f"{out}/quiet-orchard.pdf", pagesize=A4)
c.setTitle("The Quiet Orchard"); c.setAuthor("Elena Marsh")
W, H = A4
chapters = ["The Inventory", "Frost Dates", "The Pruning"]
page = 0
for ci, title in enumerate(chapters):
    for pg in range(2):
        page += 1
        c.setFont("Helvetica", 9); c.drawString(72, H-40, "The Quiet Orchard"); c.drawRightString(W-72, 40, str(page))
        y = H - 110
        if pg == 0:
            c.bookmarkPage(f"ch{ci}"); c.addOutlineEntry(f"Chapter {ci+1}: {title}", f"ch{ci}", level=0)
            c.setFont("Helvetica-Bold", 22); c.drawString(72, y, f"Chapter {ci+1}: {title}"); y -= 44
        c.setFont("Times-Roman", 11.5)
        for p in range(3):
            lines = wrap(f"[{title} p{pg+1}.{p+1}] " + para)
            for i, ln in enumerate(lines):
                c.drawString(72 + (18 if i == 0 else 0), y, ln); y -= 15
            y -= 9
        # sentence continuing across a page break with hyphenation
        if pg == 0:
            c.drawString(72, y, "This last paragraph continues on the next page, where the gardener finally picked up her shears and be-")
        else:
            pass
        c.showPage()
c.save()

# Scanned-like PDF: only drawings, no text
c = canvas.Canvas(f"{out}/scan.pdf", pagesize=A4)
for i in range(2):
    c.rect(72, 300, 400, 300, fill=1); c.showPage()
c.save()

# EPUB 3
ep = zipfile.ZipFile(f"{out}/tidal-cities.epub", "w")
ep.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
ep.writestr("META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
items, spine, navli = [], [], []
for i in range(1, 4):
    items.append(f'<item id="c{i}" href="text/ch{i}.xhtml" media-type="application/xhtml+xml"/>')
    spine.append(f'<itemref idref="c{i}"/>')
    navli.append(f'<li><a href="text/ch{i}.xhtml">Part {i}: Water Remembers</a></li>')
    body = f"<h1>Part {i}</h1><p>Every coastal city keeps a record of its floods, though few of them are kept where a visitor would look. Dr. Okafor spent a decade reading drainage plans.</p><div><p>Sewer maps and insurance claims tell a story about the sea that is more exact than any headline.</p><ul><li>First list item about tides.</li><li>Second item about walls.</li></ul></div><blockquote><p>The water remembers the street.</p></blockquote><p>Chapter {i} ends here with a final sentence!</p>"
    ep.writestr(f"OEBPS/text/ch{i}.xhtml", f'<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>c{i}</title></head><body>{body}</body></html>')
ep.writestr("OEBPS/nav.xhtml", '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>' + "".join(navli) + '</ol></nav></body></html>')
ep.writestr("OEBPS/content.opf", '<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">x</dc:identifier><dc:title>Notes on Tidal Cities</dc:title><dc:creator>Amara Okafor</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' + "".join(items) + '</manifest><spine>' + "".join(spine) + '</spine></package>')
ep.close()
print("ok")

# Scanned PDF with real text in the page image (no text layer), for OCR: the page is a picture of a printed page.
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.utils import ImageReader
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", 34)
lines = [
    "Notes from the Orchard",
    "",
    "The gardener kept a ledger of every frost, and each morning",
    "she wrote the temperature beside the name of the tree it touched.",
    "By the third week of February the orchard had gone quiet.",
    "Her father never cut a branch without standing back first.",
    "He said the wood told you where it wanted to be cut.",
]
img = Image.new("RGB", (1240, 1754), "white")  # A4 at 150 dpi
d = ImageDraw.Draw(img)
for i, line in enumerate(lines):
    d.text((110, 150 + i * 62), line, font=font, fill="black")
img.save("/tmp/scan-text-page.png")
c = canvas.Canvas(f"{out}/scan-text.pdf", pagesize=A4)
c.drawImage(ImageReader("/tmp/scan-text-page.png"), 0, 0, width=A4[0], height=A4[1])
c.showPage(); c.save()
print("ok scan-text")

# A three-page scanned book for OCR layout: two chapter headings in large type, a section heading in medium
# type, body text, and a blank page between the chapters (which OCR should skip and count).
big = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", 64)
mid = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", 46)
def scan_page(rows):
    im = Image.new("RGB", (1240, 1754), "white")
    dr = ImageDraw.Draw(im)
    y = 150
    for txt, f, gap in rows:
        if txt: dr.text((110, y), txt, font=f, fill="black")
        y += gap
    return im
pages = [
    scan_page([
        ("Chapter One: The Frost", big, 150),
        ("The gardener kept a ledger of every frost, and each morning", font, 62),
        ("she wrote the temperature beside the name of the tree it touched.", font, 62),
        ("By the third week of February the orchard had gone quiet.", font, 62),
        ("The pears were the last to wake, and the first to bruise.", font, 62),
    ]),
    Image.new("RGB", (1240, 1754), "white"),
    scan_page([
        ("Chapter Two: The Cutting", big, 150),
        ("Her father never cut a branch without standing back first.", font, 62),
        ("He said the wood told you where it wanted to be cut.", font, 110),
        ("Spring Work", mid, 110),
        ("In April the ladders came out of the barn again, one by one,", font, 62),
        ("and the whole family climbed into the blossom to thin it.", font, 62),
    ]),
]
c = canvas.Canvas(f"{out}/scan-book.pdf", pagesize=A4)
for n, im in enumerate(pages):
    path = f"/tmp/scan-book-{n}.png"
    im.save(path)
    c.drawImage(ImageReader(path), 0, 0, width=A4[0], height=A4[1])
    c.showPage()
c.save()
print("ok scan-book")
