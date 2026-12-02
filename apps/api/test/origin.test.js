import { createApp } from "../dist/create-app.js";

let app;
let baseUrl;

beforeAll(async () => {
  app = await createApp({ logger: false });
  await app.listen(0, "127.0.0.1");
  baseUrl = await app.getUrl();
});

afterAll(async () => {
  await app?.close();
});

// An empty body fails validation (400) without touching the database, so a 400 proves the
// origin check let the request through and a 403 proves it was rejected.
const login = (origin) => fetch(`${baseUrl}/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: origin },
  body: "{}",
});

test.each(["http://localhost:3000", "http://127.0.0.1:3000"])(
  "accepts browser writes from the local frontend origin %s behind the Next.js proxy",
  async (origin) => {
    expect((await login(origin)).status).toBe(400);
  },
);

test("rejects browser writes from unknown origins", async () => {
  expect((await login("https://evil.example")).status).toBe(403);
});
