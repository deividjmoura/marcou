import { getPublicPostMediaUrl } from "@/server/social";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; position: string }> }) {
  const { id, position } = await params;
  if (!/^[0-3]$/.test(position)) return new Response(null, { status: 404 });
  const url = await getPublicPostMediaUrl(id, Number(position));
  return new Response(null, { status: url ? 307 : 404, headers: {
    ...(url ? { Location: url } : {}),
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  } });
}
