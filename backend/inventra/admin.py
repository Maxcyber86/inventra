"""Notfallzugang auf dem Server: python -m inventra.admin password-link <E-Mail-Adresse>"""

import asyncio
import sys

from sqlalchemy import select

from .config import get_settings
from .db import session_scope
from .models import User
from .services.household import password_link


async def main(email: str) -> int:
    async with session_scope(unscoped=True) as db:
        user = await db.scalar(select(User).where(User.email == email.strip().lower()))
        if user is None:
            print("Zu dieser E-Mail-Adresse gibt es kein Konto.", file=sys.stderr)
            return 1
        user.is_active = True
        token = await password_link(db, user, hours=1)
    print(f"Eine Stunde gültig, einmal verwendbar:\n{get_settings().public_url}/passwort/{token}")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] != "password-link":
        sys.exit(__doc__)
    sys.exit(asyncio.run(main(sys.argv[2])))
