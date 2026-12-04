import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getProvider, listActiveServices } from "@/server/bookings";
import { BookingWidget } from "./booking-widget";
import { isSupabaseConfigured } from "@/lib/env";
import { SupabaseConfigWarning } from "@/components/supabase-config-warning";
import { getPublicProviderDiscovery } from "@/server/discovery";
import { ProviderAvatar } from "@/components/provider-avatar";
import { DELIVERY_MODE_LABELS } from "@/domain/discovery/discovery";
import { getPublicSiteUrl, isPublicIndexingAllowed } from "@/lib/site-url";

export const dynamic = "force-dynamic";

export async function generateMetadata({params}:{params:Promise<{slug:string}>}):Promise<Metadata>{
 const {slug}=await params;
 if(!isPublicIndexingAllowed()||!isSupabaseConfigured())return {title:"Agendamento — Marcou",robots:{index:false,follow:false}};
 try{
  const provider=await getProvider(slug);
  if(!provider || !provider.is_published)return {title:"Perfil não encontrado — Marcou",robots:{index:false,follow:false}};
  const base=getPublicSiteUrl(),canonical=`${base}/p/${provider.slug}`;
  const title=`${provider.display_name} · Agendar no Marcou`;
  const description=provider.description?.trim()||`Agende horários com ${provider.display_name} pelo Marcou.`;
  const image=provider.cover_url||provider.avatar_url||`${base}/branding/marcou-logo.png`;
  return {title,description,alternates:{canonical},openGraph:{type:"profile",title,description,url:canonical,siteName:"Marcou",locale:"pt_BR",images:[{url:image,alt:provider.display_name}]},twitter:{card:"summary_large_image",title,description,images:[image]}};
 }catch{return {title:"Agendamento — Marcou",robots:{index:false,follow:false}};}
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

  const provider = await getProvider(slug);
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
      <header className="provider-header">
        {provider.cover_url ? (
          <img
            className="provider-cover-banner"
            src={provider.cover_url}
            alt={`Capa de ${provider.display_name}`}
          />
        ) : null}
        <ProviderAvatar
          src={provider.avatar_url}
          name={provider.display_name}
          className="provider-avatar-public"
        />
        <div className="provider-header-copy">
          <span className="eyebrow">AGENDAMENTO ONLINE</span>
          <h1>{provider.display_name}</h1>
          <p className="muted">
            {provider.description ||
              "Escolha o serviço e o horário. A confirmação chega depois da validação do sinal."}
          </p>
          {discovery && discovery.serviceAreas.length > 0 ? (
            <section
              className="provider-service-areas"
              aria-labelledby="provider-service-areas-title"
            >
              <strong id="provider-service-areas-title">Áreas de atendimento</strong>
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
                      {place} — {area.stateCode}{radius}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
      </header>

      <div className="provider-layout">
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
      </div>
    </main>
  );
}
