"""Migrate local images from backend/images/ into the PostgreSQL PortfolioImage table.

Idempotent: skips any file whose filename is already recorded in PortfolioImage.altText.

Usage:
    python -m backend.database.migrate_gallery_images
"""

from __future__ import annotations

import asyncio
import base64
import mimetypes
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from prisma import Prisma

ALLOWED_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
MIME_BY_EXT = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


async def migrate_gallery_images(images_dir: Path) -> tuple[int, int]:
    if not images_dir.is_dir():
        raise FileNotFoundError(f"Images directory not found: {images_dir}")

    files = sorted(
        p for p in images_dir.iterdir()
        if p.is_file() and p.suffix.lower() in ALLOWED_EXTS
    )
    if not files:
        print(f"No image files found in {images_dir}.")
        return 0, 0

    db = Prisma()
    await db.connect()
    try:
        existing = await db.portfolioimage.find_many()
        existing_names = {
            str(row.altText or "").strip().lower()
            for row in existing
            if row.altText
        }
        max_sort = max((int(row.sortOrder or 0) for row in existing), default=0)

        inserted = 0
        skipped = 0
        for idx, file_path in enumerate(files, start=1):
            fname = file_path.name
            if fname.lower() in existing_names:
                skipped += 1
                continue

            raw_bytes = file_path.read_bytes()
            if not raw_bytes:
                skipped += 1
                continue

            ext = file_path.suffix.lower()
            content_type = MIME_BY_EXT.get(ext) or mimetypes.guess_type(fname)[0] or "image/jpeg"
            b64_data = base64.b64encode(raw_bytes).decode("ascii")
            max_sort += 1

            await db.portfolioimage.create(
                data={
                    "title": f"Angeliz Cakes Gallery #{max_sort}",
                    "altText": fname,
                    "imageData": b64_data,
                    "contentType": content_type,
                    "sortOrder": max_sort,
                    "isActive": True,
                }
            )
            inserted += 1
            if inserted % 10 == 0 or idx == len(files):
                print(f"Progress: {inserted} inserted, {skipped} skipped ({idx}/{len(files)})...")

        total_active = await db.portfolioimage.count(where={"isActive": True})
        print(f"Done! Inserted: {inserted}, Skipped: {skipped}, Total active PortfolioImage rows: {total_active}.")
        return inserted, skipped
    finally:
        if db.is_connected():
            await db.disconnect()


def main() -> int:
    backend_dir = Path(__file__).resolve().parent.parent
    load_dotenv(backend_dir / ".env")
    images_dir = backend_dir / "images"
    try:
        asyncio.run(migrate_gallery_images(images_dir))
    except Exception as exc:
        print(f"Migration failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
