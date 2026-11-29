import { readFile } from "node:fs/promises";
import { demoDecision, demoMediaPath } from "@/server/social";

/**
 * Serve as imagens da demonstração sem copiá-las para `public/`.
 *
 * Com o gate fechado (produção, branch deploy, build sem flag), a rota responde
 * 404 e nenhum arquivo é lido. É o que permite cumprir o ADR de travas da demo:
 * fixtures e assets não fazem parte da superfície pública do produto.
 */

const ALLOWED_FILE = /^[a-z0-9][a-z0-9-]{1,60}\.(?:jpg|jpeg|png|webp)$/;

const MIME_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export const dynamic = "force-dynamic";

function notFound() {
  return new Response("Not found", {
    status: 404,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;

  if (!demoDecision().enabled) return notFound();
  if (!ALLOWED_FILE.test(file)) return notFound();

  const extension = file.split(".").pop() ?? "";
  const contentType = MIME_TYPES[extension];
  if (!contentType) return notFound();

  try {
    const data = await readFile(demoMediaPath(file));
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(data.byteLength),
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return notFound();
  }
}
