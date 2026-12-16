import os
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

os.environ.setdefault("PRISMA_BINARY_CACHE_DIR", str(ROOT_DIR / ".prisma-cache"))

if os.environ.get("VERCEL"):
    _db_url = os.environ.get("DATABASE_URL", "").strip()
    if _db_url and "connection_limit=" not in _db_url.lower():
        _sep = "&" if "?" in _db_url else "?"
        os.environ["DATABASE_URL"] = f"{_db_url}{_sep}connection_limit=1&pool_timeout=20"

from backend.authentication.binding_authentication import app

__all__ = ["app"]
