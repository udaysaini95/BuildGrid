import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { redis } from "../src/lib/redis.js";

function extractCookieValue(
  setCookieHeader: string | string[] | undefined,
  name: string
): string | null {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (const header of headers) {
    if (header.startsWith(`${name}=`)) {
      const firstPart = header.split(";")[0];
      return firstPart ? firstPart.slice(name.length + 1) : null;
    }
  }
  return null;
}

test("Auth lifecycle: register, login, JWT protection, refresh rotation, reuse detection, profile CRUD", async (t) => {
  const app = await buildApp();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email = `test-${suffix}@buildgrid.dev`;
  const email2 = `test2-${suffix}@buildgrid.dev`;

  t.after(async () => {
    await prisma.user.deleteMany({
      where: { email: { in: [email, email2] } },
    });
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  // 1. Register user
  const regRes = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email,
      password: "StrongPassword123!",
      displayName: "Uday Saini",
    },
  });
  assert.equal(regRes.statusCode, 201);
  const regBody = regRes.json() as {
    accessToken: string;
    user: { id: string; email: string; profile: { handle: string } };
  };
  assert.ok(regBody.accessToken);
  assert.equal(regBody.user.email, email);
  const refreshCookie1 = extractCookieValue(
    regRes.headers["set-cookie"] as string[],
    "buildgrid_refresh"
  );
  assert.ok(refreshCookie1);

  // 2. Duplicate registration blocked
  const dupRes = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email,
      password: "StrongPassword123!",
      displayName: "Duplicate",
    },
  });
  assert.equal(dupRes.statusCode, 409);

  // 3. Unauthenticated profile rejected
  const unauthProfile = await app.inject({
    method: "GET",
    url: "/api/profile",
  });
  assert.equal(unauthProfile.statusCode, 401);

  // 4. Authenticated profile fetch & update
  const profRes = await app.inject({
    method: "GET",
    url: "/api/profile",
    headers: { Authorization: `Bearer ${regBody.accessToken}` },
  });
  assert.equal(profRes.statusCode, 200);

  const customHandle = `uday-${suffix}`.slice(0, 30);
  const patchRes = await app.inject({
    method: "PATCH",
    url: "/api/profile",
    headers: { Authorization: `Bearer ${regBody.accessToken}` },
    payload: {
      displayName: "Uday S.",
      handle: customHandle,
      bio: "Building BuildGrid backend.",
      githubUrl: "https://github.com/udaysaini95",
    },
  });
  assert.equal(patchRes.statusCode, 200);
  const patchBody = patchRes.json() as { profile: { handle: string; bio: string } };
  assert.equal(patchBody.profile.handle, customHandle);

  // 5. Handle collision across second user returns 409
  const reg2Res = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: email2,
      password: "StrongPassword123!",
      displayName: "Second User",
    },
  });
  assert.equal(reg2Res.statusCode, 201);
  const token2 = (reg2Res.json() as { accessToken: string }).accessToken;
  const collideRes = await app.inject({
    method: "PATCH",
    url: "/api/profile",
    headers: { Authorization: `Bearer ${token2}` },
    payload: { handle: customHandle },
  });
  assert.equal(collideRes.statusCode, 409);

  // 6. Refresh token rotation works and issues a new token
  const refreshRes = await app.inject({
    method: "POST",
    url: "/api/auth/refresh",
    cookies: { buildgrid_refresh: refreshCookie1! },
  });
  assert.equal(refreshRes.statusCode, 200);
  const refreshCookie2 = extractCookieValue(
    refreshRes.headers["set-cookie"] as string[],
    "buildgrid_refresh"
  );
  assert.ok(refreshCookie2);
  assert.notEqual(refreshCookie2, refreshCookie1);

  // 7. Replaying old rotated refreshCookie1 triggers family revocation!
  const replayRes = await app.inject({
    method: "POST",
    url: "/api/auth/refresh",
    cookies: { buildgrid_refresh: refreshCookie1! },
  });
  assert.equal(replayRes.statusCode, 401);

  // And even the newer refreshCookie2 in the same compromised family is now revoked!
  const afterCompromiseRes = await app.inject({
    method: "POST",
    url: "/api/auth/refresh",
    cookies: { buildgrid_refresh: refreshCookie2! },
  });
  assert.equal(afterCompromiseRes.statusCode, 401);

  // 8. Login with wrong password fails, valid password works, logout revokes
  const badLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email, password: "WrongPassword123" },
  });
  assert.equal(badLogin.statusCode, 401);

  const goodLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email, password: "StrongPassword123!" },
  });
  assert.equal(goodLogin.statusCode, 200);
  const loginCookie = extractCookieValue(
    goodLogin.headers["set-cookie"] as string[],
    "buildgrid_refresh"
  );
  assert.ok(loginCookie);

  const logoutRes = await app.inject({
    method: "POST",
    url: "/api/auth/logout",
    cookies: { buildgrid_refresh: loginCookie! },
  });
  assert.equal(logoutRes.statusCode, 200);

  const postLogoutRefresh = await app.inject({
    method: "POST",
    url: "/api/auth/refresh",
    cookies: { buildgrid_refresh: loginCookie! },
  });
  assert.equal(postLogoutRefresh.statusCode, 401);

  // 9. Public catalog returns clean assessments array
  const catRes = await app.inject({ method: "GET", url: "/api/assessments" });
  assert.equal(catRes.statusCode, 200);
  assert.ok(Array.isArray((catRes.json() as { assessments: unknown[] }).assessments));
});
