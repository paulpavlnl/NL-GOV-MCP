import { afterEach, expect, it, vi } from "vitest";
import { EpOnlineSource } from "../src/sources/ep-online.js";
import type { AppConfig } from "../src/types.js";

// Only the key and the request matter here; the source does not read the config.
const config = {} as AppConfig;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("waits 60 s on a single attempt (docs/FORK.md, Wachttijd EP-Online)", async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
  );
  vi.stubGlobal("fetch", fetchMock);

  let error: unknown;
  void new EpOnlineSource(config, "k").search({ postcode: "3311NB", huisnummer: 12, rows: 20 }).catch((e) => (error = e));
  await vi.advanceTimersByTimeAsync(59_000);
  expect(error).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(error).toMatchObject({ code: "timeout", message: "Source timeout after 60000ms" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("turns the API's 404 for an address without a label into an empty result", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  const out = await new EpOnlineSource(config, "k").search({ postcode: "3311NB", huisnummer: 13, rows: 20 });
  expect(out.items).toEqual([]);
  expect(out.total).toBe(0);
  expect(out.endpoint).toContain("postcode=3311NB&huisnummer=13");
  expect(out.access_note).toContain("Geen energielabel gevonden");
});

it("still fails on a refused key", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401 })));
  await expect(
    new EpOnlineSource(config, "k").search({ postcode: "3311NB", huisnummer: 14, rows: 20 }),
  ).rejects.toMatchObject({ status: 401 });
});
