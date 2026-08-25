import { createPrismaClient } from "./db/prisma.ts";
import { databaseUrl, port } from "./env.ts";
import { createServer } from "./server.ts";

const prisma = createPrismaClient(databaseUrl());
const yoga = createServer(prisma);

const server = Bun.serve({
  port: port(),
  // Bun calls `fetch(request, server)`; Yoga's second argument is the server
  // context, so the handler is wrapped rather than passed through directly.
  fetch: (request: Request) => yoga.fetch(request, {}),
});

console.info(`Document Vault ready at http://localhost:${server.port}/graphql`);

// Close the HTTP listener before the connection pool so in-flight requests can
// finish instead of failing on a pool that has already gone away.
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  console.info(`Received ${signal}, shutting down.`);
  await server.stop();
  await prisma.$disconnect();
  process.exit(0);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void shutdown(signal);
  });
}
