import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Badge, ProgressBar } from "@/components/ui/primitives";
import { apiRequest, formatApiErrorDetail, getApiBaseUrl, setCsrfTokenCache } from "@/lib/api";
import { formatDateISO, formatNutrientValue } from "@/lib/utils";

describe("User Portal utilities and primitives", () => {
  it("renders unavailable for missing nutrients instead of zero", () => {
    expect(formatNutrientValue(null, "mcg")).toBe("Unavailable");
    expect(formatNutrientValue(undefined, "mg")).toBe("Unavailable");
    expect(formatNutrientValue(0, "g")).toBe("0 g");
    expect(formatNutrientValue(18.46, "g", 1)).toBe("18.5 g");
  });

  it("renders Badge and ProgressBar components cleanly", () => {
    render(
      <div>
        <Badge tone="emerald">Verified</Badge>
        <ProgressBar value={50} max={100} />
      </div>
    );
    expect(screen.getByText("Verified")).toBeInTheDocument();
  });

  it("formats FastAPI 422 error arrays cleanly and computes local date", () => {
    const detail = formatApiErrorDetail(
      { detail: [{ loc: ["body", "password"], msg: "Password must include at least one digit." }] },
      422
    );
    expect(detail).toContain("password: Password must include at least one digit.");
    expect(detail).not.toContain("[object Object]");
    expect(formatDateISO(new Date(2026, 11, 17, 23, 30, 0))).toBe("2026-12-17");
  });

  it("deduplicates concurrent 401 refresh calls and sends X-CSRF-Token", async () => {
    setCsrfTokenCache("csrf-test-token");
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/auth/refresh")) {
        expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe("csrf-test-token");
        return new Response(JSON.stringify({ csrf_token: "csrf-rotated" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (fetchMock.mock.calls.filter(([u]) => String(u).includes("/auth/refresh")).length === 0) {
        return new Response(JSON.stringify({ detail: "Expired" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const origFetch = global.fetch;
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      const [a, b] = await Promise.all([
        apiRequest<{ ok: boolean }>("/nutrition/daily"),
        apiRequest<{ ok: boolean }>("/water/daily"),
      ]);
      expect(a.ok).toBe(true);
      expect(b.ok).toBe(true);
      const refreshCalls = fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/auth/refresh"));
      expect(refreshCalls.length).toBe(1);
    } finally {
      setCsrfTokenCache("");
      global.fetch = origFetch;
      expect(typeof getApiBaseUrl()).toBe("string");
    }
  });
});
