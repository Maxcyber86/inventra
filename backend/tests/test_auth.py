import pytest
from sqlalchemy import delete, select

from inventra.db import session_scope
from inventra.models import User

from .conftest import PASSWORD, Api, browser


@pytest.fixture(scope="module")
async def owner() -> Api:
    """Richtet Inventra über den echten Einrichtungsweg ein."""
    async with session_scope(unscoped=True) as db:
        await db.execute(delete(User))
    api = Api(browser())
    body = {"name": "Alex", "email": "Alex@Example.org", "password": PASSWORD, "household": "Zuhause"}
    assert (await api.get("/setup")) | {"version": ""} == {"needs_setup": True, "token_required": True, "oidc": None, "version": ""}
    assert (await api.post("/setup", body, status=403))["code"] == "setup_token"
    assert (await api.post("/setup", body | {"token": "einrichtung-test", "password": "kurz"}, status=422))["field"] == "password"
    me = await api.post("/setup", body | {"token": "einrichtung-test"}, status=201)
    assert me["role"] == "admin" and me["user"]["email"] == "alex@example.org"
    return api


async def test_setup_only_once(owner):
    body = {"token": "einrichtung-test", "name": "X", "email": "x@example.org", "password": PASSWORD, "household": "Y"}
    assert (await owner.post("/setup", body, status=409))["code"] == "already_set_up"


async def test_login_logout(owner):
    api = Api(browser())
    await api.get("/auth/me", status=401)
    wrong = await api.post("/auth/login", {"email": "alex@example.org", "password": "falsch"}, status=401)
    unknown = await api.post("/auth/login", {"email": "niemand@example.org", "password": "falsch"}, status=401)
    assert wrong["detail"] == unknown["detail"]  # verrät nicht, ob es das Konto gibt
    await api.post("/auth/login", {"email": " ALEX@example.org", "password": PASSWORD})
    assert (await api.get("/auth/me"))["household"]["name"] == "Zuhause"
    cookie = next(iter(api.http.cookies.jar))
    assert cookie.has_nonstandard_attr("HttpOnly")
    await api.post("/auth/logout", status=204)
    await api.get("/auth/me", status=401)


async def test_csrf(owner):
    for headers in ({"X-Requested-With": ""}, {"Origin": "https://boese.example"}):
        assert (await owner.post("/products", {"name": "X"}, headers=headers, status=403))["code"] == "csrf"


async def test_password_change_ends_other_sessions(owner):
    second = Api(browser())
    await second.post("/auth/login", {"email": "alex@example.org", "password": PASSWORD})
    assert (await owner.patch("/auth/me", {"new_password": "Neues-Passwort-88", "current_password": "falsch"}, status=403))["field"] == "current_password"
    await owner.patch("/auth/me", {"new_password": "Neues-Passwort-88", "current_password": PASSWORD})
    await second.get("/auth/me", status=401)
    await owner.patch("/auth/me", {"new_password": PASSWORD, "current_password": "Neues-Passwort-88"})


async def test_login_rate_limit(owner):
    api = Api(browser())
    codes = [(await api.http.post("/api/v1/auth/login", json={"email": "opfer@example.org", "password": "x"})).status_code for _ in range(12)]
    assert codes[:10] == [401] * 10 and codes[-1] == 429


async def test_invitation(owner):
    invite = await owner.post("/members/invitations", {"role": "viewer", "email": "gast@example.org"})
    token = invite["url"].rsplit("/", 1)[1]
    guest = Api(browser())
    assert (await guest.get(f"/auth/invitations/{token}"))["household"] == "Zuhause"
    await guest.post(f"/auth/invitations/{token}", {"name": "Gast", "email": "anders@example.org", "password": PASSWORD}, status=403)
    me = await guest.post(f"/auth/invitations/{token}", {"name": "Gast", "email": "gast@example.org", "password": PASSWORD})
    assert me["role"] == "viewer"
    await Api(browser()).get(f"/auth/invitations/{token}", status=404)  # nur einmal gültig
    await guest.post("/products", {"name": "X"}, status=403)
    await guest.patch("/auth/me", {"prefs": {"theme": "dark"}})
    await guest.get("/members")
    await guest.post("/members/invitations", {"role": "admin"}, status=403)
    async with session_scope(unscoped=True) as db:
        uid = await db.scalar(select(User.id).where(User.email == "gast@example.org"))
    await owner.delete(f"/members/{uid}", status=204)
    assert (await guest.get("/products", status=403))["code"] == "no_household"


