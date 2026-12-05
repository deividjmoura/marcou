import Link from "next/link";
import {
  listCustomerBookingsForAccount,
  requireUser,
} from "@/server/bookings";
import {
  BOOKING_STATUS_CLASSES,
  BOOKING_STATUS_LABELS,
  formatBookingDate,
  formatBookingTime,
  formatCents,
} from "@/lib/format";
import { logoutAction } from "../(auth)/actions";
import { isSupabaseConfigured } from "@/lib/env";
import { SupabaseConfigWarning } from "@/components/supabase-config-warning";
import { NotificationBell } from "@/components/notification-bell";
import { countUnreadNotifications } from "@/server/notifications";

export const dynamic = "force-dynamic";

function parsePageParam(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = Number.parseInt(value ?? "1", 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(parsed, 1000);
}

export default async function MeusAgendamentosPage({
  searchParams,
}: {
  searchParams?: Promise<{ page?: string | string[] }>;
}) {
  if (!isSupabaseConfigured()) {
    return (
      <main className="page-shell page-painel">
        <SupabaseConfigWarning />
      </main>
    );
  }

  const resolvedParams = searchParams ? await searchParams : {};
  const requestedPage = parsePageParam(resolvedParams.page);

  await requireUser("/meus-agendamentos");
  const [customerBookings, unread] = await Promise.all([
    listCustomerBookingsForAccount({ page: requestedPage }),
    countUnreadNotifications(),
  ]);
  const { bookings, failed, page, hasMore } = customerBookings;

  return (
    <main className="page-shell page-painel">
      <header className="painel-header">
        <div>
          <span className="eyebrow">MEUS AGENDAMENTOS</span>
          <h1>Suas reservas</h1>
        </div>
        <div className="item-actions">
          <Link href="/minha-conta" className="btn btn-ghost">Minha conta</Link>
          <NotificationBell unreadCount={unread} />
          <form action={logoutAction}>
            <button type="submit" className="btn btn-ghost">
              Sair
            </button>
          </form>
        </div>
      </header>

      {failed ? (
        <div className="card">
          <p role="alert" className="muted">
            Não foi possível carregar suas reservas agora. Nenhum dado foi
            exibido para não confundir erro temporário com lista vazia — tente
            novamente em instantes.
          </p>
        </div>
      ) : bookings.length === 0 ? (
        <div className="card">
          <p className="muted">
            {page > 1
              ? "Não há mais reservas nesta página."
              : "Você ainda não tem agendamentos. Encontre um estabelecimento e reserve seu horário."}
          </p>
          {page > 1 ? (
            <div className="item-actions">
              <Link className="btn btn-ghost" href={`/meus-agendamentos?page=${page - 1}`}>
                Página anterior
              </Link>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <ul className="booking-cards">
            {bookings.map((booking) => (
              <li key={booking.id} className="card booking-card">
                <div className="card-heading">
                  <span
                    className={`status-pill ${BOOKING_STATUS_CLASSES[booking.status] ?? ""}`}
                  >
                    {BOOKING_STATUS_LABELS[booking.status] ?? booking.status}
                  </span>
                  <span className="muted small">
                    {formatCents(booking.price_cents_snapshot)}
                  </span>
                </div>
                <h2>{booking.service_name_snapshot}</h2>
                <p className="muted">
                  {formatBookingDate(booking.starts_at, booking.timezone)} às{" "}
                  {formatBookingTime(booking.starts_at, booking.timezone)}
                </p>
                <Link className="btn" href={`/reserva/${booking.id}`}>
                  Ver detalhes
                </Link>
              </li>
            ))}
          </ul>

          {page > 1 || hasMore ? (
            <nav className="item-actions" aria-label="Paginação de reservas">
              {page > 1 ? (
                <Link
                  className="btn btn-ghost"
                  href={page === 2 ? "/meus-agendamentos" : `/meus-agendamentos?page=${page - 1}`}
                >
                  Página anterior
                </Link>
              ) : null}
              <span className="muted small">Página {page}</span>
              {hasMore ? (
                <Link className="btn btn-ghost" href={`/meus-agendamentos?page=${page + 1}`}>
                  Próxima página
                </Link>
              ) : null}
            </nav>
          ) : null}
        </>
      )}
    </main>
  );
}
