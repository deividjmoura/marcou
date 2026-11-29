import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/identity";
import { timeStringToMinutes } from "@/lib/time";
import {
  generateSlots,
  localToUtc,
  type AvailabilityException,
  type AvailabilityRule,
  type BusyInterval,
  type ServiceTiming,
  type Slot,
} from "@/domain/bookings/availability";
import {
  PUBLIC_PROVIDER_SELECT,
  toPublicProviderProjection,
  type PublicProviderProjection,
} from "@/domain/identity/public-provider";

export type BookingStatus =
  | "pending_payment"
  | "pending_review"
  | "confirmed"
  | "cancelled"
  | "expired";

export interface Provider {
  id: string;
  owner_id: string;
  slug: string;
  display_name: string;
  description: string | null;
  timezone: string;
  is_published: boolean;
  booking_hold_minutes: number;
  created_at: string;
  updated_at: string;
  avatar_path?: string | null;
  avatar_url?: string | null;
}

export interface Service {
  id: string;
  provider_id: string;
  category_id: string;
  delivery_modes: Array<
    "provider_location" | "customer_location" | "remote"
  >;
  name: string;
  description: string | null;
  image_path?: string | null;
  image_url?: string | null;
  duration_minutes: number;
  price_cents: number;
  deposit_cents: number;
  buffer_minutes: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AvailabilityRuleRow {
  id: string;
  provider_id: string;
  day_of_week: number;
  starts_at: string;
  ends_at: string;
  valid_from: string | null;
  valid_until: string | null;
  is_active: boolean;
  created_at: string;
}

export interface AvailabilityExceptionRow {
  id: string;
  provider_id: string;
  exception_date: string;
  kind: "blocked" | "custom_hours";
  starts_at: string | null;
  ends_at: string | null;
  note: string | null;
  created_at: string;
}

export interface Booking {
  id: string;
  provider_id: string;
  customer_id: string;
  service_id: string;
  starts_at: string;
  ends_at: string;
  occupied_until: string;
  timezone: string;
  customer_name: string;
  customer_phone: string;
  service_name_snapshot: string;
  duration_minutes_snapshot: number;
  price_cents_snapshot: number;
  deposit_cents_snapshot: number;
  buffer_minutes_snapshot: number;
  status: BookingStatus;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export type BookingEventName =
  | "proof_received"
  | "payment_approved"
  | "cancel"
  | "expire";

export class BookingOperationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "BookingOperationError";
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  unauthenticated: "Faça login para continuar.",
  provider_not_found: "Estabelecimento não encontrado.",
  provider_not_published: "Este estabelecimento ainda não está publicado.",
  service_not_available: "Serviço indisponível.",
  slot_in_the_past: "Escolha um horário futuro.",
  outside_working_hours: "O horário está fora da disponibilidade do prestador.",
  slot_unavailable: "Este horário acabou de ser reservado. Escolha outro.",
  booking_not_found: "Agendamento não encontrado.",
  forbidden: "Você não tem permissão para esta ação.",
  invalid_transition: "Transição de estado não permitida.",
  invalid_event: "Evento inválido.",
  booking_expired: "A reserva expirou. Escolha outro horário.",
  customer_name_required: "Informe seu nome para concluir a reserva.",
};

function toOperationError(error: {
  code?: string | null;
  message?: string | null;
}): BookingOperationError {
  const message = error.message ?? "";
  const translated = ERROR_MESSAGES[message];
  return new BookingOperationError(
    error.code ?? "unknown",
    translated ?? message ?? "Não foi possível concluir a operação.",
  );
}

export async function getCurrentUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

/** Exige autenticação; usado por páginas do painel e do cliente. */
export async function requireUser(next?: string) {
  const user = await getCurrentUser();
  if (!user) {
    const destination = safeNextPath(next);
    redirect(`/login?next=${encodeURIComponent(destination)}`);
  }
  return user;
}

function withProviderAvatarUrl(
  data: Record<string, unknown>,
  supabase: Awaited<ReturnType<typeof createClient>>,
): Provider {
  const provider = data as unknown as Provider;
  return {
    ...provider,
    avatar_url: provider.avatar_path
      ? supabase.storage.from("service-images").getPublicUrl(provider.avatar_path).data.publicUrl
      : null,
  };
}

export async function getProvider(slug: string): Promise<Provider | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("providers")
    .select("*")
    .eq("slug", slug)
    .maybeSingle();

  if (error || !data) return null;
  return withProviderAvatarUrl(data, supabase);
}

/**
 * Leitura pública do profissional para visitantes (`/p/[slug]`).
 * Select explícito + mapper de allowlist — sem `owner_id` na projeção.
 * RLS continua limitando linhas não publicadas a quem não é o dono.
 */
export async function getPublicProvider(
  slug: string,
): Promise<PublicProviderProjection | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("providers")
    .select(PUBLIC_PROVIDER_SELECT)
    .eq("slug", slug)
    .maybeSingle();

  if (error || !data) return null;

  const avatarPath =
    data.avatar_path == null || data.avatar_path === ""
      ? null
      : String(data.avatar_path);
  const avatarUrl = avatarPath
    ? supabase.storage.from("service-images").getPublicUrl(avatarPath).data
        .publicUrl
    : null;

  return toPublicProviderProjection(
    data as unknown as Record<string, unknown>,
    avatarUrl,
  );
}

export async function getProviderById(id: string): Promise<Provider | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("providers")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error || !data) return null;
  return withProviderAvatarUrl(data, supabase);
}

export async function getOwnedProvider(ownerId: string): Promise<Provider | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("providers")
    .select("*")
    .eq("owner_id", ownerId)
    .maybeSingle();

  if (error || !data) return null;
  return withProviderAvatarUrl(data, supabase);
}

export async function listActiveServices(providerId: string): Promise<Service[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("services")
    .select("*")
    .eq("provider_id", providerId)
    .eq("is_active", true)
    .order("name", { ascending: true });

  if (error) return [];
  return (data ?? []).map((service) => ({
    ...service,
    image_url: service.image_path
      ? supabase.storage.from("service-images").getPublicUrl(service.image_path).data.publicUrl
      : null,
  })) as Service[];
}
