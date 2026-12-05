import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getUser: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: mocks.createClient,
}));
vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

import {
  CUSTOMER_BOOKINGS_PAGE_SIZE,
  PANEL_BOOKINGS_LIMIT,
  createBooking,
  getProvider,
  listCustomerBookingsForAccount,
  listProviderBookingsForPanel,
  requireUser,
} from "./bookings";

describe("requireUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`NEXT_REDIRECT:${destination}`);
    });
    mocks.createClient.mockResolvedValue({
      auth: { getUser: mocks.getUser },
    });
    mocks.getUser.mockResolvedValue({ data: { user: null } });
  });

  it("sends unauthenticated users to login with the protected local route", async () => {
    await expect(requireUser("/painel")).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Fpainel",
    );
  });

  it("does not preserve an external next destination", async () => {
    await expect(requireUser("https://evil.example/steal")).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Finicio",
    );
  });

  it("returns the authenticated Supabase user", async () => {
    const user = { id: "user-1" };
    mocks.getUser.mockResolvedValue({ data: { user } });
    await expect(requireUser("/inicio")).resolves.toEqual(user);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

describe("listProviderBookingsForPanel", () => {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
  };
  const from = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.order.mockReturnValue(query);
    query.limit.mockResolvedValue({ data: [], error: null });
    from.mockReturnValue(query);
    mocks.createClient.mockResolvedValue({ from });
  });

  it("filtra pelo prestador dono da sessão e aplica teto explícito (MED-05)", async () => {
    await listProviderBookingsForPanel("provider-1");

    expect(from).toHaveBeenCalledWith("bookings");
    expect(query.eq).toHaveBeenCalledWith("provider_id", "provider-1");
    expect(query.order).toHaveBeenCalledWith("starts_at", { ascending: false });
    expect(query.limit).toHaveBeenCalledWith(PANEL_BOOKINGS_LIMIT + 1);
  });

  it("distingue falha de consulta de agenda vazia", async () => {
    query.limit.mockResolvedValue({
      data: null,
      error: { message: "permission denied" },
    });
    await expect(listProviderBookingsForPanel("provider-1")).resolves.toEqual({
      bookings: [],
      failed: true,
      hasMore: false,
    });

    query.limit.mockResolvedValue({ data: [], error: null });
    await expect(listProviderBookingsForPanel("provider-1")).resolves.toEqual({
      bookings: [],
      failed: false,
      hasMore: false,
    });
  });

  it("devolve os agendamentos do prestador e sinaliza hasMore quando excede o limite", async () => {
    const bookings = [
      { id: "booking-1", provider_id: "provider-1" },
      { id: "booking-2", provider_id: "provider-1" },
      { id: "booking-3", provider_id: "provider-1" },
    ];
    query.limit.mockResolvedValue({ data: bookings, error: null });

    await expect(
      listProviderBookingsForPanel("provider-1", { limit: 2 }),
    ).resolves.toEqual({
      bookings: bookings.slice(0, 2),
      failed: false,
      hasMore: true,
    });
  });
});

describe("listCustomerBookingsForAccount & sanitização (MED-02 + MED-05)", () => {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    range: vi.fn(),
  };
  const from = vi.fn();
  const rpc = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.order.mockReturnValue(query);
    query.range.mockResolvedValue({ data: [], error: null });
    from.mockReturnValue(query);
    mocks.getUser.mockResolvedValue({ data: { user: { id: "cust-1" } } });
    mocks.createClient.mockResolvedValue({
      auth: { getUser: mocks.getUser },
      from,
      rpc,
    });
  });

  it("pagina reservas do cliente com range limitado e sinaliza falha estruturada", async () => {
    await listCustomerBookingsForAccount({ page: 2, pageSize: 10 });
    expect(query.range).toHaveBeenCalledWith(10, 20);

    query.range.mockResolvedValue({
      data: null,
      error: { message: "db_down" },
    });
    await expect(listCustomerBookingsForAccount()).resolves.toEqual({
      bookings: [],
      failed: true,
      page: 1,
      hasMore: false,
    });
    expect(CUSTOMER_BOOKINGS_PAGE_SIZE).toBe(50);
  });

  it("não vaza mensagem bruta do PostgreSQL em erros desconhecidos de operação", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "42P01", message: 'relation "secret_internal_table" does not exist' },
    });
    await expect(
      createBooking({
        slug: "studio-ana",
        serviceIds: ["11111111-1111-4111-8111-111111111111"],
        startsAt: "2026-12-10T14:00:00Z",
        customerName: "Cliente",
        customerPhone: "11999999999",
      }),
    ).rejects.toThrow("Não foi possível concluir a operação.");
  });
});


describe("getProvider: avatar público", () => {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(),
  };
  const from = vi.fn();
  const getPublicUrl = vi.fn();
  const storageFrom = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.maybeSingle.mockResolvedValue({
      data: {
        id: "provider-1",
        slug: "studio-ana",
        display_name: "Ana Silva",
        avatar_path: "providers/provider-1/avatar/avatar-id.jpg",
      },
      error: null,
    });
    from.mockReturnValue(query);
    getPublicUrl.mockReturnValue({
      data: { publicUrl: "https://storage.example.test/service-images/avatar.jpg" },
    });
    storageFrom.mockReturnValue({ getPublicUrl });
    mocks.createClient.mockResolvedValue({
      from,
      storage: { from: storageFrom },
    });
  });

  it("converte avatar_path em URL pública do bucket compartilhado", async () => {
    const provider = await getProvider("studio-ana");

    expect(provider?.avatar_url).toBe(
      "https://storage.example.test/service-images/avatar.jpg",
    );
    expect(storageFrom).toHaveBeenCalledWith("service-images");
    expect(getPublicUrl).toHaveBeenCalledWith(
      "providers/provider-1/avatar/avatar-id.jpg",
    );
  });

  it("retorna null para avatar_url quando não há foto", async () => {
    query.maybeSingle.mockResolvedValueOnce({
      data: {
        id: "provider-1",
        slug: "studio-ana",
        display_name: "Ana Silva",
        avatar_path: null,
      },
      error: null,
    });

    const provider = await getProvider("studio-ana");

    expect(provider?.avatar_url).toBeNull();
    expect(getPublicUrl).not.toHaveBeenCalled();
  });
});
