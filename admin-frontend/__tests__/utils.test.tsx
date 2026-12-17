import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Badge } from "@/components/ui/primitives";
import { adminApiRequest, formatAdminErrorDetail, setAdminCsrfCache } from "@/lib/api";
import { formatValue } from "@/lib/utils";

describe("Admin Portal utilities and UI primitives", () => {
  it("formats unavailable values cleanly", () => {
    expect(formatValue(null, "mg")).toBe("Unavailable");
    expect(formatValue(120, "kcal", 0)).toBe("120 kcal");
  });

  it("renders Admin Badge component", () => {
    render(<Badge tone="indigo">Admin Control</Badge>);
    expect(screen.getByText("Admin Control")).toBeInTheDocument();
  });

  it("formats FastAPI validation arrays and locks concurrent admin refreshes", async () => {
    expect(formatAdminErrorDetail({ detail: [{ loc: ["body", "email"], msg: "Invalid" }] }, 422)).toBe("email: Invalid");
    setAdminCsrfCache("adm-csrf");
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/admin/auth/refresh")) {
        expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe("adm-csrf");
        return new Response(JSON.stringify({ csrf_token: "adm-csrf-2" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (fetchMock.mock.calls.filter(([u]) => String(u).includes("/admin/auth/refresh")).length === 0) {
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
        adminApiRequest<{ ok: boolean }>("/admin/dashboard"),
        adminApiRequest<{ ok: boolean }>("/admin/reports"),
      ]);
      expect(a.ok && b.ok).toBe(true);
      expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/admin/auth/refresh")).length).toBe(1);
    } finally {
      setAdminCsrfCache("");
      global.fetch = origFetch;
    }
  });
});
