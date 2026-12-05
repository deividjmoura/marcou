import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listActiveServices } from "@/server/bookings";
import { getPublicProvider } from "@/server/public-provider";
import { BookingWidget } from "./booking-widget";
import { isSupabaseConfigured } from "@/lib/env";
import { SupabaseConfigWarning } from "@/components/supabase-config-warning";
import { getPublicProviderDiscovery } from "@/server/discovery";
import { ProviderAvatar } from "@/components/provider-avatar";
import { DELIVERY_MODE_LABELS } from "@/domain/discovery/discovery";
import { getPublicSiteUrl, isPublicIndexingAllowed } from "@/lib/site-url";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  if (!isPublicIndexingAllowed() || !isSupabaseConfigured()) {
    return {
      title: "Agendamento — Marcou",
      robots: { index: false, follow: false },
    };
  }
  try {
    const provider = await getPublicProvider(slug);
    if (!provider || !provider.isPublished) {
      return {
        title: "Perfil não encontrado — Marcou",
        robots: { index: false, follow: false },
      };
    }
    const base = getPublicSiteUrl();
    const canonical = `${base}/p/${provider.slug}`;
    const title = `${provider.displayName} · Agendar no Marcou`;
    const description =
      provider.description?.trim() ||
      `Agende horários com ${provider.displayName} pelo Marcou.`;
    const image =
      provider.coverUrl ||
      provider.avatarUrl ||
      `${base}/branding/marcou-logo.png`;
    return {
      title,
      description,
      alternates: { canonical },
      openGraph: {
        type: "profile",
        title,
        description,
        url: canonical,
        siteName: "Marcou",
        locale: "pt_BR",
        images: [{ url: image, alt: provider.displayName }],
      },
      twitter: {
        card: "summary_large_image",
        title,
        description,
        images: [image],
      },
    };
  } catch {
    return {
      title: "Agendamento — Marcou",
      robots: { index: false, follow: false },
    };
  }
}

export default async function ProviderPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    service?: string;
    date?: string;
    slot?: string;
  }>;
}) {
  const { slug } = await params;
  const query = await searchParams;

  if (!isSupabaseConfigured()) {
    return (
      <main className="page-shell page-provider">
        <header className="provider-header">
          <span className="eyebrow">AGENDAMENTO ONLINE</span>
          <h1>Agendamento indisponível</h1>
        </header>
        <SupabaseConfigWarning />
      </main>
    );
  }

  const provider = await getPublicProvider(slug);
  if (!provider) notFound();

  const [services, discovery] = await Promise.all([
    listActiveServices(provider.id),
    getPublicProviderDiscovery(provider.slug),
  ]);
  const discoveryByService = new Map(
    (discovery?.services ?? []).map((service) => [service.serviceId, service]),
  );

  return (
    <main className="page-shell page-provider">
      {!provider.isPublished ? (
        <section
          className="alert alert-warning"
          role="status"
          aria-live="polite"
        >
          <strong>Prévia privada do seu perfil (não publicado)</strong>
          <p className="small">
            Apenas você está vendo esta página porque sua conta é titular deste
            estabelecimento. Visitantes e clientes recebem página não encontrada
            e o agendamento público permanece bloqueado até você marcar{" "}
            <b>Publicar página pública</b> no{" "}
            <Link href="/painel">Painel do prestador</Link>.
          </p>
        </section>
      ) : null}

      <header className="provider-header">
        {provider.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- Storage público com variante otimizada
          <img
            className="provider-cover-banner"
            src={provider.coverUrl}
            alt={`Capa de ${provider.displayName}`}
          />
        ) : null}
        <ProviderAvatar
          src={provider.avatarUrl}
          name={provider.displayName}
          className="provider-avatar-public"
        />
        <div className="provider-header-copy">
          <span className="eyebrow">
            {provider.isPublished ? "AGENDAMENTO ONLINE" : "RASCUNHO PRIVADO"}
          </span>
          <h1>{provider.displayName}</h1>
          <p className="muted">
            {provider.description ||
              "Escolha o serviço e o horário. A confirmação chega depois da validação do sinal."}
          </p>
          {discovery && discovery.serviceAreas.length > 0 ? (
            <section
              className="provider-service-areas"
              aria-labelledby="provider-service-areas-title"
            >
              <strong id="provider-service-areas-title">
                Áreas de atendimento
              </strong>
              <ul>
                {discovery.serviceAreas.map((area) => {
                  const place = area.neighborhood
                    ? `${area.neighborhood}, ${area.city}`
                    : area.city;
                  const radius =
                    area.precision === "radius" && area.radiusKm != null
                      ? ` · até ${area.radiusKm.toLocaleString("pt-BR")} km aproximadamente`
                      : "";
                  return (
                    <li
                      key={`${area.stateCode}:${area.city}:${area.neighborhood ?? ""}:${area.radiusKm ?? ""}`}
                    >
                      {place} — {area.stateCode}
                      {radius}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
      </header>

      <div className="provider-layout">
        {provider.isPublished ? (
          <BookingWidget
            slug={provider.slug}
            timeZone={provider.timezone}
            services={services.map((service) => {
              const serviceDiscovery = discoveryByService.get(service.id);
              return {
                id: service.id,
                name: service.name,
                description: service.description,
                imageUrl: service.image_url,
                durationMinutes: service.duration_minutes,
                priceCents: service.price_cents,
                bufferMinutes: service.buffer_minutes,
                categoryName: serviceDiscovery?.category.name,
                deliveryLabels: serviceDiscovery?.deliveryModes.map(
                  (mode) => DELIVERY_MODE_LABELS[mode],
                ),
              };
            })}
            initialServiceId={query.service}
            initialDate={query.date}
            initialSlot={query.slot}
          />
        ) : (
          <section className="card form-stack">
            <h2>Agendamento público desativado em rascunho</h2>
            <p className="muted">
              Você tem {services.length}{" "}
              {services.length === 1 ? "serviço ativo" : "serviços ativos"}{" "}
              cadastrado{services.length === 1 ? "" : "s"}. Publique seu perfil
              no painel para liberar a consulta de horários e reservas online.
            </p>
            <div>
              <Link className="btn" href="/painel">
                Ir para o Painel e publicar perfil
              </Link>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
