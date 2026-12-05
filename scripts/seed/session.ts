import { randomUUID } from "node:crypto";
import { SESSION_COOKIE } from "../../src/features/auth/require-auth.ts";
import { IDEMPOTENCY_KEY_HEADER } from "../../src/features/idempotency/idempotent.ts";

export type ApiClient = {
  get<T>(path: string): Promise<T>;
  send(
    method: "POST" | "PATCH",
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Response>;
  create(path: string, body: unknown): Promise<string>;
  signOut(): Promise<void>;
};

type Credentials = {
  email: string;
  password: string;
};

class CookieJar {
  private cookies = new Map<string, Map<string, string>>();

  store(url: string, res: Response) {
    const origin = new URL(url).origin;
    const jar = this.cookies.get(origin) ?? new Map<string, string>();
    this.cookies.set(origin, jar);

    for (const header of res.headers.getSetCookie()) {
      const [pair = "", ...attributes] = header.split(";").map((part) => part.trim());
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);

      if (value === "" || isExpired(attributes)) jar.delete(name);
      else jar.set(name, value);
    }
  }

  header(url: string) {
    const jar = this.cookies.get(new URL(url).origin);
    if (!jar) return {};
    return { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") };
  }

  value(url: string, name: string) {
    return this.cookies.get(new URL(url).origin)?.get(name);
  }
}

function isExpired(attributes: string[]) {
  return attributes.some((attribute) => {
    const [key = "", value = ""] = attribute.split("=");
    if (key.toLowerCase() === "max-age") return Number(value) <= 0;
    if (key.toLowerCase() === "expires") return new Date(value).getTime() <= Date.now();
    return false;
  });
}

type SeedRequest = Omit<RequestInit, "headers"> & {
  headers?: Record<string, string>;
};

async function fetchWithCookies(jar: CookieJar, url: string, init: SeedRequest = {}) {
  const res = await fetch(url, {
    ...init,
    redirect: "manual",
    headers: { ...jar.header(url), ...init.headers },
  });
  jar.store(url, res);
  return res;
}

function redirectTarget(res: Response, from: string) {
  const location = res.headers.get("location");
  if (res.status < 300 || res.status >= 400 || !location) {
    throw new Error(`Expected a redirect from ${from}, got ${res.status}`);
  }
  return new URL(location, from).href;
}

function readLoginFormAction(html: string) {
  const form = /<form[^>]*id="kc-form-login"[^>]*>/.exec(html)?.[0];
  const action = form && /action="([^"]+)"/.exec(form)?.[1];
  if (!action) throw new Error("Could not find Keycloak's sign-in form");
  return action.replaceAll("&amp;", "&");
}

async function signInWithKeycloak(jar: CookieJar, authorizationUrl: string, user: Credentials) {
  const loginPage = await fetchWithCookies(jar, authorizationUrl);
  if (loginPage.status !== 200) {
    throw new Error(`Expected Keycloak's sign-in page, got ${loginPage.status}`);
  }

  const formAction = readLoginFormAction(await loginPage.text());
  const signedIn = await fetchWithCookies(jar, formAction, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: user.email, password: user.password, credentialId: "" }),
  });

  if (signedIn.status === 200) {
    throw new Error(
      `Keycloak refused the sign-in for ${user.email}. Check the email and password.`,
    );
  }
  return redirectTarget(signedIn, formAction);
}

async function finishLogin(jar: CookieJar, apiUrl: string, keycloakCallback: string) {
  const callback = new URL(keycloakCallback);
  const serviceCallback = new URL(callback.pathname + callback.search, apiUrl).href;
  const res = await fetchWithCookies(jar, serviceCallback);
  const landing = new URL(redirectTarget(res, serviceCallback));

  if (landing.searchParams.get("login") === "failed") {
    throw new Error("The service could not finish the login. Check the service logs.");
  }
}

async function fetchCsrfToken(jar: CookieJar, apiUrl: string) {
  const url = new URL("/api/auth/csrf", apiUrl).href;
  const res = await fetchWithCookies(jar, url);
  if (!res.ok) throw new Error(`GET /api/auth/csrf failed with ${res.status}`);
  const { csrfToken } = (await res.json()) as { csrfToken: string };
  return csrfToken;
}

function createApiClient(jar: CookieJar, apiUrl: string, csrfToken: string): ApiClient {
  return {
    async get<T>(path: string) {
      const url = new URL(path, apiUrl).href;
      const res = await fetchWithCookies(jar, url);
      if (!res.ok) throw new Error(`GET ${path} failed with ${res.status}: ${await res.text()}`);
      return (await res.json()) as T;
    },

    async send(method, path, body, headers = {}) {
      const url = new URL(path, apiUrl).href;
      const res = await fetchWithCookies(jar, url, {
        method,
        headers: {
          ...headers,
          "x-csrf-token": csrfToken,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!res.ok)
        throw new Error(`${method} ${path} failed with ${res.status}: ${await res.text()}`);
      return res;
    },

    async create(path, body) {
      const res = await this.send("POST", path, body, { [IDEMPOTENCY_KEY_HEADER]: randomUUID() });
      const id = res.headers.get("location")?.split("/").at(-1);
      if (!id) throw new Error(`POST ${path} succeeded, but the response had no Location header`);
      return id;
    },

    async signOut() {
      const url = new URL("/api/auth/logout", apiUrl).href;
      const res = await fetchWithCookies(jar, url, {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
      });
      redirectTarget(res, url);
    },
  };
}

export async function signIn(apiUrl: string, user: Credentials) {
  const jar = new CookieJar();
  const loginUrl = new URL("/api/auth/login", apiUrl).href;

  const authorizationUrl = redirectTarget(await fetchWithCookies(jar, loginUrl), loginUrl);
  const keycloakCallback = await signInWithKeycloak(jar, authorizationUrl, user);
  await finishLogin(jar, apiUrl, keycloakCallback);

  if (!jar.value(apiUrl, SESSION_COOKIE)) {
    throw new Error("Signed in, but no session cookie was set");
  }

  const csrfToken = await fetchCsrfToken(jar, apiUrl);
  return createApiClient(jar, apiUrl, csrfToken);
}
