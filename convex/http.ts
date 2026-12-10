import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { mcp } from "./mcp";
import { dispatchOidcRequest } from "./oidc/httpHandlers";

const http = httpRouter();

mcp.registerRoutes(http);

const oidcHandler = httpAction(async (ctx, request) => {
  return await dispatchOidcRequest(ctx, request);
});

for (const method of ["GET", "POST", "OPTIONS"] as const) {
  http.route({
    pathPrefix: "/t/",
    method,
    handler: oidcHandler,
  });
}

export default http;
