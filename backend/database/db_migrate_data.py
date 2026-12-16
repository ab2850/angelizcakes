"""Lossless PostgreSQL data export & restore utility using Prisma.

Usage:
  Export from current DATABASE_URL (loaded from backend/.env):
    python backend/database/db_migrate_data.py export --out backups/angeliz_db_backup.json

  Restore into another PostgreSQL database (after `prisma db push` on target DB):
    python backend/database/db_migrate_data.py restore --in backups/angeliz_db_backup.json --target-url "$env:NEW_DATABASE_URL"
    # Or update DATABASE_URL in backend/.env and omit --target-url:
    python backend/database/db_migrate_data.py restore --in backups/angeliz_db_backup.json
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from prisma import Prisma

REPO_ROOT = Path(__file__).resolve().parents[2]
ENV_PATH = REPO_ROOT / "backend" / ".env"

# Tables ordered strictly by foreign-key dependencies (parents before children).
TABLES_IN_FK_ORDER: list[str] = [
    "SuperAdmin",
    "Admin",
    "Branch",
    "Customer",
    "Promotion",
    "PortfolioImage",
    "CustomizationOption",
    "CateringPackage",
    "SystemSetting",
    "TrustedDevice",
    "InternalMessage",
    "AuditLog",
    "ProductCategory",
    "BranchSettings",
    "BranchDailyReport",
    "GoogleAccount",
    "StaffMember",
    "Inquiry",
    "CateringBooking",
    "Conversation",
    "SupportTicket",
    "Notification",
    "Order",
    "Product",
    "BranchTimeSlot",
    "CustomCakeRequest",
    "StaffShift",
    "ConversationMessage",
    "SupportTicketReply",
    "SupportTicketAttachment",
    "PaymentAttempt",
    "CustomerFeedback",
    "BranchInventory",
    "ProductImage",
    "InventoryLot",
    "CustomCakeReferenceImage",
    "OrderItem",
]

SERIAL_ID_TABLES: list[str] = [
    "SuperAdmin",
    "Admin",
    "Branch",
    "Customer",
    "Promotion",
    "PortfolioImage",
    "TrustedDevice",
    "InternalMessage",
    "AuditLog",
    "ProductCategory",
    "BranchSettings",
    "BranchDailyReport",
    "GoogleAccount",
    "Order",
    "Product",
    "CustomCakeRequest",
    "ConversationMessage",
    "SupportTicketReply",
    "SupportTicketAttachment",
    "PaymentAttempt",
    "BranchInventory",
    "ProductImage",
    "CustomCakeReferenceImage",
    "OrderItem",
]

HEAVY_BLOB_TABLES = {
    "ProductImage",
    "PortfolioImage",
    "CustomCakeReferenceImage",
    "SupportTicketAttachment",
}


def _quote_ident(name: str) -> str:
    if name not in TABLES_IN_FK_ORDER:
        raise ValueError(f"Unsupported table name: {name}")
    return f'"{name}"'


async def export_database(out_path: Path, source_url: str | None = None) -> None:
    if source_url:
        os.environ["DATABASE_URL"] = source_url
    if not os.environ.get("DATABASE_URL"):
        raise RuntimeError("DATABASE_URL is not set. Check backend/.env or pass --source-url.")

    client = Prisma()
    await client.connect()
    try:
        tables_data: dict[str, list[dict]] = {}
        total_rows = 0
        print("Exporting tables from PostgreSQL...")
        for table in TABLES_IN_FK_ORDER:
            qname = _quote_ident(table)
            raw_rows = await client.query_raw(
                f"SELECT row_to_json(t)::text AS row_json FROM {qname} t"
            )
            parsed_rows = [json.loads(r["row_json"]) for r in raw_rows if r.get("row_json")]
            tables_data[table] = parsed_rows
            total_rows += len(parsed_rows)
            if parsed_rows:
                print(f"  {table}: {len(parsed_rows)} row(s)")

        backup = {
            "formatVersion": 1,
            "exportedAt": datetime.now(timezone.utc).isoformat(),
            "tableOrder": TABLES_IN_FK_ORDER,
            "rowCounts": {t: len(rows) for t, rows in tables_data.items()},
            "tables": tables_data,
        }
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(backup, ensure_ascii=False, indent=2), encoding="utf-8")
        size_kb = out_path.stat().st_size / 1024
        print(f"\nExport complete: {total_rows} total rows across {len(TABLES_IN_FK_ORDER)} tables.")
        print(f"Saved to: {out_path} ({size_kb:,.1f} KB)")
    finally:
        await client.disconnect()


async def restore_database(
    in_path: Path,
    target_url: str | None = None,
    truncate_first: bool = False,
) -> None:
    if not in_path.is_file():
        raise FileNotFoundError(f"Backup file not found: {in_path}")
    if target_url:
        os.environ["DATABASE_URL"] = target_url
    if not os.environ.get("DATABASE_URL"):
        raise RuntimeError("DATABASE_URL is not set. Check backend/.env or pass --target-url.")

    backup = json.loads(in_path.read_text(encoding="utf-8"))
    tables_data = backup.get("tables")
    if not isinstance(tables_data, dict):
        raise ValueError("Invalid backup file: missing 'tables' object.")

    client = Prisma()
    await client.connect()
    try:
        if truncate_first:
            quoted_all = ", ".join(_quote_ident(t) for t in reversed(TABLES_IN_FK_ORDER))
            print("Truncating target tables before restore...")
            await client.execute_raw(f"TRUNCATE TABLE {quoted_all} RESTART IDENTITY CASCADE")

        total_inserted = 0
        print("Restoring tables into target PostgreSQL...")
        for table in TABLES_IN_FK_ORDER:
            rows = tables_data.get(table) or []
            if not rows:
                continue
            qname = _quote_ident(table)
            batch_size = 5 if table in HEAVY_BLOB_TABLES else 100
            table_inserted = 0
            for i in range(0, len(rows), batch_size):
                batch = rows[i : i + batch_size]
                payload_json = json.dumps(batch, ensure_ascii=False)
                inserted = await client.execute_raw(
                    f"INSERT INTO {qname} "
                    f"SELECT * FROM jsonb_populate_recordset(NULL::{qname}, $1::jsonb) "
                    f"ON CONFLICT DO NOTHING",
                    payload_json,
                )
                table_inserted += int(inserted or 0)
            total_inserted += table_inserted
            print(f"  {table}: {table_inserted}/{len(rows)} row(s) restored")

        print("Resetting PostgreSQL autoincrement sequences...")
        for table in SERIAL_ID_TABLES:
            qname = _quote_ident(table)
            await client.query_raw(
                f"SELECT setval("
                f"  pg_get_serial_sequence('{qname}', 'id'), "
                f"  COALESCE((SELECT MAX(\"id\") FROM {qname}), 1), "
                f"  (SELECT COUNT(*) > 0 FROM {qname})"
                f")"
            )

        print(f"\nRestore complete: {total_inserted} row(s) inserted and all sequences synced.")
    finally:
        await client.disconnect()


def main() -> int:
    load_dotenv(ENV_PATH)
    parser = argparse.ArgumentParser(description="Export or restore Angeliz Cakes PostgreSQL data.")
    sub = parser.add_subparsers(dest="command", required=True)

    exp = sub.add_parser("export", help="Export all tables to a JSON backup file.")
    exp.add_argument("--out", default=str(REPO_ROOT / "backups" / "angeliz_db_backup.json"))
    exp.add_argument("--source-url", default=None, help="Optional PostgreSQL URL overriding DATABASE_URL.")

    res = sub.add_parser("restore", help="Restore a JSON backup file into a target PostgreSQL database.")
    res.add_argument("--in", dest="in_file", required=True, help="Path to JSON backup file.")
    res.add_argument("--target-url", default=None, help="Optional target PostgreSQL URL overriding DATABASE_URL.")
    res.add_argument("--truncate", action="store_true", help="Truncate target tables before restoring.")

    args = parser.parse_args()
    if args.command == "export":
        asyncio.run(export_database(Path(args.out), source_url=args.source_url))
    elif args.command == "restore":
        asyncio.run(restore_database(Path(args.in_file), target_url=args.target_url, truncate_first=args.truncate))
    return 0


if __name__ == "__main__":
    sys.exit(main())