async def test_last_admin_stays(owner):
    me = await owner.get("/auth/me")
    await owner.patch(f"/members/{me['user']['id']}", {"role": "member"}, status=409)


async def test_api_token(home):
    created = await home.api.post("/tokens", {"name": "Skript"})
    reader = Api(browser())
    reader.http.headers = {"Authorization": f"Bearer {created['token']}"}
    assert (await reader.get("/products"))["total"] == 0
    await reader.post("/products", {"name": "X"}, status=403)
    await reader.post("/tokens", {"name": "Y"}, status=403)
    writer_token = await home.api.post("/tokens", {"name": "Schreiben", "write": True})
    reader.http.headers = {"Authorization": f"Bearer {writer_token['token']}"}
    await reader.post("/products", {"name": "X"}, status=201)
    await home.api.delete(f"/tokens/{writer_token['id']}", status=204)
    await reader.get("/products", status=401)
    assert writer_token["token"] not in str(await home.api.get("/tokens"))


async def test_passkey_challenge_is_single_use(home):
    options = await home.api.post("/auth/passkeys/options")
    assert options["rp"]["id"] == "testserver" and options["authenticatorSelection"]["userVerification"] == "required"
    await home.api.post("/auth/passkeys", {"credential": {"id": "x"}}, status=422)
    assert "abgelaufen" in (await home.api.post("/auth/passkeys", {"credential": {"id": "x"}}, status=422))["detail"]


async def test_user_management(owner):
    made = await owner.post("/members", {"name": "Kim", "email": "Kim@example.org", "role": "member"})
    await owner.post("/members", {"name": "Kim", "email": "kim@example.org"}, status=409)
    token = made["url"].rsplit("/", 1)[1]
    kim = Api(browser())
    await kim.post("/auth/login", {"email": "kim@example.org", "password": ""}, status=401)
    assert (await kim.get(f"/auth/password/{token}"))["first"] is True
    await kim.post(f"/auth/password/{token}", {"password": "kurz"}, status=422)  # verbraucht den Link nicht
    assert (await kim.post(f"/auth/password/{token}", {"password": PASSWORD}))["role"] == "member"
    await kim.post(f"/auth/password/{token}", {"password": PASSWORD}, status=404)
    uid = made["user_id"]
    for path in ("password-link", "sign-out"):
        await kim.post(f"/members/{uid}/{path}", status=403)
    row = next(m for m in (await owner.get("/members"))["members"] if m["user_id"] == uid)
    assert row["devices"] == 1 and row["manageable"] and row["active"]
    assert "devices" not in (await kim.get("/members"))["members"][0]

    await owner.put(f"/members/{uid}/active", {"active": False}, status=204)
    await kim.get("/auth/me", status=401)
    await kim.post("/auth/login", {"email": "kim@example.org", "password": PASSWORD}, status=401)
    await owner.post(f"/members/{uid}/password-link", status=409)
    await owner.put(f"/members/{uid}/active", {"active": True}, status=204)
    await kim.post("/auth/login", {"email": "kim@example.org", "password": PASSWORD})

    first, second = [(await owner.post(f"/members/{uid}/password-link"))["url"].rsplit("/", 1)[1] for _ in range(2)]
    await kim.get(f"/auth/password/{first}", status=404)  # nur der neueste Link gilt
    await Api(browser()).post(f"/auth/password/{second}", {"password": "Noch-ein-Passwort-7"})
    await kim.get("/auth/me", status=401)  # alte Sitzungen enden

    me = (await owner.get("/auth/me"))["user"]["id"]
    await owner.put(f"/members/{me}/active", {"active": False}, status=409)


async def test_account_in_foreign_household_is_protected(owner):
    """Wer nur einen von mehreren Haushalten einer Person verwaltet, darf ihr Konto nicht übernehmen."""
    made = await owner.post("/members", {"name": "Lou", "email": "lou@example.org"})
    lou = Api(browser())
    await lou.post(f"/auth/password/{made['url'].rsplit('/', 1)[1]}", {"password": PASSWORD})
    await lou.post("/auth/households", {"name": "Eigenes Zuhause"})
    uid = made["user_id"]
    await owner.post(f"/members/{uid}/password-link", status=403)
    await owner.post(f"/members/{uid}/sign-out", status=403)
    await owner.put(f"/members/{uid}/active", {"active": False}, status=403)
    await owner.patch(f"/members/{uid}", {"role": "viewer"})
