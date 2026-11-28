"""Small photos for the Day trips boxes in the phone layout of the Explore Kozhikode pop-up.

    python scripts/make-trip-thumbs.py <design project src/places folder>

Writes popups/trips/<name>.jpg (240x180, about 10-20 KB each).
"""
import sys
from pathlib import Path
from PIL import Image, ImageOps

TRIPS = ['kakkayam', 'wayanad', 'kariyathumpara', 'churam', 'kappad', 'thusharagiri', 'beypore', 'kadalundi']
src = Path(sys.argv[1])
out = Path(__file__).resolve().parent.parent / 'popups' / 'trips'
out.mkdir(parents=True, exist_ok=True)
for name in TRIPS:
    with Image.open(src / f'{name}.jpg') as im:
        thumb = ImageOps.fit(ImageOps.exif_transpose(im).convert('RGB'), (240, 180), Image.LANCZOS)
        thumb.save(out / f'{name}.jpg', 'JPEG', quality=72, optimize=True, progressive=True)
    print(name, (out / f'{name}.jpg').stat().st_size, 'bytes')
