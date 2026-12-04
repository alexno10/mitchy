import type { APIRoute } from "astro";

export const prerender = false;

export const ALL: APIRoute = async ({ request, url }) => {
  const { env } = await import("cloudflare:workers");
  const typedEnv = env as unknown as Env;

  if (!typedEnv.API_SERVICE) {
    return new Response(
      JSON.stringify({
        error: {
          code: "SERVICE_UNAVAILABLE",
          message: "API_SERVICE binding is not configured.",
          details: [],
        },
      }),
      {
        status: 503,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  const headers = new Headers(request.headers);
  headers.delete("host");
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const targetUrl = `https://internal${url.pathname}${url.search}`;

  const forwarded = hasBody
    ? new Request(targetUrl, {
        method: request.method,
        headers,
        body: request.body,
      })
    : new Request(targetUrl, {
        method: request.method,
        headers,
      });

  return typedEnv.API_SERVICE.fetch(forwarded);
};
